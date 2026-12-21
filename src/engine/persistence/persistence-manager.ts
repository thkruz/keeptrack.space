import { EventBus } from '../events/event-bus';
import { EventBusEvent } from '../events/event-bus-events';
import { t7e } from '../locales/keys';
import { errorManagerInstance } from '../utils/errorManager';
import { getRecordedAccountKeyDefaults, isAccountKeyDefault as isRecordedDefault } from './account-key-defaults';
import type { AccountKvEntry, AccountSyncProvider } from './account-sync-provider';
import { isCollectionKey, mergeUnrelatedEdit, rebaseEdit } from './held-edits';
import {
  GUEST_PROFILE,
  isValidProfileId,
  type ProfileChange,
  type ProfileEntry,
  type ProfileSeedEntry,
  ProfileStore,
  type StorageEventLike,
  type StorageEventSource,
  type StorageLike,
} from './profile-store';
import { StorageKey } from './storage-key';
import { ACCOUNT_STORAGE_KEYS, getAccountMergeHook, isAccountKey } from './storage-scope';
import { readStoredSessionUserId } from './stored-session';

/** Thrown when a pull resolves after its attach was detached or replaced, or another tab moved the device to another account. */
const SUPERSEDED_MESSAGE_ = 'Account sync superseded: the provider was detached or replaced during the pull';

/** Web Lock held while a tab moves the device between profiles (attach, sign-out, boot compaction). */
const PROFILE_LOCK_ = 'kt-account-profile';
/** Web Lock prefix of the single uploader of an account (the sync leader). */
const SYNC_LOCK_PREFIX_ = 'kt-account-sync:';

/*
 * Access settingsManager via the global to avoid a circular dependency with
 * settings.ts. Only the property this file reads is typed here.
 */
type SettingsManagerGlobal = { isBlockPersistence?: boolean };

const getSettingsManager_ = (): SettingsManagerGlobal | undefined => (globalThis as unknown as { settingsManager?: SettingsManagerGlobal }).settingsManager;

/** The part of the Web Locks API the manager uses. */
export interface LockManagerLike {
  request(name: string, callback: () => Promise<unknown>): Promise<unknown>;
}

type PmStorage = Pick<Storage, 'length' | 'key' | 'getItem' | 'setItem' | 'removeItem'>;
type PmStorageListener = (event: { key: string | null; storageArea?: unknown }) => void;

/** Test and tool seams; production uses localStorage, window storage events and navigator.locks. */
export interface PersistenceManagerOptions {
  storage?: PmStorage;
  /** Session storage, read only for the stored sign-in session of the one-time v13 move. */
  sessionStorage?: PmStorage | null;
  /** The cookie jar holding the session mirror, read only for the one-time v13 move. Production uses document. */
  cookieJar?: { cookie: string } | null;
  /** Where storage events from other tabs arrive. */
  events?: {
    addEventListener(type: 'storage', listener: PmStorageListener): void;
    removeEventListener(type: 'storage', listener: PmStorageListener): void;
  };
  /** null disables Web Locks (every tab uploads, profile moves are not serialised). */
  locks?: LockManagerLike | null;
  now?: () => number;
}

/** Empty lists and maps are the default of every collection key that has no recorded default. */
const EMPTY_COLLECTIONS_: readonly string[] = ['[]', '{}', ''];

/** True when `raw` is the code default of `key` (null, the recorded default, or an empty collection). */
const isAccountKeyDefault = (key: StorageKey, raw: string | null): boolean =>
  isRecordedDefault(key, raw) || (raw !== null && isCollectionKey(key) && EMPTY_COLLECTIONS_.includes(raw.trim()));

const defaultLocks_ = (): LockManagerLike | null => {
  const locks = (globalThis as { navigator?: { locks?: LockManagerLike } }).navigator?.locks;

  return locks && typeof locks.request === 'function' ? locks : null;
};

const defaultSessionStorage_ = (): StorageLike | null => {
  try {
    return typeof sessionStorage === 'undefined' ? null : sessionStorage;
  } catch {
    return null;
  }
};

const defaultCookieJar_ = (): { cookie: string } | null => (typeof document === 'undefined' ? null : document);

/**
 * The persisted-value store of the app. Account keys live in profiles (profile-store.ts): the guest's under their flat
 * names, each account's under its own prefix, so the owner of a value is its key name. A tab reads and writes the profile
 * it has applied; moving between profiles re-applies every account key live through `remoteSettingsApplied`.
 */
export class PersistenceManager {
  private static instance_: PersistenceManager;

  private readonly store_: ProfileStore;
  private readonly storage_: StorageLike | null;
  private readonly events_: StorageEventSource | undefined;
  private readonly locks_: LockManagerLike | null;
  private readonly now_: () => number;
  /** Values of the applied profile (account keys) and the device keys. */
  private cache_: Map<StorageKey, string> = new Map();
  private isInitialized_ = false;

  /** Depth of applies this manager drives; account-key writes made by listeners meanwhile are echoes and are dropped. */
  private applyDepth_ = 0;
  /** True while a profile switch is being applied (listeners reset to the default before applying a stored value). */
  private isSwitching_ = false;
  /** Account keys changed by another tab, applied together on the next task. */
  private queuedKeys_ = new Set<StorageKey>();
  private queuedTimer_: ReturnType<typeof setTimeout> | null = null;
  /** False until start-up has finished: owners that register later in start-up miss what is applied before then. */
  private isStartupComplete_ = false;
  /** Keys applied live before start-up finished (another tab's sign-in, sign-out or edit): announced again at its end. */
  private appliedDuringStartup_ = new Set<StorageKey>();
  /** Whether this page load told the user that a setting could not be saved. */
  private writeFailedShown_ = false;
  /** Whether the paused-move notice was shown in this page load. */
  private migrationPausedShown_ = false;
  /**
   * The keys whose value changed in this tab when another tab moved the device to an account, kept until this tab's own
   * pull of that account reports them. Which tab commits a sign-in first is a race; each tab still reports what changed
   * on its own screen, and the session decides which tab tells the user.
   */
  private followedSwitch_: { profile: string; keys: StorageKey[] } | null = null;
  /** The account signed in when this tab started: the owner of v13 flat data that no marker names yet. */
  private readonly bootSessionUserId_: string | null;

