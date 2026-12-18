import { t7e } from '@app/engine/locales/keys';
import { errorManagerInstance } from '../utils/errorManager';
import type { AccountKvEntry, AccountSyncProvider } from './account-sync-provider';
import { applyHeldEdit, type HeldEdit, isCollectionKey } from './held-edits';
import { LocalStorageProvider } from './providers/local-storage-provider';
import { NullStorageProvider } from './providers/null-storage-provider';
import { StorageKey } from './storage-key';
import type { StorageProvider } from './storage-provider';
import { ACCOUNT_STORAGE_KEYS, getAccountMergeHook, isAccountKey } from './storage-scope';

/**
 * Conflict rule for the first merge of an attach:
 * - newest: per-key newest-wins (the account already completed a sync on this device and was the last one attached).
 * - first-guest: the account's first sync here and no other account was attached before; stored per-key values win.
 * - foreign: another account was attached last; only local edits stamped after it detached (`guestSince`) count as guest data.
 */
type AttachMode_ = { kind: 'newest' } | { kind: 'first-guest' } | { kind: 'foreign'; guestSince: number };

/**
 * Device record of account syncs (SYNC_ACCOUNT_IDS): every account that completed a sync, the last one attached, when it
 * detached, who owns each account key's local value, and the edits held for an account whose first merge is pending.
 */
interface SyncAccountMarker_ {
  ids: string[];
  last?: string;
  detachedAt?: number;
  /**
   * Owner of each account key's local value, written with the value: the attached account's id, or '' for data written
   * while no account was attached (guest data). A key with no tag predates owner tags.
   */
  owners?: Record<string, string>;
  /** Edits held per account id until that account's first merge on this device is saved. */
  held?: Record<string, Record<string, HeldEdit>>;
  /** When each account last attached on this device; held edits of an account unseen for HELD_EDIT_MAX_AGE_MS are dropped. */
  seen?: Record<string, number>;
  /**
   * Guest values of the account keys taken when `owner` attached (device-scoped, never synced). When that account's
   * session ends they are restored; keys missing from `values` go back to their defaults.
   */
  guest?: GuestSnapshot_;
}

interface GuestSnapshot_ {
  owner: string;
  values: Record<string, { v: string; t: number }>;
}

/** Thrown when a pull resolves after its attach was detached or replaced; the result is discarded. */
const SUPERSEDED_MESSAGE_ = 'Account sync superseded: the provider was detached or replaced during the pull';

/*
 * Access settingsManager via the global to avoid a circular dependency with
 * settings.ts. Only the properties this file reads are typed here; the full
 * SettingsManager type lives in settings.ts.
 */
type SettingsManagerGlobal = { isBlockPersistence?: boolean; versionNumber?: string };

const getSettingsManager_ = (): SettingsManagerGlobal | undefined => (globalThis as unknown as { settingsManager?: SettingsManagerGlobal }).settingsManager;

export class PersistenceManager {
  private static instance_: PersistenceManager;

  private cache_: Map<StorageKey, string> = new Map();
  /** Per-key last-modified stamps (epoch ms) for account-scoped keys, persisted as SYNC_META. */
  private syncMeta_: Record<string, number> = {};
  private primary_: StorageProvider;
  /** Real provider kept while persistence is blocked, used only for BLOCK_EXEMPT_KEYS_. */
  private exemptProvider_: StorageProvider | null = null;
  private accountProvider_: AccountSyncProvider | null = null;
  private pendingAccountWrites_: Set<StorageKey> = new Set();
  /** Account id of the attached provider ('' when none was given). */
  private accountId_ = '';
  /** How the first merge of the current attach resolves conflicts (fixed when the attach starts). */
  private attachMode_: AttachMode_ = { kind: 'newest' };
  /**
   * Values an attach removed when it ended another account's session that never ended (an expired session from an
   * earlier load). A plugin can still show them until the merge notifies it, so an edit before the first merge is held
   * against them, like an edit on top of that account's data.
   */
  private endedAtAttach_ = new Map<StorageKey, { v: string | null; t: number; owner?: string }>();
  /** True once one complete pull + merge + local persist succeeded for the current attach; nothing is pushed before. */
  private accountReady_ = false;
  /** Bumped on every attach and detach, so a pull that resolves for an older attach is dropped. */
  private attachGeneration_ = 0;
  /** In-memory copy of the marker's owner tags (refreshed from storage before every merge). */
  private owners_: Record<string, string> = {};
  private accountFlushTimeout_: ReturnType<typeof setTimeout> | null = null;
  private isInitialized_: boolean = false;

  /**
   * Outbound cloud pushes debounce longer than local writes: settings churn in
   * bursts (sliders, rapid toggles) and each push is a network PUT.
   */
  private static readonly ACCOUNT_FLUSH_DEBOUNCE_MS_ = 3000;

  /**
   * A failed push re-queues its keys and retries on its own (#426: the failure toast promises an
   * automatic retry, so one must actually run, not wait for the next unrelated settings change).
   * First retry after 5 s, doubling to a 60 s ceiling; a successful push resets the delay.
   */
  private static readonly ACCOUNT_RETRY_BASE_MS_ = 5000;
  /** Held edits of an account that has not attached on this device for this long are dropped (30 days). */
  private static readonly HELD_EDIT_MAX_AGE_MS_ = 30 * 86_400_000;
  private static readonly ACCOUNT_RETRY_MAX_MS_ = 60000;
  private accountRetryCount_ = 0;

  /**
   * Constructor synchronously hydrates the cache from localStorage.
   * This preserves the original behavior where getInstance() returns a
   * fully-populated manager that settingsManager.init() can read from immediately.
   */
  private constructor() {
    this.primary_ = new LocalStorageProvider();

    // Synchronous hydration from localStorage (fast path — preserves original boot order)
    for (const key of Object.values(StorageKey)) {
      try {
        const val = localStorage.getItem(key);

        if (val !== null) {
          this.cache_.set(key, val);
        }
      } catch {
        // localStorage may not be available (e.g., in Node tests)
      }
    }

    // Version validation and stray key cleanup (same as original constructor)
    this.validateStorage();
    this.loadSyncMeta_();
    this.owners_ = { ...this.readMarker_().owners };
    this.verifyStorage();
  }

  static getInstance(): PersistenceManager {
    if (!PersistenceManager.instance_) {
      PersistenceManager.instance_ = new PersistenceManager();
    }

    return PersistenceManager.instance_;
  }

  /** For testing — resets the singleton. */
  static resetInstance(): void {
    PersistenceManager.instance_ = undefined as unknown as PersistenceManager;
  }