  private accountProvider_: AccountSyncProvider | null = null;
  /** Account id of the attached provider. */
  private accountId_ = '';
  /** True once the attach committed its first pull into the account's profile; nothing is uploaded before. */
  private accountReady_ = false;
  /** Bumped on every attach and detach, so a pull that resolves for an older attach is dropped. */
  private attachGeneration_ = 0;
  /** Account this tab uploads for (holds its sync lock), or null. */
  private leaderFor_: string | null = null;
  /** Values the last merge must upload that are not dirty (the server lost an acknowledged value). */
  private pendingMerged_: { accountId: string; entries: Map<StorageKey, AccountKvEntry> } | null = null;
  private leaderToken_: object | null = null;
  private releaseLeader_: (() => void) | null = null;
  /** The push in flight, if any; pushes never overlap. */
  private inFlight_: Promise<void> | null = null;
  private accountFlushTimeout_: ReturnType<typeof setTimeout> | null = null;
  private accountRetryCount_ = 0;

  /**
   * Outbound cloud pushes debounce longer than local writes: settings churn in
   * bursts (sliders, rapid toggles) and each push is a network PUT.
   */
  private static readonly ACCOUNT_FLUSH_DEBOUNCE_MS_ = 3000;
  /**
   * A failed push retries on its own (#426): first retry after 5 s, doubling to a 60 s ceiling; a successful push resets it.
   */
  private static readonly ACCOUNT_RETRY_BASE_MS_ = 5000;
  private static readonly ACCOUNT_RETRY_MAX_MS_ = 60000;
  /** Delay before a signed-out account's profile is reduced to its unsent edits. */
  private static readonly COMPACT_DELAY_MS_ = 2000;

  /**
   * Device-scope UX state that still persists when isBlockPersistence is set (phone mode, embeds).
   * The block exists so settings from another session do not override the phone/kiosk preset; the
   * onboarding state is not a setting, and without it the phone tour replays on every visit (#494).
   */
  private static readonly BLOCK_EXEMPT_KEYS_: readonly string[] = [StorageKey.ONBOARDING_STATE];

  /**
   * The constructor moves v13 flat storage into profiles once, then hydrates the cache from the profile the pointer
   * names, so settings init reads the right owner's values from the first frame.
   */
  private constructor(options: PersistenceManagerOptions = {}) {
    this.now_ = options.now ?? Date.now;
    this.locks_ = options.locks === undefined ? defaultLocks_() : options.locks;
    this.store_ = new ProfileStore({
      storage: options.storage,
      events: options.events,
      now: this.now_,
      onCorrupt: (storageKey) => errorManagerInstance.debug(`Unreadable stored record ignored: ${storageKey}`),
    });
    this.storage_ = options.storage ?? PersistenceManager.defaultStorage_();
    this.events_ = options.events ?? (options.storage ? undefined : PersistenceManager.defaultEvents_());

    const session = options.storage ? (options.sessionStorage ?? null) : (options.sessionStorage ?? defaultSessionStorage_());

    const cookieJar = options.cookieJar === undefined && !options.storage ? defaultCookieJar_() : (options.cookieJar ?? null);

    this.bootSessionUserId_ = readStoredSessionUserId(this.storage_, session, cookieJar);
    this.store_.migrateFromV13({ sessionUserId: this.bootSessionUserId_ });
    if (this.store_.didMigrationFallBack()) {
      // The data stays its account's and the move runs again at the next boot; the user is told when that account attaches
      errorManagerInstance.debug('v13 storage move paused: storage is full');
    }
    this.hydrate_();
    this.store_.onChange((change) => this.onProfileChange_(change));
    this.events_?.addEventListener('storage', (event) => this.onDeviceStorageEvent_(event));
  }

  static getInstance(): PersistenceManager {
    if (!PersistenceManager.instance_) {
      PersistenceManager.instance_ = new PersistenceManager();
    }

    return PersistenceManager.instance_;
  }

  /** A manager that is not the app singleton, over the given storage (tests, two-tab simulations). */
  static create(options: PersistenceManagerOptions): PersistenceManager {
    return new PersistenceManager(options);
  }

  /** For testing — resets the singleton. */
  static resetInstance(): void {
    PersistenceManager.instance_ = undefined as unknown as PersistenceManager;
  }

  /**
   * Async part of the boot: persistence blocking, and the compaction of every account profile the device does not
   * point at (unsent edits of signed-out accounts stay; everything the server has goes).
   */
  async initialize(): Promise<void> {
    if (this.isInitialized_) {
      return;
    }
    this.isInitialized_ = true;

    if (getSettingsManager_()?.isBlockPersistence) {
      const kept = PersistenceManager.BLOCK_EXEMPT_KEYS_.map((k) => [k, this.cache_.get(k as StorageKey)] as const);

      this.cache_.clear();
      for (const [k, v] of kept) {
        if (typeof v === 'string') {
          this.cache_.set(k as StorageKey, v);
        }
      }

      return;
    }

    await this.withProfileLock_(() => {
      const pointer = this.store_.getPointer();

      for (const profile of this.store_.listProfiles()) {
        if (profile.id !== pointer) {
          this.store_.compact(profile.id);
        }
      }
    }).catch(() => undefined);
  }

  // ---------------------------------------------------------------------------
  // Public API
  // ---------------------------------------------------------------------------

  getItem(key: string): string | null {
    if (this.isBlocked_(key)) {
      return null;
    }
    PersistenceManager.verifyKey_(key);

    return this.cache_.get(key as StorageKey) ?? null;
  }

  /**
   * The value storage itself holds for a key in the applied profile, read past the cache. A caller that must not act on a
   * write unless it is stored (removing the only other copy of some data) reads this back after saveItem.
   */
  readStoredItem(key: string): string | null {
    if (this.isBlocked_(key)) {
      return null;
    }
    PersistenceManager.verifyKey_(key);

    return this.store_.readValue(key);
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
    const storageKey = key as StorageKey;
    const isAccount = isAccountKey(storageKey);

    if (isAccount && this.applyDepth_ > 0) {
      // A listener re-saving while this manager applies a profile: the stored value is already the truth
      return;
    }
    /*
     * Equality short-circuit: identical writes must not stamp or re-trigger cloud pushes. This is also the echo
     * suppression that keeps a remotely-applied value from bouncing back to the cloud.
     */
    const current = this.cache_.get(storageKey) ?? null;

    if (current === value) {
      return;
    }
    if (isAccount && current === null && isAccountKeyDefault(storageKey, value)) {
      // The default where nothing is stored is not a choice: storing it would upload it as one
      return;
    }

    this.cache_.set(storageKey, value);
    if (!this.writeThrough_(storageKey, value) && this.storage_ !== null) {
      // A write storage refused (full, disabled) must not stay in the cache: readers would act on a value that is not stored.
      // With no storage at all (no localStorage), the cache is the only store and keeps the value for this session.
      this.syncCacheFromStore_(storageKey);
    }
  }

  removeItem(key: string): void {
    PersistenceManager.verifyKey_(key);
    const storageKey = key as StorageKey;

    if (isAccountKey(storageKey) && this.applyDepth_ > 0) {
      return;
    }
    if (!this.cache_.has(storageKey)) {
      return;
    }

    this.cache_.delete(storageKey);
    // Removals of account keys keep a stamp: a local tombstone, so a deletion here can win against an older value elsewhere
    if (!this.writeThrough_(storageKey, null) && this.storage_ !== null) {
      this.syncCacheFromStore_(storageKey);
    }
  }

  /** Make the cache hold what storage holds for one key of the applied profile. */
  private syncCacheFromStore_(key: StorageKey): void {
    const stored = this.store_.readValue(key);

    if (stored === null) {
      this.cache_.delete(key);
    } else {
      this.cache_.set(key, stored);
    }
  }

  /**
   * Wipe the guest profile and the device keys (the user's "clear local data"). Account profiles stay: their data is
   * the account's, and their unsent edits leave only with a sync. So do flat values a paused v13 move still owns. The cache is reloaded from the applied profile.
   */
  clear(): void {
    // Flat values a paused v13 move still owns are its account's: finish the move first, and keep what still cannot move
    if (this.store_.pendingMigrationOwner() !== null) {
      this.store_.migrateFromV13({ sessionUserId: this.bootSessionUserId_ });
    }
    const ownedByMove = this.store_.pendingMigrationOwner() !== null;

    for (const key of Object.values(StorageKey)) {
      if (ownedByMove && isAccountKey(key)) {
        continue;
      }
      try {
        this.storage_?.removeItem(key);
      } catch {
        // Storage might be disabled
      }
    }
    this.cache_.clear();
    this.hydrate_();
  }

  private isBlocked_(key: string): boolean {
    return !!getSettingsManager_()?.isBlockPersistence && !PersistenceManager.BLOCK_EXEMPT_KEYS_.includes(key);
  }

  /**
   * Kept for the plugin API signature. Stored data is never wiped on a version change: profiles must survive upgrades.
   * @deprecated Does nothing since v14; remove the call. Goes in v15.
   */
  validateStorage(): void {
    // Intentionally empty.
  }

  /** Drops cache entries that are not storage keys. */
  verifyStorage(): void {
    const validKeys = new Set<string>(Object.values(StorageKey));

    for (const key of this.cache_.keys()) {
      if (!validKeys.has(key)) {
        this.cache_.delete(key);
      }
    }
  }

  /** Edit stamp (epoch ms) of an account key in the applied profile (0 = never stamped or a seed). */
  getSyncTimestamp(key: StorageKey): number {
    return this.store_.readEntry(key)?.t ?? 0;
  }

  /** The profile this tab shows and writes: '' for the guest, else the account id. */
  getAppliedProfile(): string {
    return this.store_.getAppliedProfile();
  }

  /** True when the values shown belong to a signed-in account (its profile is applied), false for the guest. */
  isAccountProfileApplied(): boolean {
    return this.store_.getAppliedProfile() !== GUEST_PROFILE;
  }

  /** True while a profile switch is being applied: a listener resets the key to its default before applying the stored value. */
  isApplyingProfileSwitch(): boolean {
    return this.isSwitching_;
  }

  // ---------------------------------------------------------------------------
  // Account sync (per-key newest-wins against a cloud kv store)
  // ---------------------------------------------------------------------------

  /**
   * Attach the signed-in account's cloud transport and pull its data.
   *
   * No complete profile of the account on this device (its first sign-in here, or after a sign-out): the device stays
   * on the guest profile until the pull succeeds; then the account's profile is built in one step (its unsent edits
   * from an earlier session newest-wins against the server, then the server's values, then old-format server fields
   * that differ from the default, then guest values that differ from the default for keys the account never stored),
   * stored, pointed at and applied live. A failed, partial or superseded pull writes nothing under the account's name.
   *
   * A complete profile (a reload while signed in): the profile is already applied; the pull merges into it per key,
   * newest-wins, with unsent collection edits rebased onto newer server lists, and merge hooks for counters.
   *
   * Nothing is uploaded before this first pull is committed. Returns the keys whose value changed in this tab (already
   * applied live through `remoteSettingsApplied`). Rejects when the pull fails or the attach was superseded.
   * A key that only moved between no value and its recorded default is applied but not returned: nothing changed on
   * screen, so it is not a restored setting.
   */
  async attachAccountSyncProvider(provider: AccountSyncProvider, options: { accountId?: string } = {}): Promise<StorageKey[]> {
    if (getSettingsManager_()?.isBlockPersistence) {
      return [];
    }

    const accountId = options.accountId ?? '';

    if (!isValidProfileId(accountId)) {
      throw new Error('attachAccountSyncProvider: an account id is required');
    }
    if (this.accountProvider_) {
      await this.detachAccountSyncProvider({ flushPending: this.accountId_ === accountId });
    }

    const applied = this.store_.getAppliedProfile();

    if (applied !== GUEST_PROFILE && applied !== accountId) {
      // Another account's profile is applied (its session ended without a sign-out here): leave it first
      await this.endAccountSession({ flushPending: false, accountId: applied });
    }

    this.accountProvider_ = provider;
    this.accountId_ = accountId;
    this.accountReady_ = false;
    this.accountRetryCount_ = 0;
    const generation = ++this.attachGeneration_;

    const remote = await provider.pull();

    this.assertCurrent_(provider, generation);
    const { changed, toPush } = await this.withProfileLock_(() => {
      this.assertCurrent_(provider, generation);

      return this.commitPull_(accountId, remote);
    });

    this.assertCurrent_(provider, generation);
    this.accountReady_ = true;
    this.requestLeadership_(accountId);
    await this.pushMerged_(provider, accountId, toPush);

    return changed;
  }

  /**
   * End the account's session on this device: optionally upload unsent edits (bounded), then point the device at the
   * guest profile and apply it live. The account's unsent edits stay in its namespace (an upload still in flight
   * acknowledges into it when it settles); the rest of its profile is compacted away. Returns the keys whose value
   * changed in this tab (already applied live).
   */
  async endAccountSession(options: { flushPending: boolean; flushTimeoutMs?: number; accountId?: string } = { flushPending: false }): Promise<StorageKey[]> {
    const applied = this.store_.getAppliedProfile();
    const accountId = this.accountProvider_ ? this.accountId_ : (options.accountId ?? applied);

    if (this.accountProvider_) {
      if (options.flushPending && this.accountReady_) {
        await Promise.race([this.flushAccountWrites_(true), new Promise<void>((resolve) => setTimeout(resolve, options.flushTimeoutMs ?? 3000))]);
      }
      await this.detachAccountSyncProvider({ flushPending: false });
    }
    if (accountId === GUEST_PROFILE || !isValidProfileId(accountId)) {
      return [];
    }

    const changed = await this.withProfileLock_(() => {
      if (this.store_.getPointer() === accountId || this.store_.getAppliedProfile() === accountId) {
        this.store_.switchTo(GUEST_PROFILE);
      }

      return this.applyLive_(ACCOUNT_STORAGE_KEYS, true);
    });

    this.scheduleCompaction_(accountId);

    return changed;
  }