  /**
   * Async initialization for enhanced features (cross-tab sync, provider subscriptions).
   * Optional — the manager works without this via the synchronous constructor hydration.
   * Call this after the app boot to enable cross-tab synchronization.
   */
  async initialize(): Promise<void> {
    if (this.isInitialized_) {
      return;
    }

    const sm = getSettingsManager_();

    if (sm?.isBlockPersistence) {
      this.exemptProvider_ = this.primary_;
      this.primary_ = new NullStorageProvider();
      await this.primary_.initialize();
      const kept = PersistenceManager.BLOCK_EXEMPT_KEYS_.map((k) => [k, this.cache_.get(k as StorageKey)] as const);

      this.cache_.clear();
      for (const [k, v] of kept) {
        if (typeof v === 'string') {
          this.cache_.set(k as StorageKey, v);
        }
      }
      this.isInitialized_ = true;

      return;
    }

    await this.primary_.initialize();

    // Subscribe to cross-tab changes from primary (lives for app lifetime, no unsubscribe needed)
    this.primary_.subscribe((key, value) => {
      if (!Object.values(StorageKey).includes(key as StorageKey)) {
        return;
      }
      if (value === null) {
        this.cache_.delete(key as StorageKey);
      } else {
        this.cache_.set(key as StorageKey, value);
      }
    });

    this.isInitialized_ = true;
  }

  // ---------------------------------------------------------------------------
  // Public API — preserved for 26 consumer files
  // ---------------------------------------------------------------------------

  getItem(key: string): string | null {
    if (this.isBlocked_(key)) {
      return null;
    }
    PersistenceManager.verifyKey_(key);

    return this.cache_.get(key as StorageKey) ?? null;
  }

  checkIfEnabled(key: string, fallback: boolean | undefined): boolean | undefined {
    PersistenceManager.verifyKey_(key);

    const value = this.cache_.get(key as StorageKey);

    if (typeof value === 'undefined') {
      return fallback;
    }

    return value === 'true';
  }

  saveItem(key: string, value: string): void {
    if (this.isBlocked_(key)) {
      return;
    }

    if (value === null || typeof value === 'undefined') {
      this.removeItem(key);

      return;
    }

    PersistenceManager.verifyKey_(key);

    /*
     * Equality short-circuit: identical writes must not stamp SYNC_META or
     * re-trigger cloud pushes. This is also the echo-suppression that keeps a
     * remotely-applied value from bouncing back to the cloud when a plugin
     * listener re-saves the same value.
     */
    if (this.cache_.get(key as StorageKey) === value) {
      return;
    }

    const before = this.snapshotKey_(key as StorageKey);

    // Update cache immediately
    this.cache_.set(key as StorageKey, value);
    this.stampSyncMeta_(key as StorageKey);

    // Write-through to primary (localStorage) immediately
    (PersistenceManager.BLOCK_EXEMPT_KEYS_.includes(key) && this.exemptProvider_ ? this.exemptProvider_ : this.primary_).write(key, value).catch((e) => {
      errorManagerInstance.debug(`Failed to write to primary storage: ${key}=${value}, error: ${e}`);
    });

    // Schedule debounced cloud push when an account provider is attached
    this.afterLocalEdit_(key as StorageKey, before);
  }

  removeItem(key: string): void {
    PersistenceManager.verifyKey_(key);

    if (!this.cache_.has(key as StorageKey)) {
      return;
    }

    const before = this.snapshotKey_(key as StorageKey);

    this.cache_.delete(key as StorageKey);
    // Removals keep a stamp: they act as local tombstones so a deletion on this
    // device can win LWW against an older value on another device.
    this.stampSyncMeta_(key as StorageKey);
    (PersistenceManager.BLOCK_EXEMPT_KEYS_.includes(key) && this.exemptProvider_ ? this.exemptProvider_ : this.primary_).remove(key);
    this.afterLocalEdit_(key as StorageKey, before);
  }

  clear(): void {
    for (const key of Object.values(StorageKey)) {
      this.cache_.delete(key);
    }
    this.syncMeta_ = {};
    this.primary_.clear();
  }

  // ---------------------------------------------------------------------------
  // Version validation — preserved from original
  // ---------------------------------------------------------------------------

  /**
   * Keys that survive the version-bump wipe. Onboarding progress must not reset
   * on every release, or the tour would replay for every existing user.
   */
  /**
   * Device-scope UX state that still persists when isBlockPersistence is set (phone mode, embeds).
   * The block exists so settings from another session do not override the phone/kiosk preset; the
   * onboarding state is not a setting, and without it the phone tour replays on every visit (#494).
   */
  private static readonly BLOCK_EXEMPT_KEYS_: readonly string[] = [StorageKey.ONBOARDING_STATE];

  private isBlocked_(key: string): boolean {
    return !!getSettingsManager_()?.isBlockPersistence && !PersistenceManager.BLOCK_EXEMPT_KEYS_.includes(key);
  }

  private static readonly PRESERVED_KEYS_: readonly StorageKey[] = [StorageKey.ONBOARDING_STATE, StorageKey.PLUGIN_ENABLE_OVERRIDES];

  validateStorage(): void {
    const sm = getSettingsManager_();
    const currentVersion = this.cache_.get(StorageKey.VERSION) ?? null;

    if (typeof currentVersion === 'string' && typeof sm?.versionNumber === 'string' && this.compareSemver_(currentVersion, sm.versionNumber) < 0) {
      errorManagerInstance.warn(t7e('errorMsgs.Persistence.versionMismatch').replace('{saved}', currentVersion).replace('{current}', sm.versionNumber));
      errorManagerInstance.warn(t7e('errorMsgs.Persistence.clearingStorage'));

      this.clearPreservingKeys_();
    }

    if (typeof sm?.versionNumber === 'string') {
      this.cache_.set(StorageKey.VERSION, sm.versionNumber);
      this.primary_.write(StorageKey.VERSION, sm.versionNumber);
    }
  }

  /** Clears cache and primary storage, then restores the keys that must survive a version bump. */
  private clearPreservingKeys_(): void {
    const preserved = new Map<StorageKey, string>();

    for (const key of PersistenceManager.PRESERVED_KEYS_) {
      const value = this.cache_.get(key);

      if (typeof value === 'string') {
        preserved.set(key, value);
      }
    }

    this.cache_.clear();
    this.primary_.clear();

    for (const [key, value] of preserved) {
      this.cache_.set(key, value);
      this.primary_.write(key, value);
    }
  }

  verifyStorage(): void {
    const validKeys = new Set(Object.values(StorageKey));

    for (const key of this.cache_.keys()) {
      if (!validKeys.has(key)) {
        this.cache_.delete(key);
      }
    }

    // Prune SYNC_META entries whose key left the enum or is no longer account-scoped
    let metaChanged = false;

    for (const key of Object.keys(this.syncMeta_)) {
      if (!validKeys.has(key as StorageKey) || !isAccountKey(key as StorageKey)) {
        delete this.syncMeta_[key];
        metaChanged = true;
      }
    }

    if (metaChanged) {
      this.persistSyncMeta_();
    }
  }

  // ---------------------------------------------------------------------------
  // Per-key sync timestamps (SYNC_META)
  // ---------------------------------------------------------------------------

  /** Epoch-ms stamp of the last local change to an account-scoped key (0 = never stamped). */
  getSyncTimestamp(key: StorageKey): number {
    return this.syncMeta_[key] ?? 0;
  }

  private loadSyncMeta_(): void {
    this.syncMeta_ = {};

    const raw = this.cache_.get(StorageKey.SYNC_META);

    if (!raw) {
      return;
    }

    let parsed: unknown = null;

    try {
      parsed = JSON.parse(raw);
    } catch {
      // Corrupt meta must never break boot; stamps rebuild as keys are touched
      return;
    }

    if (!parsed || typeof parsed !== 'object') {
      return;
    }

    for (const [key, value] of Object.entries(parsed)) {
      if (typeof value === 'number' && Number.isFinite(value)) {
        this.syncMeta_[key] = value;
      }
    }
  }

  private stampSyncMeta_(key: StorageKey): void {
    if (key === StorageKey.SYNC_META || !isAccountKey(key)) {
      return;
    }

    this.syncMeta_[key] = Date.now();
    this.persistSyncMeta_();
  }

  /** The returned promise rejects when the local write failed; fire-and-forget callers may ignore it. */
  private persistSyncMeta_(): Promise<void> {
    const raw = JSON.stringify(this.syncMeta_);

    // Written directly (not via saveItem) to avoid recursive stamping/flushing
    this.cache_.set(StorageKey.SYNC_META, raw);
    const write = this.primary_.write(StorageKey.SYNC_META, raw);

    write.catch((e: unknown) => {
      errorManagerInstance.debug(`Failed to persist sync meta: ${e}`);
    });

    return write;
  }

  // ---------------------------------------------------------------------------
  // Account sync (per-key last-write-wins against a cloud kv store)
  // ---------------------------------------------------------------------------

  /**
   * Attach the logged-in user's cloud transport and run a full merge cycle.
   *
   * Per account-scoped key, the side with the newer timestamp wins: cloud-newer
   * values (including tombstones) are applied locally, local-newer values are
   * pushed in a single batch. Keys with a registered merge hook (e.g. monotonic
   * achievement counters) merge by value instead of by timestamp.
   *
   * Nothing is pushed for the account until one complete pull + merge + local
   * persist has succeeded in this attach: a failed, partial or superseded pull
   * leaves the provider attached but silent and `syncAccountNow` returns null so
   * the caller re-attaches. Edits made meanwhile are held in the device marker
   * (with the value they replaced; they survive reloads and are never synced) and
   * applied on top of that account's first saved merge: a scalar edit wins, a list
   * edit re-applies its own additions and removals to the merged list. Counters
   * are never held; they merge through their hook.
   *
   * The first merge follows the device's history (SYNC_ACCOUNT_IDS):
   * - the account completed a sync here and was the last one attached: newest wins;
   * - its first sync here, and no other account was attached before: every key the
   *   account stored per key (value or tombstone) replaces the local value; keys
   *   it never stored keep the local value and are pushed; entries the provider
   *   seeded from an older format only fill keys without a local value (in every
   *   mode) and are never pushed;
   * - each local write tags the key's owner in the marker: the attached account,
   *   or guest when no account is attached (also after a sign-out or an expired
   *   session with no detach). A key owned by another account is a leftover: never
   *   pushed; this account's stored value replaces it, otherwise it resets to its
   *   default. Guest keys follow the previous rule and are never deleted. Keys
   *   without a tag (written before tags existed) count as the previous account's
   *   when stamped no later than its recorded detach.
   * `isRestoredSession` marks a page load that restored an existing session: with
   * USER_LAST_SYNCED present and no marker yet (a device upgraded from the earlier
   * sync), the account counts as already synced here.
   *
   * Returns the keys whose LOCAL value changed, so the caller can notify
   * plugins (e.g. emit remoteSettingsApplied). Rejects when the pull fails or the
   * attach was replaced or detached before the merge.
   */
  async attachAccountSyncProvider(provider: AccountSyncProvider, options: { accountId?: string; isRestoredSession?: boolean } = {}): Promise<StorageKey[]> {
    const sm = getSettingsManager_();

    if (sm?.isBlockPersistence) {
      return [];
    }

    if (this.accountProvider_) {
      await this.detachAccountSyncProvider({ flushPending: true });
    }

    const accountId = options.accountId ?? '';

    this.accountProvider_ = provider;
    this.accountRetryCount_ = 0;
    this.accountId_ = accountId;
    this.accountReady_ = false;
    this.attachGeneration_++;
    this.seedLocalStamps_();

    if (accountId !== '' && options.isRestoredSession) {
      this.seedUpgradeMarker_(accountId);
    }
    if (accountId !== '') {
      this.expireHeldEdits_(accountId);
      this.takeGuestSnapshot_(accountId);
    }
    this.attachMode_ = this.resolveAttachMode_(accountId);
    const ended = [...this.endedAtAttach_.keys()];
    const changed = await this.mergeRemote_();

    return ended.length > 0 ? [...new Set([...ended, ...changed])] : changed;
  }

  /** Conflict rule for the first merge of an attach of `accountId` (see attachAccountSyncProvider). */
  private resolveAttachMode_(accountId: string): AttachMode_ {
    if (accountId === '') {
      return { kind: 'newest' };
    }

    const marker = this.readMarker_();

    if (marker.last && marker.last !== accountId) {
      // Without a recorded detach time nothing local can be told apart from the other account's data
      return { kind: 'foreign', guestSince: marker.detachedAt ?? Number.POSITIVE_INFINITY };
    }

    return marker.ids.includes(accountId) ? { kind: 'newest' } : { kind: 'first-guest' };
  }

  /**
   * Drops the held edits of every account (the attaching one included) that has not attached on this device for
   * HELD_EDIT_MAX_AGE_MS_ (its last attach, or its newest held edit when no attach was recorded), then records the
   * attaching account as seen now.
   */
  private expireHeldEdits_(accountId: string): void {
    const marker = this.readMarker_();
    const now = Date.now();
    const held = { ...marker.held };
    const seen = { ...marker.seen };
    let isChanged = false;

    for (const [id, edits] of Object.entries(held)) {
      const lastSeen = seen[id] ?? Math.max(0, ...Object.values(edits).map((edit) => edit.t));

      if (now - lastSeen > PersistenceManager.HELD_EDIT_MAX_AGE_MS_) {
        delete held[id];
        isChanged = true;
      }
    }
    for (const [id, at] of Object.entries(seen)) {
      if (!(id in held) && now - at > PersistenceManager.HELD_EDIT_MAX_AGE_MS_) {
        delete seen[id];
        isChanged = true;
      }
    }
    if (!isChanged && seen[accountId] === now) {
      return;
    }
    seen[accountId] = now;
    this.updateMarker_((current) => ({ ...current, held, seen })).catch(() => undefined);
  }

  /**
   * Upgrade from the sync before SYNC_ACCOUNT_IDS existed: a restored session on a device that never wrote the marker
   * but holds USER_LAST_SYNCED (written only after a successful sync, removed on explicit logout) already synced
   * this account, so it is recorded as attached instead of letting the account override newer local values.
   */
  private seedUpgradeMarker_(accountId: string): void {
    if (this.readRawMarker_() !== null || !this.cache_.get(StorageKey.USER_LAST_SYNCED)) {
      return;
    }

    this.writeMarker_({ ids: [accountId], last: accountId });
  }