  /**
   * Stop syncing without moving the profile (a replaced attach, tests). Unsent edits are uploaded first unless
   * flushPending is false; they stay dirty in the profile either way. A pull still in flight is discarded.
   */
  async detachAccountSyncProvider(options?: { flushPending?: boolean }): Promise<void> {
    const provider = this.accountProvider_;

    if (!provider) {
      return;
    }
    if (options?.flushPending !== false && this.accountReady_) {
      await this.flushAccountWrites_(true);
    }
    this.cancelAccountFlush_();
    this.accountProvider_ = null;
    this.accountReady_ = false;
    this.attachGeneration_++;
    this.releaseLeadership_();

    // The uploader lives until its request settles, so its acknowledgement still reaches the account's namespace
    const inFlight = this.inFlight_;

    if (inFlight !== null) {
      inFlight
        .catch(() => undefined)
        .then(
          () => provider.dispose?.(),
          () => undefined
        );
    } else {
      await provider.dispose?.();
    }
  }

  /** Whether a cloud transport is currently attached. */
  hasAccountSyncProvider(): boolean {
    return this.accountProvider_ !== null;
  }

  /**
   * Run a full pull-merge-push cycle now ("Sync now"). Returns the changed keys, or null when no provider is attached or
   * its first pull has not been committed: the caller then attaches again.
   */
  async syncAccountNow(): Promise<StorageKey[] | null> {
    const provider = this.accountProvider_;

    if (!provider || !this.accountReady_) {
      return null;
    }
    this.cancelAccountFlush_();
    const accountId = this.accountId_;
    const generation = this.attachGeneration_;
    const remote = await provider.pull();

    this.assertCurrent_(provider, generation);
    const { changed, toPush } = await this.withProfileLock_(() => {
      this.assertCurrent_(provider, generation);

      return this.commitPull_(accountId, remote);
    });

    await this.pushMerged_(provider, accountId, toPush);

    return changed;
  }

  // ---------------------------------------------------------------------------
  // Backward-compatible accessor
  // ---------------------------------------------------------------------------

  /**
   * The browser's local storage, for device keys only.
   *
   * @deprecated A synced key is stored per profile (a signed-in device keeps the account's value under another name),
   * so reading one here returns the guest's value. Use getItem and saveItem.
   */
  get storage(): Storage {
    return localStorage;
  }

  // ---------------------------------------------------------------------------
  // Profiles: hydration, live apply, cross-tab
  // ---------------------------------------------------------------------------

  private hydrate_(): void {
    for (const key of Object.values(StorageKey)) {
      const value = this.store_.readValue(key);

      if (value === null) {
        this.cache_.delete(key);
      } else {
        this.cache_.set(key, value);
      }
    }
  }

  /**
   * Re-read `keys` from the applied profile, update the cache and announce the changed ones in the same task, so no
   * save can run between the swap and the listeners. Returns the changed keys. `effectiveOut` receives the changed keys
   * whose effective value changed too: a key that only moved between no value and its recorded default (v13 stored
   * every default) changed in storage but not on screen.
   */
  private applyLive_(keys: readonly StorageKey[], isSwitch: boolean, effectiveOut?: StorageKey[]): StorageKey[] {
    const changed: StorageKey[] = [];

    for (const key of keys) {
      const next = this.store_.readValue(key);
      const prev = this.cache_.get(key) ?? null;

      if (next !== prev) {
        if (next === null) {
          this.cache_.delete(key);
        } else {
          this.cache_.set(key, next);
        }
        changed.push(key);
        if (effectiveOut && !(isRecordedDefault(key, prev) && isRecordedDefault(key, next))) {
          effectiveOut.push(key);
        }
      }
    }
    if (changed.length > 0) {
      if (!this.isStartupComplete_) {
        for (const key of changed) {
          this.appliedDuringStartup_.add(key);
        }
      }
      this.announce_(changed, isSwitch);
    }

    return changed;
  }

  /** Tell the owners that `keys` hold new values, in one task; account-key writes they make meanwhile are echoes. */
  private announce_(keys: StorageKey[], isSwitch: boolean): void {
    this.applyDepth_++;
    const wasSwitching = this.isSwitching_;

    this.isSwitching_ = isSwitch;
    try {
      EventBus.getInstance().emit(EventBusEvent.remoteSettingsApplied, keys);
    } finally {
      this.isSwitching_ = wasSwitching;
      this.applyDepth_--;
    }
  }

  /**
   * Called once when start-up has finished, before the app saves anything. Another tab can move the device to an
   * account (or back to the guest) while this tab starts: the profile switch is applied, but owners that registered
   * later in start-up never heard of it and still hold the values they loaded before. Their first save would then store
   * those stale values in the new profile as fresh edits, and the sync leader would upload them over the account's.
   * The keys applied before now are announced again, as a profile switch, so every owner shows the stored value.
   */
  completeStartup(): void {
    if (this.isStartupComplete_) {
      return;
    }
    this.isStartupComplete_ = true;
    const keys = [...this.appliedDuringStartup_];

    this.appliedDuringStartup_.clear();
    if (keys.length > 0) {
      this.announce_(keys, true);
    }
  }

  /** Write one value to the applied profile; false when storage refused it. */
  private writeThrough_(key: StorageKey, value: string | null): boolean {
    const result = this.store_.writeValue(key, value);

    if (!result.ok) {
      errorManagerInstance.debug(`Failed to write to storage: ${key} (${'reason' in result ? result.reason : 'error'})`);
      if ('reason' in result && result.reason === 'quota' && !this.writeFailedShown_) {
        /*
         * Storage is full: the edit is not stored (the cache returns to the stored value) and, for an account key, not
         * uploaded. Say so once per page load, for the guest as well. Storage the browser refuses outright stays silent:
         * nothing can be stored then, and the user chose it.
         */
        this.writeFailedShown_ = true;
        const isAccountEdit = isAccountKey(key) && this.store_.getAppliedProfile() !== GUEST_PROFILE;

        errorManagerInstance.warn(t7e(isAccountEdit ? 'errorMsgs.Persistence.accountWriteFailed' : 'errorMsgs.Persistence.writeFailed'));
      }

      return false;
    }
    if (isAccountKey(key) && this.accountReady_ && this.store_.getAppliedProfile() === this.accountId_) {
      this.scheduleAccountFlush_();
    }

    return true;
  }

  private onProfileChange_(change: ProfileChange): void {
    switch (change.kind) {
      case 'pointer': {
        if (this.accountProvider_ && this.accountId_ === change.previous) {
          // Another tab moved the device off this account: stop uploading for it; its unsent entries stay in its namespace
          this.detachAccountSyncProvider({ flushPending: false }).catch(() => undefined);
        }
        const effective: StorageKey[] = [];

        this.applyLive_(ACCOUNT_STORAGE_KEYS, true, effective);
        const applied = this.store_.getAppliedProfile();

        this.followedSwitch_ = applied === GUEST_PROFILE ? null : { profile: applied, keys: effective };
        break;
      }
      case 'cleared':
        this.hydrate_();
        this.applyLive_(ACCOUNT_STORAGE_KEYS, true);
        break;
      case 'entry':
      case 'guest':
        if (change.forApplied) {
          this.queueKey_(change.storageKey as StorageKey);
        }
        if (change.kind === 'entry' && change.profile === this.accountId_ && this.accountReady_) {
          // An edit another tab made: the leader uploads it
          this.scheduleAccountFlush_();
        }
        break;
      default:
        break;
    }
  }

  /** Device keys changed by another tab: refresh the cache. Account keys go through the profile store. */
  private onDeviceStorageEvent_(event: StorageEventLike): void {
    const key = event.key;

    if (key === null || !Object.values(StorageKey).includes(key as StorageKey) || isAccountKey(key as StorageKey)) {
      return;
    }
    const value = this.store_.readValue(key);

    if (value === null) {
      this.cache_.delete(key as StorageKey);
    } else {
      this.cache_.set(key as StorageKey, value);
    }
  }

  private queueKey_(key: StorageKey): void {
    this.queuedKeys_.add(key);
    this.queuedTimer_ ??= setTimeout(() => {
      this.queuedTimer_ = null;
      const keys = [...this.queuedKeys_];

      this.queuedKeys_.clear();
      this.applyLive_(keys, false);
    }, 0);
  }

  // ---------------------------------------------------------------------------
  // Merge
  // ---------------------------------------------------------------------------

  /** Tell the user once per page load that the v13 move is paused; the sync retries that follow stay silent. */
  private warnMigrationPaused_(): void {
    if (this.migrationPausedShown_) {
      return;
    }
    this.migrationPausedShown_ = true;
    errorManagerInstance.warn(t7e('errorMsgs.Persistence.migrationPaused'));
  }

  /** Commit a pull into the account's profile (create or merge), point at it and apply it live. Runs under the profile lock. */
  private commitPull_(accountId: string, remote: Map<StorageKey, AccountKvEntry>): { changed: StorageKey[]; toPush: Map<StorageKey, AccountKvEntry> } {
    const pointer = this.store_.getPointer();

    if (pointer !== GUEST_PROFILE && pointer !== accountId) {
      // Another tab signed in to another account meanwhile
      throw new Error(SUPERSEDED_MESSAGE_);
    }
    let toPush = new Map<StorageKey, AccountKvEntry>();
    const wasApplied = this.store_.getAppliedProfile() === accountId;

    if (this.store_.isMigrationUnfinished() && this.store_.pendingMigrationOwner() === null && !this.store_.migrateFromV13({ sessionUserId: this.bootSessionUserId_ })) {
      /*
       * No pointer and no marker: the boot's move did not even start, so the flat data's owner is the account signed in at
       * boot (or the guest when none was). Building a profile and a pointer over that unowned data would hand it to
       * whoever signs in, so nothing is created until the move has run. With nothing to move (no storage at all, or no
       * v13 data left) there is no paused move to report.
       */
      if (this.store_.holdsUnmovedV13Data()) {
        this.warnMigrationPaused_();
      }
      throw new Error('Account profile could not be stored');
    }
    if (this.store_.pendingMigrationOwner() === accountId && !this.store_.migrateFromV13({ sessionUserId: accountId })) {
      // Its v13 data could not all move yet: building a profile beside it would not fit either, and nothing is lost by waiting
      this.warnMigrationPaused_();
      throw new Error('Account profile could not be stored');
    }
    if (this.store_.readMeta(accountId)?.complete) {
      if (!wasApplied && !this.store_.switchTo(accountId)) {
        throw new Error('Account profile could not be applied');
      }
      if (this.store_.readMeta(accountId)?.pruneDefaults) {
        // A profile moved from v13 storage holds the defaults v13 stored: they are not the user's choices, so never upload them
        this.store_.pruneDefaultEntries(accountId, getRecordedAccountKeyDefaults());
      }
      toPush = this.mergeIntoProfile_(accountId, remote);
      if (!this.store_.isSeedOwed(accountId)) {
        // A profile built before the device kept a record, or moved from v13: it was built, so it never takes a seed again
        this.store_.markBuilt(accountId);
      }
    } else {
      if (this.store_.readMeta(accountId)?.pruneDefaults) {
        // A v13 profile left before its first sync: its stored defaults are still not choices, so they never seed or upload
        this.store_.pruneDefaultEntries(accountId, getRecordedAccountKeyDefaults());
      }
      /*
       * Guest choices fill the account's empty keys only the first time its profile is built on this device. A later
       * build (after a sign-out compacted it away) must not, or a value the account deleted since comes back each time.
       */
      const firstBuild = !this.store_.wasBuilt(accountId);

      // Only edits the server does not have may survive from an earlier session of this account
      this.store_.compact(accountId);
      // Flat values that an unfinished v13 move still owns belong to the account that stored them, never to this one
      const offersGuest = firstBuild && !this.store_.isMigrationUnfinished();
      const entries = this.buildProfileEntries_(accountId, remote, offersGuest);

      if (firstBuild) {
        // Until a build has offered the guest's choices, the next one offers them again
        this.store_.markSeedOwed(accountId);
      }
      // Storage full: the account's own values still go in; guest choices stay with the guest instead of seeding the account
      const seeded = this.store_.createProfile(accountId, entries, { lastPullAt: this.now_() });

      if (!seeded && !this.store_.createProfile(accountId, this.buildProfileEntries_(accountId, remote, false), { lastPullAt: this.now_() })) {
        throw new Error('Account profile could not be stored');
      }
      if (!firstBuild || (seeded && offersGuest)) {
        this.store_.markBuilt(accountId);
      }
      if (!this.store_.switchTo(accountId)) {
        throw new Error('Account profile could not be applied');
      }
    }

    const changed: StorageKey[] = [];
    const followed = this.followedSwitch_;

    this.followedSwitch_ = null;
    this.applyLive_(ACCOUNT_STORAGE_KEYS, !wasApplied, changed);
    /*
     * Another tab committed this sign-in first and this tab already followed it: what changed on this screen then is what
     * this pull reports. Every tab reports its own changes; the session shows the notice only in the tab the user signed
     * in from.
     */
    if (wasApplied && followed?.profile === accountId) {
      changed.unshift(...followed.keys.filter((key) => !changed.includes(key)));
    }

    return { changed, toPush };
  }