  /**
   * The marker as another tab may just have written it: localStorage first (the cache only follows other tabs after
   * initialize() subscribed to storage events), the cache when localStorage is unavailable.
   */
  private readRawMarker_(): string | null {
    try {
      const fresh = localStorage.getItem(StorageKey.SYNC_ACCOUNT_IDS);

      if (fresh !== null) {
        return fresh;
      }
    } catch {
      // localStorage unavailable: fall back to the cache
    }

    return this.cache_.get(StorageKey.SYNC_ACCOUNT_IDS) ?? null;
  }

  /** SYNC_ACCOUNT_IDS parsed; the earlier plain id list still reads, corrupt data reads as empty. */
  private readMarker_(): SyncAccountMarker_ {
    const raw = this.readRawMarker_();

    if (!raw) {
      return { ids: [] };
    }

    try {
      const parsed: unknown = JSON.parse(raw);
      const onlyStrings = (list: unknown): string[] => (Array.isArray(list) ? list.filter((id): id is string => typeof id === 'string') : []);

      if (Array.isArray(parsed)) {
        return { ids: onlyStrings(parsed) };
      }
      if (parsed && typeof parsed === 'object') {
        const record = parsed as Record<string, unknown>;

        return {
          ids: onlyStrings(record.ids),
          last: typeof record.last === 'string' ? record.last : undefined,
          detachedAt: typeof record.detachedAt === 'number' && Number.isFinite(record.detachedAt) ? record.detachedAt : undefined,
          owners: PersistenceManager.parseOwners_(record.owners),
          held: PersistenceManager.parseHeld_(record.held),
          seen: PersistenceManager.parseSeen_(record.seen),
          guest: PersistenceManager.parseGuest_(record.guest),
        };
      }
    } catch {
      // Corrupt marker: treat as no history
    }

    return { ids: [] };
  }

  private writeMarker_(marker: SyncAccountMarker_): Promise<void> {
    const raw = JSON.stringify(marker);

    // Written directly (not via saveItem): bookkeeping, never stamped or pushed
    this.cache_.set(StorageKey.SYNC_ACCOUNT_IDS, raw);

    return this.primary_.write(StorageKey.SYNC_ACCOUNT_IDS, raw).catch((e) => {
      errorManagerInstance.debug(`Failed to persist synced account ids: ${e}`);
    });
  }

  /** Read-modify-write of the marker against the freshest copy (another tab may have written it). */
  private updateMarker_(change: (marker: SyncAccountMarker_) => SyncAccountMarker_): Promise<void> {
    const next = change(this.readMarker_());

    this.owners_ = { ...next.owners };

    return this.writeMarker_(next);
  }

  /**
   * After an account's merge is saved: record the account (ids are a union, so an id another tab recorded is kept), make
   * it the owner of every account key that holds a value, and drop the held edits the merge applied.
   */
  private rememberSyncedAccount_(accountId: string, applied: Record<string, HeldEdit>): Promise<void> {
    return this.updateMarker_((current) => {
      const ids = current.ids.includes(accountId) ? current.ids : [...current.ids, accountId];
      const owners: Record<string, string> = { ...current.owners };

      for (const key of ACCOUNT_STORAGE_KEYS) {
        if (this.cache_.has(key)) {
          owners[key] = accountId;
        } else {
          delete owners[key];
        }
      }

      const held = { ...current.held };
      const remaining = { ...held[accountId] };

      for (const [key, edit] of Object.entries(applied)) {
        // An edit made again while the merge was being saved stays held: it is applied right after
        if (remaining[key]?.t === edit.t) {
          delete remaining[key];
        }
      }
      if (Object.keys(remaining).length > 0) {
        held[accountId] = remaining;
      } else {
        delete held[accountId];
      }

      // An attach without an account id records no account
      return accountId === '' ? { ...current, owners, held } : { ids, last: accountId, owners, held, seen: current.seen, guest: current.guest };
    });
  }

  /**
   * Records the guest values before `accountId`'s first merge on this device, unless a snapshot for it exists (a
   * restored session). A snapshot left by another account whose session never ended is restored first. A session
   * that predates snapshots (the account was already the last one synced here) records no guest values, so ending it
   * resets the account keys to their defaults.
   */
  private takeGuestSnapshot_(accountId: string): void {
    let marker = this.readMarker_();

    if (marker.guest?.owner === accountId) {
      return;
    }
    if (marker.guest || (marker.last && marker.last !== accountId)) {
      const endedId = marker.guest?.owner ?? marker.last ?? '';
      const before = new Map(ACCOUNT_STORAGE_KEYS.map((key) => [key, this.snapshotKey_(key)] as const));

      this.restoreGuest_(endedId).catch(() => undefined);
      for (const [key, entry] of before) {
        if ((this.cache_.get(key) ?? null) !== entry.v) {
          this.endedAtAttach_.set(key, { ...entry, owner: entry.owner || endedId });
        }
      }
      marker = this.readMarker_();
    }

    const values: GuestSnapshot_['values'] = {};
    const isEarlierSession = marker.last === accountId && marker.ids.includes(accountId);

    if (!isEarlierSession) {
      for (const key of ACCOUNT_STORAGE_KEYS) {
        const v = this.cache_.get(key);

        if (typeof v === 'string' && (marker.owners?.[key] ?? '') === '') {
          values[key] = { v, t: this.getSyncTimestamp(key) };
        }
      }
    }
    this.updateMarker_((current) => ({ ...current, guest: { owner: accountId, values } })).catch(() => undefined);
  }

  /**
   * Ends an account's session on this device (sign-out, or a session found expired): edits not yet uploaded are kept
   * as held edits for that account (applied at its next sign-in), the provider is detached, and every account key
   * returns to the guest value it had before the account attached (a key the guest never set returns to its default).
   * Guest data written while no account was attached is never touched; device-scoped keys are not account keys.
   * Without a provider, `accountId` (default: the last account recorded on this device) names the session to end.
   *
   * Returns the keys whose local value changed, for the same apply path as a remote merge.
   */
  async endAccountSession(options: { flushPending: boolean; flushTimeoutMs?: number; accountId?: string } = { flushPending: false }): Promise<StorageKey[]> {
    const accountId = this.accountProvider_ ? this.accountId_ : (options.accountId ?? this.readMarker_().guest?.owner ?? this.readMarker_().last ?? '');

    if (this.accountProvider_) {
      if (options.flushPending && this.accountReady_) {
        await Promise.race([this.flushAccountWrites_(), new Promise<void>((resolve) => setTimeout(resolve, options.flushTimeoutMs ?? 3000))]);
      }
      if (this.accountId_ !== '') {
        for (const key of this.pendingAccountWrites_) {
          this.holdEdit_(key, { v: null, t: 0 }, undefined);
        }
      }
      await this.detachAccountSyncProvider({ flushPending: false });
    }
    if (accountId === '') {
      return [];
    }

    return this.restoreGuest_(accountId);
  }

  /** Restores the guest values recorded for `accountId`'s session (see endAccountSession); returns the changed keys. */
  private restoreGuest_(accountId: string): Promise<StorageKey[]> {
    const marker = this.readMarker_();
    const snapshot = marker.guest?.owner === accountId ? marker.guest : undefined;
    const isSessionOpen = !!snapshot || marker.last === accountId;

    if (!isSessionOpen) {
      // Ended in another tab: that tab restored the stored values, this one only reloads them
      return Promise.resolve(this.reloadAccountKeys_());
    }

    const owners = { ...marker.owners };
    const changed: StorageKey[] = [];
    const writes: Promise<void>[] = [];

    for (const key of ACCOUNT_STORAGE_KEYS) {
      const owner = owners[key];
      const isAccountData = snapshot ? owner !== '' : owner === accountId || (owner === undefined && this.getSyncTimestamp(key) <= (marker.detachedAt ?? Number.POSITIVE_INFINITY));

      if (!isAccountData) {
        continue;
      }

      const restored = snapshot?.values[key];
      const next = restored?.v ?? null;

      if (restored) {
        owners[key] = '';
        this.syncMeta_[key] = restored.t;
      } else {
        delete owners[key];
        delete this.syncMeta_[key];
      }
      if ((this.cache_.get(key) ?? null) !== next) {
        changed.push(key);
        writes.push(this.applyRemote_(key, next).catch(() => undefined));
      }
    }
    this.owners_ = owners;
    writes.push(this.persistSyncMeta_().catch(() => undefined));
    writes.push(
      this.updateMarker_((current) => {
        const { guest: _guest, last: _last, detachedAt: _detachedAt, ...rest } = current;

        // The next sign-in of any account, this one included, follows the first-sign-in rule on the guest values
        return { ...rest, ids: current.ids.filter((id) => id !== accountId), owners };
      }).catch(() => undefined)
    );

    return Promise.all(writes).then(() => changed);
  }

  /** Re-reads the account keys from storage (another tab changed them); returns the keys whose value changed. */
  private reloadAccountKeys_(): StorageKey[] {
    const changed: StorageKey[] = [];

    for (const key of ACCOUNT_STORAGE_KEYS) {
      let fresh: string | null = null;

      try {
        fresh = localStorage.getItem(key);
      } catch {
        continue;
      }
      if ((this.cache_.get(key) ?? null) !== fresh) {
        changed.push(key);
        if (fresh === null) {
          this.cache_.delete(key);
        } else {
          this.cache_.set(key, fresh);
        }
      }
    }
    this.owners_ = { ...this.readMarker_().owners };

    return changed;
  }

  /** Sign-out of the last attached account: record when, so later local edits count as guest data. */
  private rememberDetach_(accountId: string): void {
    const current = this.readMarker_();

    if (current.last !== accountId) {
      return;
    }
    this.writeMarker_({ ...current, detachedAt: Date.now() }).catch(() => undefined);
  }

  /**
   * Detach the cloud transport (logout). Local data remains intact; pending
   * outbound writes are flushed first unless flushPending is false. A pull still
   * in flight is discarded.
   */
  async detachAccountSyncProvider(options?: { flushPending?: boolean }): Promise<void> {
    const provider = this.accountProvider_;

    if (!provider) {
      return;
    }

    if (options?.flushPending === false) {
      this.cancelAccountFlush_();
      this.pendingAccountWrites_.clear();
    } else {
      await this.flushAccountWrites_();
    }

    if (this.accountId_ !== '') {
      // Recorded on every detach, also before the first merge completed; owner tags do not depend on it
      this.rememberDetach_(this.accountId_);
    }
    this.cancelAccountFlush_();
    this.accountProvider_ = null;
    this.accountReady_ = false;
    this.endedAtAttach_.clear();
    this.attachGeneration_++;
    await provider.dispose?.();
  }

  /** Whether a cloud transport is currently attached. */
  hasAccountSyncProvider(): boolean {
    return this.accountProvider_ !== null;
  }

  /**
   * Run a full pull-merge-push cycle immediately ("Sync now"). Returns the
   * locally-changed keys, or null when no provider is attached or the attached
   * one has not completed its first merge yet: the caller then attaches again,
   * which applies the first-sign-in rule.
   */
  syncAccountNow(): Promise<StorageKey[] | null> {
    if (!this.accountProvider_ || !this.accountReady_) {
      return Promise.resolve(null);
    }

    // The full merge covers every account key, superseding any pending batch
    this.cancelAccountFlush_();
    this.pendingAccountWrites_.clear();

    return this.mergeRemote_();
  }

  // ---------------------------------------------------------------------------
  // Backward-compatible accessor
  // ---------------------------------------------------------------------------

  get storage(): Storage {
    return localStorage;
  }

  // ---------------------------------------------------------------------------
  // Private helpers
  // ---------------------------------------------------------------------------

  /**
   * Full pull-merge-push cycle against the attached provider. Returns the keys
   * whose local value changed (for plugin notification). Until the attach has
   * completed one merge, the attach's conflict rule applies and nothing is
   * pushed before the merged values are persisted locally and the account is
   * recorded in SYNC_ACCOUNT_IDS.
   */
  private async mergeRemote_(): Promise<StorageKey[]> {
    const provider = this.accountProvider_;

    if (!provider) {
      return [];
    }

    const generation = this.attachGeneration_;
    const remote = await provider.pull();

    if (generation !== this.attachGeneration_ || this.accountProvider_ !== provider) {
      throw new Error(SUPERSEDED_MESSAGE_);
    }

    const isFirstMerge = !this.accountReady_;
    const mode: AttachMode_ = isFirstMerge ? this.attachMode_ : { kind: 'newest' };
    const changed: StorageKey[] = [];
    const toPush = new Map<StorageKey, AccountKvEntry>();
    const writes: Promise<void>[] = [];
    const marker = this.readMarker_();
    const owners: Record<string, string> = { ...marker.owners };
    const held: Record<string, HeldEdit> = isFirstMerge ? { ...marker.held?.[this.accountId_] } : {};
    const shown = this.restoreHeldBases_(held, owners);
    let metaDirty = false;

    this.owners_ = { ...owners };
    for (const key of ACCOUNT_STORAGE_KEYS) {
      metaDirty = this.mergeKey_(key, remote, { changed, toPush, writes, mode, owners }) || metaDirty;
    }
    metaDirty = this.applyHeldEdits_(held, shown, remote, { changed, toPush, writes }) || metaDirty;

    if (metaDirty) {
      writes.push(this.persistSyncMeta_());
    }

    const persisted = Promise.all(writes);

    if (!isFirstMerge) {
      persisted.catch(() => undefined);
    } else {
      // The marker and the upload follow only a merge that is persisted locally
      await persisted;
      if (generation !== this.attachGeneration_ || this.accountProvider_ !== provider) {
        throw new Error(SUPERSEDED_MESSAGE_);
      }
      const merged = new Map(ACCOUNT_STORAGE_KEYS.map((key) => [key, this.cache_.get(key) ?? null] as const));

      await this.rememberSyncedAccount_(this.accountId_, held);
      if (generation !== this.attachGeneration_ || this.accountProvider_ !== provider) {
        throw new Error(SUPERSEDED_MESSAGE_);
      }
      this.accountReady_ = true;
      this.endedAtAttach_.clear();
      this.releaseLateEdits_(merged);
    }

    if (!isFirstMerge && this.accountId_ !== '' && changed.length > 0) {
      // Keys a later merge brought in belong to this account, like the keys of its first merge
      this.tagOwners_(changed);
    }

    if (toPush.size > 0) {
      try {
        await provider.push(toPush);
      } catch (e) {
        // The pulled values are already applied locally: report them (plugins re-render on
        // remoteSettingsApplied) and retry the push with the next debounced flush.
        this.onMergePushFailed_(e, toPush);
      }
    }

    return changed;
  }