  /** The entries of a new account profile, from the pull, the account's unsent edits and the guest profile (read only). */
  private buildProfileEntries_(accountId: string, remote: Map<StorageKey, AccountKvEntry>, withGuestChoices = true): Record<string, ProfileSeedEntry> {
    const entries: Record<string, ProfileSeedEntry> = {};

    for (const key of ACCOUNT_STORAGE_KEYS) {
      const residual = this.store_.readEntry(key, accountId);
      const isResidualDirty = !!residual && residual.t > this.store_.readAck(key, accountId);
      const pulled = remote.get(key);
      const kv = pulled && !pulled.seeded ? pulled : undefined;
      const seed = pulled?.seeded ? pulled : undefined;
      const guest = this.store_.readEntry(key, GUEST_PROFILE);
      const guestChoice = withGuestChoices && guest && !isAccountKeyDefault(key, guest.v) ? guest : null;
      const hook = getAccountMergeHook(key);
      let entry: ProfileSeedEntry | null = null;

      /*
       * The server cannot delete a key, so a removed one stays as a null value: with no unsent edit of the account to
       * order against it, it is no value at all, and a guest choice fills it as it fills a key the account never stored.
       */
      if (hook) {
        entry = PersistenceManager.hookEntry_(hook, [isResidualDirty ? residual : null, guestChoice], kv);
      } else if (residual && isResidualDirty) {
        entry = this.resolveAgainstRemote_(key, residual, kv);
      } else if (kv && kv.v !== null) {
        entry = { v: kv.v, t: kv.t, ack: kv.t };
      } else if (seed && !isAccountKeyDefault(key, seed.v)) {
        entry = { v: seed.v, t: 0 };
      } else if (guestChoice) {
        // Stamped after a null value the server holds, so a device still holding that null value takes the seed
        entry = { v: guestChoice.v, t: Math.max(guestChoice.t, (kv?.t ?? 0) + 1, 1) };
      }
      if (entry) {
        entries[key] = entry;
      }
    }

    return entries;
  }

  /** An unsent edit against the server's entry: newest wins; a collection edit loses only its untouched items. */
  private resolveAgainstRemote_(key: StorageKey, local: ProfileEntry, kv: AccountKvEntry | undefined): ProfileSeedEntry {
    if (kv && local.t > kv.t && isCollectionKey(key) && local.b === null) {
      // Made on nothing: its time says nothing about the server's items, so it never replaces one
      const merged = mergeUnrelatedEdit(key, local.v, kv.v);

      // Nothing of the edit is left: the server's value stays, acknowledged, so no identical value is uploaded
      return PersistenceManager.sameJson_(merged, kv.v) ? { v: kv.v, t: kv.t, ack: kv.t } : { v: merged, t: local.t };
    }
    if (!kv || local.t > kv.t) {
      return { v: local.v, t: local.t };
    }
    if (isCollectionKey(key) && local.b !== undefined) {
      // The server's value is newer: in a map of values it keeps a value both sides changed
      const rebased = rebaseEdit(key, local.b, local.v, kv.v, false);

      if (!PersistenceManager.sameJson_(rebased, kv.v)) {
        return { v: rebased, t: Math.max(this.now_(), kv.t + 1), ack: kv.t };
      }
    }

    return { v: kv.v, t: kv.t, ack: kv.t };
  }

  /** Merge hook keys (counters): every side folds through the hook; dirty when the result is not the server's. */
  private static hookEntry_(
    hook: (localV: string | null, remoteV: string | null) => string | null,
    locals: (ProfileEntry | null)[],
    kv: AccountKvEntry | undefined
  ): ProfileSeedEntry | null {
    let merged: string | null = null;
    let t = 1;

    for (const side of locals) {
      if (side && side.v !== null) {
        merged = merged === null ? side.v : hook(merged, side.v);
        t = Math.max(t, side.t);
      }
    }
    if (merged === null && (kv?.v ?? null) === null) {
      return null;
    }
    if (merged === null) {
      return { v: kv?.v ?? null, t: kv?.t ?? 1, ack: kv?.t };
    }
    merged = kv && kv.v !== null ? hook(merged, kv.v) : merged;
    if (kv && merged === kv.v) {
      return { v: merged, t: kv.t, ack: kv.t };
    }

    return { v: merged, t: Math.max(t, (kv?.t ?? 0) + 1), ...(kv ? { ack: kv.t } : {}) };
  }

  /** Merge a pull into a complete profile per key. Returns the entries to push that the dirty rule does not cover. */
  private mergeIntoProfile_(accountId: string, remote: Map<StorageKey, AccountKvEntry>): Map<StorageKey, AccountKvEntry> {
    const toPush = new Map<StorageKey, AccountKvEntry>();

    for (const key of ACCOUNT_STORAGE_KEYS) {
      const local = this.store_.readEntry(key, accountId);
      const pulled = remote.get(key);
      const hook = getAccountMergeHook(key);

      if (hook) {
        const isDirty = !!local && local.t > this.store_.readAck(key, accountId);
        const entry = PersistenceManager.hookEntry_(hook, [local], pulled?.seeded ? undefined : pulled);

        if (entry && (entry.v !== (local?.v ?? null) || (!isDirty && entry.t !== local?.t))) {
          this.store_.putEntry(key, { v: entry.v, t: entry.t }, accountId, local, entry.ack);
        }
        continue;
      }
      if (pulled?.seeded) {
        // An old-format server field only fills a key with nothing stored, never uploaded
        if (!local && pulled.v !== null && !isAccountKeyDefault(key, pulled.v)) {
          this.store_.putEntry(key, { v: pulled.v, t: 0 }, accountId, null);
        }
        continue;
      }
      this.mergeByTimestamp_(key, local, pulled, accountId, toPush);
    }

    return toPush;
  }