  /** Tags `keys` to the attached account (a key left without a value loses its tag). */
  private tagOwners_(keys: StorageKey[]): void {
    const accountId = this.accountId_;

    this.updateMarker_((current) => {
      const owners = { ...current.owners };

      for (const key of keys) {
        if (this.cache_.has(key)) {
          owners[key] = accountId;
        } else {
          delete owners[key];
        }
      }

      return { ...current, owners };
    }).catch(() => undefined);
  }

  /**
   * Before the first merge, a held key whose local value is still the held edit goes back (in memory) to the value,
   * stamp and owner it had before the edit, so the merge rule judges what was there and the edit is applied on top.
   * Returns the value each held key shows now (what the user sees).
   */
  private restoreHeldBases_(held: Record<string, HeldEdit>, owners: Record<string, string>): Map<StorageKey, string | null> {
    const shown = new Map<StorageKey, string | null>();

    for (const [rawKey, edit] of Object.entries(held)) {
      const key = rawKey as StorageKey;
      const current = this.cache_.get(key) ?? null;

      shown.set(key, current);
      if (owners[key] !== this.accountId_ || current !== edit.v) {
        // Changed since by someone else: merge what is there now, then apply the edit
        continue;
      }
      if (edit.baseV === null) {
        this.cache_.delete(key);
      } else {
        this.cache_.set(key, edit.baseV);
      }
      if (edit.baseT > 0) {
        this.syncMeta_[key] = edit.baseT;
      } else {
        delete this.syncMeta_[key];
      }
      if (typeof edit.baseOwner === 'string') {
        owners[key] = edit.baseOwner;
      } else {
        delete owners[key];
      }
    }

    return shown;
  }

  /** Applies the held edits on top of the merged values; each result is saved, stamped now and uploaded. Returns true (SYNC_META changed) when any applied. */
  private applyHeldEdits_(
    held: Record<string, HeldEdit>,
    shown: Map<StorageKey, string | null>,
    remote: Map<StorageKey, AccountKvEntry>,
    { changed, toPush, writes }: { changed: StorageKey[]; toPush: Map<StorageKey, AccountKvEntry>; writes: Promise<void>[] }
  ): boolean {
    const now = Date.now();
    let any = false;

    for (const [rawKey, edit] of Object.entries(held)) {
      const key = rawKey as StorageKey;
      const remoteEntry = remote.get(key);

      if (!isCollectionKey(key) && remoteEntry && !remoteEntry.seeded && remoteEntry.t > edit.t) {
        // A scalar edit loses to an account change made after it (newest wins); the merged value stays
        continue;
      }

      const result = applyHeldEdit(key, edit, this.cache_.get(key) ?? null);

      writes.push(this.applyRemote_(key, result));
      this.syncMeta_[key] = now;
      any = true;

      // Changed for the user only when the result differs from what they see
      const index = changed.indexOf(key);

      if (index >= 0) {
        changed.splice(index, 1);
      }
      if (result !== (shown.get(key) ?? null)) {
        changed.push(key);
      }
      if (result !== (remote.get(key)?.v ?? null)) {
        toPush.set(key, { v: result, t: now });
      } else {
        toPush.delete(key);
      }
    }

    return any;
  }

  /**
   * Edits made while the merge was being saved were held with the merged value as their base (or on top of an edit the
   * merge applied): apply them to the merged value and upload them as ordinary edits now that the attach is ready.
   */
  private releaseLateEdits_(merged: Map<StorageKey, string | null>): void {
    const late = { ...this.readMarker_().held?.[this.accountId_] };

    if (Object.keys(late).length === 0) {
      return;
    }

    for (const [rawKey, edit] of Object.entries(late)) {
      const key = rawKey as StorageKey;
      const result = applyHeldEdit(key, edit, merged.get(key) ?? null);

      if (result !== (this.cache_.get(key) ?? null)) {
        this.applyRemote_(key, result).catch(() => undefined);
      }
      this.syncMeta_[key] = Date.now();
      this.pendingAccountWrites_.add(key);
    }
    this.persistSyncMeta_().catch(() => undefined);
    this.updateMarker_((current) => {
      const held = { ...current.held };
      const owners = { ...current.owners };

      delete held[this.accountId_];
      for (const key of Object.keys(late)) {
        owners[key] = this.accountId_;
      }

      return { ...current, owners, held };
    }).catch(() => undefined);
    this.cancelAccountFlush_();
    this.accountFlushTimeout_ = setTimeout(() => this.flushAccountWrites_(), PersistenceManager.ACCOUNT_FLUSH_DEBOUNCE_MS_);
  }

  /**
   * Whether the local value of `key` belongs to another account and must never reach this one. The owner tag decides
   * (written with every local write); a key without a tag predates tags and falls back to the detach time of the
   * account attached before (no recorded detach: everything older counts as that account's).
   */
  private isLeftover_(key: StorageKey, localT: number, mode: AttachMode_, owners: Record<string, string>): boolean {
    if (this.accountId_ === '') {
      return false;
    }

    const owner = owners[key];

    if (typeof owner === 'string') {
      return owner !== '' && owner !== this.accountId_;
    }

    // A stamp in the same millisecond as the detach counts as the other account's
    return mode.kind === 'foreign' && localT <= mode.guestSince;
  }

  /** Merges one account key against the pulled remote map. Returns true when SYNC_META changed. */
  private mergeKey_(
    key: StorageKey,
    remote: Map<StorageKey, AccountKvEntry>,
    ctx: { changed: StorageKey[]; toPush: Map<StorageKey, AccountKvEntry>; writes: Promise<void>[]; mode: AttachMode_; owners: Record<string, string> }
  ): boolean {
    const { changed, toPush, writes, mode } = ctx;
    const localT = this.getSyncTimestamp(key);
    const localV = this.cache_.get(key) ?? null;
    const remoteEntry = remote.get(key);
    const remoteT = remoteEntry?.t ?? 0;
    const remoteV = remoteEntry?.v ?? null;
    const state = { localV, localT, remoteV, remoteT };
    const mergeHook = getAccountMergeHook(key);

    if (this.isLeftover_(key, localT, mode, ctx.owners)) {
      // Another account's data: never merged into or pushed to this account
      const hasAccountValue = remoteEntry && !(remoteEntry.seeded && remoteV === null);

      return hasAccountValue ? this.applyAccountValue_(key, state, changed, writes) : this.resetLeftover_(key, localV, changed, writes);
    }

    if (mergeHook) {
      return this.mergeKeyWithHook_(mergeHook, key, state, { changed, toPush, writes });
    }

    if (remoteEntry?.seeded) {
      return this.fillFromSeed_(key, state, { changed, toPush, writes });
    }

    if (mode.kind !== 'newest' && remoteEntry) {
      return this.applyAccountValue_(key, state, changed, writes);
    }

    return this.mergeKeyByTimestamp_(key, state, { changed, toPush, writes });
  }

  /**
   * A value the provider rebuilt from an older whole-snapshot format (it cannot tell a chosen value from a default)
   * only fills a key that has no local value; a local value always wins and is uploaded when it differs. A seeded
   * value is never uploaded itself. Returns true when SYNC_META changed.
   */
  private fillFromSeed_(
    key: StorageKey,
    state: { localV: string | null; localT: number; remoteV: string | null; remoteT: number },
    { changed, toPush, writes }: { changed: StorageKey[]; toPush: Map<StorageKey, AccountKvEntry>; writes: Promise<void>[] }
  ): boolean {
    const { localV, localT, remoteV, remoteT } = state;

    if (localV !== null || localT > 0) {
      // A value or a removal made on this device
      if (localV !== remoteV) {
        toPush.set(key, { v: localV, t: Math.max(localT, 1) });
      }

      return false;
    }
    if (remoteV === null) {
      return false;
    }
    writes.push(this.applyRemote_(key, remoteV));
    changed.push(key);
    this.syncMeta_[key] = remoteT;

    return true;
  }

  /** Last-write-wins merge for a key without a hook. Returns true when SYNC_META changed. */
  private mergeKeyByTimestamp_(
    key: StorageKey,
    state: { localV: string | null; localT: number; remoteV: string | null; remoteT: number },
    { changed, toPush, writes }: { changed: StorageKey[]; toPush: Map<StorageKey, AccountKvEntry>; writes: Promise<void>[] }
  ): boolean {
    const { localV, localT, remoteV, remoteT } = state;

    if (remoteT > localT) {
      // Cloud newer: apply value or tombstone locally
      writes.push(this.applyRemote_(key, remoteV));
      this.syncMeta_[key] = remoteT;
      if (remoteV !== localV) {
        changed.push(key);
      }

      return true;
    }
    if (localT > remoteT && localV !== remoteV) {
      // Local newer: push value or tombstone
      toPush.set(key, { v: localV, t: localT });
    }
    // Equal timestamps (including 0/0): deterministic no-op

    return false;
  }

  /** The stored account value (or tombstone) replaces the local one whatever the stamps. Returns true (SYNC_META changed). */
  private applyAccountValue_(key: StorageKey, state: { localV: string | null; remoteV: string | null; remoteT: number }, changed: StorageKey[], writes: Promise<void>[]): boolean {
    if (state.remoteV !== state.localV) {
      writes.push(this.applyRemote_(key, state.remoteV));
      changed.push(key);
    }
    // Adopt the account's stamp so the next newest-wins merge sees both sides equal
    this.syncMeta_[key] = state.remoteT;

    return true;
  }

  /** A previous account's value for a key this account never stored: back to the default, unstamped, never pushed. */
  private resetLeftover_(key: StorageKey, localV: string | null, changed: StorageKey[], writes: Promise<void>[]): boolean {
    if (localV !== null) {
      writes.push(this.applyRemote_(key, null));
      changed.push(key);
    }
    if (key in this.syncMeta_) {
      delete this.syncMeta_[key];

      return true;
    }

    return false;
  }

  /** The pulled values are already applied locally: queue the failed keys and retry with the next debounced flush. */
  private onMergePushFailed_(e: unknown, toPush: Map<StorageKey, AccountKvEntry>): void {
    errorManagerInstance.debug(`Failed to push merged account settings: ${e}`);
    for (const key of toPush.keys()) {
      this.pendingAccountWrites_.add(key);
    }
    this.scheduleAccountRetry_();
  }

  /**
   * Value-based merge for keys with a registered hook (commutative +
   * idempotent, e.g. counter union): timestamps only seed the merged stamp,
   * they never discard a side. Returns true when SYNC_META changed.
   */
  private mergeKeyWithHook_(
    mergeHook: (localV: string | null, remoteV: string | null) => string | null,
    key: StorageKey,
    state: { localV: string | null; localT: number; remoteV: string | null; remoteT: number },
    { changed, toPush, writes }: { changed: StorageKey[]; toPush: Map<StorageKey, AccountKvEntry>; writes: Promise<void>[] }
  ): boolean {
    if (state.localV === null && state.remoteV === null) {
      // Nothing on either side: a hook would only invent an empty value
      return false;
    }

    const mergedV = mergeHook(state.localV, state.remoteV);
    const mergedT = Math.max(state.localT, state.remoteT, 1);
    let metaDirty = false;

    if (mergedV !== state.localV) {
      writes.push(this.applyRemote_(key, mergedV));
      this.syncMeta_[key] = mergedT;
      metaDirty = true;
      changed.push(key);
    }
    if (mergedV !== state.remoteV) {
      toPush.set(key, { v: mergedV, t: mergedT });
    }

    return metaDirty;
  }

  /**
   * Apply a remotely-won value to cache + localStorage WITHOUT stamping or
   * scheduling a push: remote applies must never echo back to the cloud.
   * The returned promise rejects when the local write failed.
   */
  private applyRemote_(key: StorageKey, value: string | null): Promise<void> {
    let write: Promise<void>;

    if (value === null) {
      this.cache_.delete(key);
      write = this.primary_.remove(key);
    } else {
      this.cache_.set(key, value);
      write = this.primary_.write(key, value);
    }

    return write.catch((e: unknown) => {
      errorManagerInstance.debug(`Failed to write remote value to primary storage: ${key}, error: ${e}`);
      throw e;
    });
  }

  /**
   * One-time upgrade seeding: an account key that already has a local value but
   * no stamp predates per-key timestamps. Stamp it with t=1 ("exists, but old")
   * so a first login pushes it to an empty cloud yet loses to any real cloud
   * write, and fresh-install defaults (no value, no stamp) never stomp cloud.
   */
  private seedLocalStamps_(): void {
    let metaDirty = false;

    for (const key of ACCOUNT_STORAGE_KEYS) {
      if (this.cache_.has(key) && !(key in this.syncMeta_)) {
        this.syncMeta_[key] = 1;
        metaDirty = true;
      }
    }

    if (metaDirty) {
      this.persistSyncMeta_();
    }
  }

  /** What a key held before a local write: its value, stamp and owner tag. */
  private snapshotKey_(key: StorageKey): { v: string | null; t: number; owner?: string } {
    return { v: this.cache_.get(key) ?? null, t: this.syncMeta_[key] ?? 0, owner: this.owners_[key] };
  }