  private mergeByTimestamp_(key: StorageKey, local: ProfileEntry | null, pulled: AccountKvEntry | undefined, accountId: string, toPush: Map<StorageKey, AccountKvEntry>): void {
    const localT = local?.t ?? 0;
    const remoteT = pulled?.t ?? 0;

    if (pulled && remoteT > localT) {
      const isDirty = !!local && localT > this.store_.readAck(key, accountId);
      const next = local && isDirty ? this.resolveAgainstRemote_(key, local, pulled) : { v: pulled.v, t: pulled.t, ack: pulled.t };
      const b = next.t > pulled.t && isCollectionKey(key) ? pulled.v : undefined;

      this.store_.putEntry(key, b === undefined ? { v: next.v, t: next.t } : { v: next.v, t: next.t, b }, accountId, local, next.ack);

      return;
    }
    if (local && localT > remoteT && localT > 0) {
      if (local.v === (pulled?.v ?? null)) {
        // Same value on both sides: nothing to upload
        this.store_.writeAck(key, localT, accountId);
      } else if (pulled && isCollectionKey(key) && local.b !== undefined && remoteT > this.store_.readAck(key, accountId)) {
        this.rebaseOntoUnseen_(key, local, pulled, accountId, toPush);
      } else {
        toPush.set(key, { v: local.v, t: localT });
      }
    }
  }

  /**
   * A newer unsent list edit made on a value older than the server's (or on nothing, as a list converted from v13
   * storage at start-up before the first download): only its additions, removals and item changes move onto the
   * server's value, so the server's items the device never saw are kept instead of being replaced. An edit made on
   * nothing never replaces a server item at all (see {@link mergeUnrelatedEdit}).
   */
  private rebaseOntoUnseen_(key: StorageKey, local: ProfileEntry, pulled: AccountKvEntry, accountId: string, toPush: Map<StorageKey, AccountKvEntry>): void {
    const rebased = local.b === null ? mergeUnrelatedEdit(key, local.v, pulled.v) : rebaseEdit(key, local.b ?? null, local.v, pulled.v);

    if (rebased === pulled.v || PersistenceManager.sameJson_(rebased, pulled.v)) {
      this.store_.putEntry(key, { v: pulled.v, t: pulled.t }, accountId, local, pulled.t);

      return;
    }
    const t = Math.max(local.t, pulled.t + 1);

    if (this.store_.putEntry(key, { v: rebased, t, b: pulled.v }, accountId, local, pulled.t)) {
      toPush.set(key, { v: rebased, t });
    }
  }

  /** True when both raw values parse to the same JSON (formatting aside). */
  private static sameJson_(a: string | null, b: string | null): boolean {
    if (a === null || b === null) {
      return a === b;
    }
    try {
      return JSON.stringify(JSON.parse(a)) === JSON.stringify(JSON.parse(b));
    } catch {
      return false;
    }
  }

  // ---------------------------------------------------------------------------
  // Upload
  // ---------------------------------------------------------------------------

  private assertCurrent_(provider: AccountSyncProvider, generation: number): void {
    if (generation !== this.attachGeneration_ || this.accountProvider_ !== provider) {
      throw new Error(SUPERSEDED_MESSAGE_);
    }
  }

  /**
   * Between a download and its upload: the session that downloaded is still attached, and no other account took the
   * device meanwhile (another tab's sign-in is visible in storage before its event arrives). Otherwise the batch stays held.
   */
  private assertUploadTarget_(provider: AccountSyncProvider, generation: number, accountId: string): void {
    this.assertCurrent_(provider, generation);
    const pointer = this.store_.getPointer();

    if (pointer !== accountId && pointer !== GUEST_PROFILE) {
      throw new Error(SUPERSEDED_MESSAGE_);
    }
  }

  /** The dirty entries of an account (stamp above acknowledgement), plus `extra`. */
  private collectDirty_(accountId: string, extra?: Map<StorageKey, AccountKvEntry>): Map<StorageKey, AccountKvEntry> {
    const batch = new Map<StorageKey, AccountKvEntry>(extra);

    for (const key of this.store_.listDirtyKeys(accountId)) {
      const entry = this.store_.readEntry(key, accountId);

      if (entry) {
        batch.set(key as StorageKey, { v: entry.v, t: entry.t });
      }
    }

    return batch;
  }

  private async pushMerged_(provider: AccountSyncProvider, accountId: string, toPush: Map<StorageKey, AccountKvEntry>): Promise<void> {
    // Acknowledged values the server no longer has are not dirty: keep them until this tab uploads (leadership may come later)
    this.pendingMerged_ = toPush.size > 0 ? { accountId, entries: toPush } : null;
    if (this.leaderFor_ !== accountId) {
      return;
    }
    try {
      await this.pushBatch_(provider, accountId, this.collectDirty_(accountId, this.takePendingMerged_(accountId)));
    } catch (e) {
      this.restorePendingMerged_(accountId, toPush);
      // The pulled values are applied; the push retries on its own
      errorManagerInstance.debug(`Failed to push merged account settings: ${e}`);
      this.scheduleAccountRetry_();
    }
  }

  /**
   * The merge's uploads still owed to `accountId` (removed: the caller sends them). They may have waited a long time for
   * leadership, so a key whose stored entry is no longer the snapshot (a newer pull or edit replaced it) is dropped: the
   * stored entry is the one that counts, and a dirty one goes up with the dirty batch anyway.
   */
  private takePendingMerged_(accountId: string): Map<StorageKey, AccountKvEntry> | undefined {
    const pending = this.pendingMerged_;

    if (pending?.accountId !== accountId) {
      return undefined;
    }
    this.pendingMerged_ = null;
    const current = new Map<StorageKey, AccountKvEntry>();

    for (const [key, held] of pending.entries) {
      const stored = this.store_.readEntry(key, accountId);

      if (stored?.v === held.v && stored.t === held.t) {
        current.set(key, held);
      }
    }

    return current;
  }

  /** Put back merge uploads whose push failed, so the retry sends them (unless a newer merge replaced them). */
  private restorePendingMerged_(accountId: string, entries: Map<StorageKey, AccountKvEntry> | undefined): void {
    if (entries && entries.size > 0 && !this.pendingMerged_ && this.accountId_ === accountId) {
      this.pendingMerged_ = { accountId, entries };
    }
  }

  /**
   * Push a batch; on success acknowledge each key with the stamp that was sent (never the current stamp, so an edit made
   * while the request was in flight stays dirty), in the namespace of the account the batch belongs to.
   */
  private pushBatch_(provider: AccountSyncProvider, accountId: string, batch: Map<StorageKey, AccountKvEntry>): Promise<void> {
    if (batch.size === 0) {
      return Promise.resolve();
    }
    const previous = this.inFlight_ ?? Promise.resolve();
    const run = previous
      .catch(() => undefined)
      .then(() => provider.push(batch))
      .then(() => {
        for (const [key, entry] of batch) {
          this.store_.writeAck(key, entry.t, accountId);
        }
        this.accountRetryCount_ = 0;
        if (this.store_.getPointer() !== accountId) {
          // A late upload of a signed-out account: what the server now has leaves the device
          this.store_.compact(accountId);
        }
      });

    this.inFlight_ = run;
    const clear = (): void => {
      if (this.inFlight_ === run) {
        this.inFlight_ = null;
      }
    };

    run.then(clear, clear);

    return run;
  }