  /** After a local write of `key`: tag its owner, then hold it (attach not ready) or schedule the upload. */
  private afterLocalEdit_(key: StorageKey, before: { v: string | null; t: number; owner?: string }): void {
    if (!isAccountKey(key)) {
      return;
    }

    const isHeld = this.accountProvider_ !== null && !this.accountReady_;

    if (isHeld && this.endedAtAttach_.has(key)) {
      before = this.endedAtAttach_.get(key) ?? before;
    }
    const owner = this.accountProvider_ ? this.accountId_ : '';
    const hasHook = !!getAccountMergeHook(key);
    const beforeOwner = isHeld && hasHook ? (before.owner ?? this.untaggedOwner_(before)) : before.owner;
    const keepsOtherOwner = isHeld && hasHook && !!beforeOwner && beforeOwner !== owner;
    const nextOwner = keepsOtherOwner && beforeOwner ? beforeOwner : owner;
    const tagChanges = this.owners_[key] !== nextOwner;

    if (isHeld && !hasHook) {
      // No upload before the first merge is saved: the edit is held (with what it changed) and applied on top of it
      this.holdEdit_(key, before, tagChanges ? owner : undefined);

      return;
    }
    if (tagChanges) {
      /*
       * Counters edited before the first merge go through the merge hook; on top of another account's counters they
       * keep that owner (also when the value predates tags), so the merge resets them instead of uniting the other
       * account's progress into this one.
       */
      this.updateMarker_((current) => ({ ...current, owners: { ...current.owners, [key]: nextOwner } })).catch(() => undefined);
    }
    this.scheduleAccountFlush_(key);
  }

  /**
   * Owner of a value written before owner tags existed, by the same rule the merge uses: the previously attached other
   * account when the value is stamped no later than its recorded detach (no detach recorded: any stamp).
   */
  private untaggedOwner_(before: { v: string | null; t: number }): string | undefined {
    if (before.v === null) {
      return undefined;
    }

    const marker = this.readMarker_();

    if (!marker.last || marker.last === this.accountId_) {
      return undefined;
    }

    return before.t <= (marker.detachedAt ?? Number.POSITIVE_INFINITY) ? marker.last : undefined;
  }

  /** Records a held edit in the device marker (with the state before the first held edit of the key) and tags its owner. */
  private holdEdit_(key: StorageKey, before: { v: string | null; t: number; owner?: string }, owner: string | undefined): void {
    const accountId = this.accountId_;
    const value = this.cache_.get(key) ?? null;
    this.updateMarker_((current) => {
      const held = { ...current.held };
      const forAccount = { ...held[accountId] };
      const existing = forAccount[key];
      // Strictly increasing per key, so an edit repeated while the merge is saved is never taken for the applied one
      const t = existing ? Math.max(Date.now(), existing.t + 1) : Date.now();

      forAccount[key] = existing ? { ...existing, v: value, t } : { baseV: before.v, baseT: before.t, baseOwner: before.owner, v: value, t };
      held[accountId] = forAccount;

      return { ...current, held, owners: typeof owner === 'string' ? { ...current.owners, [key]: owner } : current.owners };
    }).catch(() => undefined);
  }

  private static parseOwners_(raw: unknown): Record<string, string> | undefined {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      return undefined;
    }

    return Object.fromEntries(Object.entries(raw).filter((entry): entry is [string, string] => typeof entry[1] === 'string'));
  }

  private static parseGuest_(raw: unknown): GuestSnapshot_ | undefined {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      return undefined;
    }

    const { owner, values } = raw as { owner?: unknown; values?: unknown };

    if (typeof owner !== 'string' || !values || typeof values !== 'object' || Array.isArray(values)) {
      return undefined;
    }

    const parsed: GuestSnapshot_['values'] = {};

    for (const [key, entry] of Object.entries(values)) {
      const { v, t } = (entry ?? {}) as { v?: unknown; t?: unknown };

      if (typeof v === 'string' && typeof t === 'number' && Number.isFinite(t)) {
        parsed[key] = { v, t };
      }
    }

    return { owner, values: parsed };
  }

  private static parseSeen_(raw: unknown): Record<string, number> | undefined {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      return undefined;
    }

    return Object.fromEntries(Object.entries(raw).filter((entry): entry is [string, number] => typeof entry[1] === 'number' && Number.isFinite(entry[1])));
  }

  private static parseHeld_(raw: unknown): Record<string, Record<string, HeldEdit>> | undefined {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      return undefined;
    }

    const isValue = (v: unknown): v is string | null => v === null || typeof v === 'string';
    const isEdit = (e: unknown): e is HeldEdit => {
      const r = e as Partial<HeldEdit> | null;

      return !!r && typeof r === 'object' && isValue(r.v) && isValue(r.baseV) && typeof r.t === 'number' && typeof r.baseT === 'number';
    };
    const result: Record<string, Record<string, HeldEdit>> = {};

    for (const [accountId, edits] of Object.entries(raw as Record<string, unknown>)) {
      if (edits && typeof edits === 'object') {
        result[accountId] = Object.fromEntries(Object.entries(edits).filter((entry): entry is [string, HeldEdit] => isEdit(entry[1])));
      }
    }

    return result;
  }

  private scheduleAccountFlush_(key: StorageKey): void {
    if (!this.accountProvider_ || !isAccountKey(key) || !this.accountReady_) {
      return;
    }

    this.pendingAccountWrites_.add(key);
    this.cancelAccountFlush_();
    this.accountFlushTimeout_ = setTimeout(() => this.flushAccountWrites_(), PersistenceManager.ACCOUNT_FLUSH_DEBOUNCE_MS_);
  }

  private cancelAccountFlush_(): void {
    if (this.accountFlushTimeout_) {
      clearTimeout(this.accountFlushTimeout_);
      this.accountFlushTimeout_ = null;
    }
  }

  private async flushAccountWrites_(): Promise<void> {
    this.cancelAccountFlush_();

    const provider = this.accountProvider_;

    if (!provider || !this.accountReady_ || this.pendingAccountWrites_.size === 0) {
      return;
    }

    const batch = new Map<StorageKey, AccountKvEntry>();

    for (const key of this.pendingAccountWrites_) {
      batch.set(key, { v: this.cache_.get(key) ?? null, t: this.getSyncTimestamp(key) });
    }
    this.pendingAccountWrites_.clear();

    try {
      await provider.push(batch);
      this.accountRetryCount_ = 0;
    } catch (e) {
      errorManagerInstance.debug(`Failed to push account settings batch: ${e}`);
      // Re-queue failed keys for the next flush
      for (const key of batch.keys()) {
        this.pendingAccountWrites_.add(key);
      }
      this.scheduleAccountRetry_();
    }
  }

  private scheduleAccountRetry_(): void {
    if (this.accountFlushTimeout_ || !this.accountProvider_ || !this.accountReady_) {
      return;
    }

    const delay = Math.min(PersistenceManager.ACCOUNT_RETRY_BASE_MS_ * 2 ** this.accountRetryCount_, PersistenceManager.ACCOUNT_RETRY_MAX_MS_);

    this.accountRetryCount_++;
    this.accountFlushTimeout_ = setTimeout(() => this.flushAccountWrites_(), delay);
  }

  private compareSemver_(a: string, b: string): number {
    const pa = a.split('.').map(Number);
    const pb = b.split('.').map(Number);

    for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
      const na = pa[i] || 0;
      const nb = pb[i] || 0;

      if (na < nb) {
        return -1;
      }
      if (na > nb) {
        return 1;
      }
    }

    return 0;
  }

  private static verifyKey_(key: string) {
    if (!Object.values(StorageKey).includes(key as StorageKey)) {
      throw new Error(`Invalid key: ${key}`);
    }
  }
}