  private scheduleAccountFlush_(): void {
    if (!this.accountProvider_ || !this.accountReady_) {
      return;
    }
    this.cancelAccountFlush_();
    this.accountFlushTimeout_ = setTimeout(() => {
      this.flushAccountWrites_().catch(() => undefined);
    }, PersistenceManager.ACCOUNT_FLUSH_DEBOUNCE_MS_);
  }

  private cancelAccountFlush_(): void {
    if (this.accountFlushTimeout_) {
      clearTimeout(this.accountFlushTimeout_);
      this.accountFlushTimeout_ = null;
    }
  }

  /** Upload every dirty entry of the attached account. Only the sync leader uploads, unless `force` (the final flush at sign-out). */
  private async flushAccountWrites_(force = false): Promise<void> {
    this.cancelAccountFlush_();
    const provider = this.accountProvider_;
    const accountId = this.accountId_;

    if (!provider || !this.accountReady_ || (!force && this.leaderFor_ !== accountId)) {
      return;
    }
    if (this.inFlight_ !== null) {
      await this.inFlight_.catch(() => undefined);
      if (this.accountProvider_ !== provider) {
        return;
      }
    }
    const generation = this.attachGeneration_;
    let extra = this.takePendingMerged_(accountId);

    try {
      if ([...this.collectDirty_(accountId, extra).keys()].some(isCollectionKey)) {
        extra = await this.mergeLatestBeforeUpload_(provider, accountId, extra);
        this.assertUploadTarget_(provider, generation, accountId);
      }
      await this.pushBatch_(provider, accountId, this.collectDirty_(accountId, extra));
    } catch (e) {
      this.restorePendingMerged_(accountId, extra);
      errorManagerInstance.debug(`Failed to push account settings batch: ${e}`);
      this.scheduleAccountRetry_();
    }
  }

  /**
   * The server replaces a key's value whole and does not check its time, so a list or map built on what this device last
   * downloaded would drop entries another device added since. Download the account's values once for the batch, merge
   * them per entry (the pull merge rules) and apply the result live, then the caller uploads. A failed download throws:
   * the edits stay held and the caller retries. Returns the merge's own uploads joined to `extra`.
   */
  private async mergeLatestBeforeUpload_(
    provider: AccountSyncProvider,
    accountId: string,
    extra: Map<StorageKey, AccountKvEntry> | undefined
  ): Promise<Map<StorageKey, AccountKvEntry>> {
    const generation = this.attachGeneration_;
    let remote: Map<StorageKey, AccountKvEntry>;

    try {
      remote = await provider.pull();
    } catch (e) {
      // The upload fails here, before any request to write: the user is told as for a failed upload, unless the session ended
      if (generation === this.attachGeneration_ && this.accountProvider_ === provider) {
        provider.notifyUploadFailed?.(e);
      }
      throw e;
    }

    this.assertCurrent_(provider, generation);
    const { toPush } = await this.withProfileLock_(() => {
      this.assertCurrent_(provider, generation);

      return this.commitPull_(accountId, remote);
    });
    const joined = new Map<StorageKey, AccountKvEntry>();

    for (const [key, entry] of [...(extra ?? []), ...toPush]) {
      const stored = this.store_.readEntry(key, accountId);

      // The merge may have replaced an owed upload: the stored entry counts (a dirty one goes up with the batch)
      if (stored?.v === entry.v && stored.t === entry.t) {
        joined.set(key, entry);
      }
    }

    return joined;
  }

  private scheduleAccountRetry_(): void {
    if (this.accountFlushTimeout_ || !this.accountProvider_ || !this.accountReady_) {
      return;
    }

    const delay = Math.min(PersistenceManager.ACCOUNT_RETRY_BASE_MS_ * 2 ** this.accountRetryCount_, PersistenceManager.ACCOUNT_RETRY_MAX_MS_);

    this.accountRetryCount_++;
    this.accountFlushTimeout_ = setTimeout(() => {
      this.flushAccountWrites_().catch(() => undefined);
    }, delay);
  }

  /** Become the uploader of `accountId` once its sync lock is free (at once without Web Locks). */
  private requestLeadership_(accountId: string): void {
    if (this.leaderFor_ === accountId) {
      return;
    }
    this.releaseLeadership_();
    if (!this.locks_) {
      this.leaderFor_ = accountId;

      return;
    }
    const token = {};

    this.leaderToken_ = token;
    this.locks_
      .request(
        `${SYNC_LOCK_PREFIX_}${accountId}`,
        () =>
          new Promise<void>((release) => {
            if (this.leaderToken_ !== token) {
              release();

              return;
            }
            this.leaderFor_ = accountId;
            this.releaseLeader_ = release;
            // Edits other tabs left unsent (a leader that closed) go up now
            this.flushAccountWrites_().catch(() => undefined);
          })
      )
      .catch(() => undefined);
  }

  private releaseLeadership_(): void {
    this.leaderToken_ = null;
    this.leaderFor_ = null;
    const release = this.releaseLeader_;

    this.releaseLeader_ = null;
    release?.();
  }

  private scheduleCompaction_(accountId: string): void {
    setTimeout(() => {
      this.withProfileLock_(() => this.store_.compact(accountId)).catch(() => undefined);
    }, PersistenceManager.COMPACT_DELAY_MS_);
  }

  /** Run `fn` holding the profile lock (serialises profile moves across tabs); directly without Web Locks. */
  private withProfileLock_<T>(fn: () => T): Promise<T> {
    if (!this.locks_) {
      return Promise.resolve().then(fn);
    }
    let result: T;

    return this.locks_
      .request(PROFILE_LOCK_, () => {
        result = fn();

        return Promise.resolve();
      })
      .then(() => result);
  }

  private static defaultStorage_(): StorageLike | null {
    try {
      return typeof localStorage === 'undefined' ? null : localStorage;
    } catch {
      return null;
    }
  }

  private static defaultEvents_(): StorageEventSource | undefined {
    const w = (globalThis as { window?: Partial<StorageEventSource> }).window;

    return w && typeof w.addEventListener === 'function' ? (w as StorageEventSource) : undefined;
  }

  private static verifyKey_(key: string) {
    if (!Object.values(StorageKey).includes(key as StorageKey)) {
      throw new Error(`Invalid key: ${key}`);
    }
  }
}
