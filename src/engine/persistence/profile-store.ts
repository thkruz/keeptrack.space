import { isCollectionKey } from './held-edits';
import { StorageKey } from './storage-key';
import { ACCOUNT_STORAGE_KEYS } from './storage-scope';

/**
 * Profile store: one namespace of stored settings per owner of the data on this device.
 *
 * - The guest profile keeps today's flat keys (the `StorageKey` values) and the flat stamp map (`SYNC_META`).
 * - An account profile keeps one JSON envelope per account key under `v2-keepTrack-acct:<id>:<StorageKey>`,
 *   a separate acknowledgement per key under `...:#ack:<StorageKey>`, and a meta record under `...:#profile`.
 * - One pointer key names the active profile ('' = guest). Device-scoped keys are never wrapped and are shared.
 *
 * The store reads and writes `localStorage` directly (it is the source of truth) and keeps only one piece of
 * state in memory: the profile this tab has applied. A tab writes into that profile even when the pointer has
 * moved on, and follows the pointer only through the storage event. No method throws: storage errors come back
 * as results, unreadable data counts as absent.
 */

/** Names the active profile: '' = guest, otherwise an account id. */
export const ACTIVE_PROFILE_KEY = 'v2-keepTrack-activeProfile';
/** The profile id of the guest. */
export const GUEST_PROFILE = '';

const ACCOUNT_PREFIX_ = 'v2-keepTrack-acct:';
const ACK_MARK_ = '#ack:';
const META_NAME_ = '#profile';
const LEGACY_ACCOUNT_IDS_KEY_ = 'v2-keepTrack-syncAccountIds';
/** Names the account a v13 migration is moving; present only while a migration is unfinished. */
const MIGRATION_MARKER_KEY_ = 'v2-keepTrack-migratingAccount';
/** Held by the tab running the v13 move (`<token>|<expiry ms>`), so two tabs opened at once never move at the same time. */
const MIGRATION_LEASE_KEY_ = 'v2-keepTrack-migrationLease';
const MIGRATION_LEASE_MS_ = 10_000;
/** The accounts whose profile was built on this device at least once; outside every profile, so compaction keeps it. */
const BUILT_PROFILES_KEY_ = 'v2-keepTrack-builtProfiles';
const SEED_OWED_KEY_ = 'v2-keepTrack-seedOwedProfiles';
/** v13 kept the signed-out saved searches under this key, outside the synced key. */
const ANONYMOUS_SEARCHES_KEY_ = `${StorageKey.FIND_SAT_PRO_SAVED_SEARCHES}-anonymous`;

/** Two JSON lists of named searches as one, by name; a search in `preferred` replaces one of the same name. */
const mergeSearchLists_ = (base: string | null, preferred: string): string => {
  const parse = (raw: string | null): { name?: unknown }[] => {
    try {
      const parsed: unknown = raw === null ? [] : JSON.parse(raw);

      return Array.isArray(parsed) ? (parsed as { name?: unknown }[]) : [];
    } catch {
      return [];
    }
  };
  const top = parse(preferred);
  const names = new Set(top.map((item) => item?.name));

  return JSON.stringify([...parse(base).filter((item) => !names.has(item?.name)), ...top]);
};
const PROFILE_ID_PATTERN_ = /^[A-Za-z0-9_-]{1,128}$/u;
const ACCOUNT_KEY_SET_: ReadonlySet<string> = new Set<string>(ACCOUNT_STORAGE_KEYS);

/** One account key in an account profile. `v: null` is a local removal (tombstone). */
export interface ProfileEntry {
  /** Stored value, or null for a tombstone. */
  v: string | null;
  /** Edit time (epoch ms). 0 marks a seed that is never uploaded. */
  t: number;
  /** Collection keys only: the value before the first unsent edit, used to rebase the edit onto a newer remote value. */
  b?: string | null;
}

export interface ProfileMeta {
  v: 1;
  /** True when the profile holds the account's full data (false for a residual profile of unsent edits). */
  complete: boolean;
  createdAt: number;
  lastPullAt: number;
  /** Set by the v13 migration; cleared once stored defaults were pruned. */
  pruneDefaults?: boolean;
}

export interface ProfileSummary {
  id: string;
  complete: boolean;
  entryCount: number;
  dirtyCount: number;
}

export type WriteResult = { ok: true; entry: ProfileEntry | null } | { ok: false; reason: 'quota' | 'error' };

export type StorageKeyClass =
  | { kind: 'pointer' }
  | { kind: 'entry'; profile: string; storageKey: string }
  | { kind: 'ack'; profile: string; storageKey: string }
  | { kind: 'meta'; profile: string }
  | { kind: 'guest'; storageKey: string }
  | { kind: 'guest-stamps' };

/** What other tabs did, as seen through the storage event. `forApplied` says whether it touches this tab's applied profile. */
export type ProfileChange =
  | { kind: 'pointer'; profile: string; previous: string }
  | { kind: 'cleared' }
  | { kind: 'entry'; profile: string; storageKey: string; forApplied: boolean }
  | { kind: 'ack'; profile: string; storageKey: string; forApplied: boolean }
  | { kind: 'meta'; profile: string; forApplied: boolean }
  | { kind: 'guest'; storageKey: string; forApplied: boolean }
  | { kind: 'guest-stamps'; forApplied: boolean };

/** The part of `Storage` the store uses. */
export interface StorageLike {
  readonly length: number;
  key(index: number): string | null;
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export interface StorageEventLike {
  key: string | null;
  storageArea?: unknown;
}

export interface StorageEventSource {
  addEventListener(type: 'storage', listener: (event: StorageEventLike) => void): void;
  removeEventListener(type: 'storage', listener: (event: StorageEventLike) => void): void;
}

export interface ProfileStoreOptions {
  /** Defaults to `localStorage`. */
  storage?: StorageLike;
  /** Where storage events arrive. Defaults to `window`; without one the store sees no other tab. */
  events?: StorageEventSource;
  /** Clock, for tests. */
  now?: () => number;
  /** Called with the storage key of every record that could not be parsed. */
  onCorrupt?: (storageKey: string) => void;
}

export interface ProfileSeedEntry {
  v: string | null;
  t: number;
  /** Acknowledged stamp to store with the entry. */
  ack?: number;
}

export const isValidProfileId = (id: string): boolean => PROFILE_ID_PATTERN_.test(id);

export const profileEntryKey = (profile: string, key: string): string => `${ACCOUNT_PREFIX_}${profile}:${key}`;
export const profileAckKey = (profile: string, key: string): string => `${ACCOUNT_PREFIX_}${profile}:${ACK_MARK_}${key}`;
export const profileMetaKey = (profile: string): string => `${ACCOUNT_PREFIX_}${profile}:${META_NAME_}`;

/** Say what a localStorage key is to the profile store. Device keys and foreign keys give null. */
export const classifyStorageKey = (storageKey: string): StorageKeyClass | null => {
  if (storageKey === ACTIVE_PROFILE_KEY) {
    return { kind: 'pointer' };
  }
  if (storageKey === StorageKey.SYNC_META) {
    return { kind: 'guest-stamps' };
  }
  if (storageKey.startsWith(ACCOUNT_PREFIX_)) {
    const rest = storageKey.slice(ACCOUNT_PREFIX_.length);
    const colon = rest.indexOf(':');

    if (colon < 1) {
      return null;
    }
    const profile = rest.slice(0, colon);
    const tail = rest.slice(colon + 1);

    if (tail === META_NAME_) {
      return { kind: 'meta', profile };
    }
    if (tail.startsWith(ACK_MARK_)) {
      const key = tail.slice(ACK_MARK_.length);

      return ACCOUNT_KEY_SET_.has(key) ? { kind: 'ack', profile, storageKey: key } : null;
    }

    return ACCOUNT_KEY_SET_.has(tail) ? { kind: 'entry', profile, storageKey: tail } : null;
  }

  return ACCOUNT_KEY_SET_.has(storageKey) ? { kind: 'guest', storageKey } : null;
};

const isQuotaError_ = (error: unknown): boolean => {
  const e = error as { name?: string; code?: number } | null;

  return !!e && (e.name === 'QuotaExceededError' || e.name === 'NS_ERROR_DOM_QUOTA_REACHED' || e.code === 22 || e.code === 1014);
};

const defaultStorage_ = (): StorageLike | null => {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
};

const defaultEvents_ = (): StorageEventSource | undefined => {
  const w = (globalThis as { window?: Partial<StorageEventSource> }).window;

  return w && typeof w.addEventListener === 'function' ? (w as StorageEventSource) : undefined;
};

const NULL_STORAGE_: StorageLike = {
  length: 0,
  key: () => null,
  getItem: () => null,
  setItem: () => {
    throw new Error('storage unavailable');
  },
  removeItem: () => undefined,
};

export class ProfileStore {
  private readonly storage_: StorageLike;
  private readonly now_: () => number;
  private readonly onCorrupt_: (storageKey: string) => void;
  private readonly events_: StorageEventSource | undefined;
  private readonly listeners_ = new Set<(change: ProfileChange) => void>();
  private applied_: string = GUEST_PROFILE;
  private migrationFellBack_ = false;
  /** The lease this tab holds while it runs the v13 move ('' = none could be written), or null outside the move. */
  private lease_: string | null = null;
  private readonly onStorageEvent_ = (event: StorageEventLike): void => this.handleStorageEvent_(event);

  constructor(options: ProfileStoreOptions = {}) {
    this.storage_ = options.storage ?? defaultStorage_() ?? NULL_STORAGE_;
    this.now_ = options.now ?? Date.now;
    this.onCorrupt_ = options.onCorrupt ?? (() => undefined);
    this.events_ = options.events ?? (options.storage ? undefined : defaultEvents_());
    this.events_?.addEventListener('storage', this.onStorageEvent_);
    this.repairPointerMeta_();
    this.applied_ = this.resolvePointer_();
  }

  /** Stop listening for storage events and drop all listeners. */
  dispose(): void {
    this.events_?.removeEventListener('storage', this.onStorageEvent_);
    this.listeners_.clear();
  }

  /** Subscribe to what other tabs do. Returns the unsubscribe function. */
  onChange(listener: (change: ProfileChange) => void): () => void {
    this.listeners_.add(listener);

    return () => {
      this.listeners_.delete(listener);
    };
  }

  // --- Pointer and applied profile -------------------------------------------------------------------------

  /** The profile the pointer names now ('' when absent, malformed or naming a profile that is not there). */
  getPointer(): string {
    return this.resolvePointer_();
  }

  /** The profile this tab applied, which is where this tab's writes go. */
  getAppliedProfile(): string {
    return this.applied_;
  }

  /** Point the device at a profile and apply it in this tab. False when the profile does not exist or the pointer cannot be written. */
  switchTo(profile: string): boolean {
    if (profile !== GUEST_PROFILE && (!isValidProfileId(profile) || !this.readMeta(profile))) {
      return false;
    }
    if (!this.set_(ACTIVE_PROFILE_KEY, profile)) {
      return false;
    }
    this.applied_ = profile;

    return true;
  }

  // --- Reading and writing values --------------------------------------------------------------------------

  readEntry(key: string, profile: string = this.applied_): ProfileEntry | null {
    if (!ACCOUNT_KEY_SET_.has(key)) {
      const raw = this.get_(key);

      return raw === null ? null : { v: raw, t: 0 };
    }
    if (profile === GUEST_PROFILE) {
      const raw = this.get_(key);

      return raw === null ? null : { v: raw, t: this.readGuestStamps_()[key] ?? 0 };
    }
    if (!isValidProfileId(profile)) {
      return null;
    }

    return this.parseEntry_(profileEntryKey(profile, key));
  }

  /** The stored value of a key in a profile. Device keys read the shared value whatever the profile. */
  readValue(key: string, profile: string = this.applied_): string | null {
    return this.readEntry(key, profile)?.v ?? null;
  }

  /** Write (or with null remove) a key in this tab's applied profile. Never throws. */
  writeValue(key: string, value: string | null): WriteResult {
    if (!ACCOUNT_KEY_SET_.has(key)) {
      return this.writeRaw_(key, value);
    }
    if (this.applied_ === GUEST_PROFILE) {
      return this.writeGuest_(key, value);
    }

    return this.writeAccount_(this.applied_, key, value);
  }

  /**
   * Store an entry a merge decided (a remote value, a rebased edit, a hook result) in an account profile, then its
   * acknowledgement when given. Compare-and-set: nothing is written (false) when the stored entry is no longer
   * `expected`, so an edit another tab made since the merge read the entry is kept.
   */
  putEntry(key: string, entry: ProfileEntry, profile: string, expected: ProfileEntry | null, ack?: number): boolean {
    if (profile === GUEST_PROFILE || !isValidProfileId(profile) || !ACCOUNT_KEY_SET_.has(key)) {
      return false;
    }
    const current = this.readEntry(key, profile);

    if ((current?.t ?? -1) !== (expected?.t ?? -1) || (current?.v ?? null) !== (expected?.v ?? null)) {
      return false;
    }
    const record = entry.b === undefined ? { v: entry.v, t: entry.t } : { v: entry.v, t: entry.t, b: entry.b };

    if (!this.set_(profileEntryKey(profile, key), JSON.stringify(record))) {
      return false;
    }
    if (typeof ack === 'number') {
      this.writeAck(key, ack, profile);
    }

    return true;
  }

  // --- Acknowledgements and the dirty rule -----------------------------------------------------------------

  /** The entry stamp the server is known to hold for a key. 0 when none. The guest has none. */
  readAck(key: string, profile: string = this.applied_): number {
    if (profile === GUEST_PROFILE || !isValidProfileId(profile)) {
      return 0;
    }
    const raw = this.get_(profileAckKey(profile, key));
    const value = raw === null ? 0 : Number(raw);

    if (raw !== null && (!Number.isFinite(value) || value < 0)) {
      this.onCorrupt_(profileAckKey(profile, key));

      return 0;
    }

    return value;
  }

  /**
   * Record that the server holds the key at stamp `t`. Never lowers an acknowledgement. Clears the rebase base
   * once the entry is acknowledged. False for the guest or when storage refuses.
   */
  writeAck(key: string, t: number, profile: string = this.applied_): boolean {
    if (profile === GUEST_PROFILE || !isValidProfileId(profile) || !Number.isFinite(t)) {
      return false;
    }
    const next = Math.max(this.readAck(key, profile), t);

    if (next !== this.readAck(key, profile) || this.get_(profileAckKey(profile, key)) === null) {
      if (!this.set_(profileAckKey(profile, key), String(next))) {
        return false;
      }
    }
    const entry = this.readEntry(key, profile);

    if (entry && entry.b !== undefined && next >= entry.t) {
      this.set_(profileEntryKey(profile, key), JSON.stringify({ v: entry.v, t: entry.t }));
    }

    return true;
  }

  /** An entry is dirty when its stamp is above its acknowledgement. Seeds (t = 0) and the guest are never dirty. */
  isDirty(key: string, profile: string = this.applied_): boolean {
    if (profile === GUEST_PROFILE) {
      return false;
    }
    const entry = this.readEntry(key, profile);

    return !!entry && entry.t > this.readAck(key, profile);
  }

  listDirtyKeys(profile: string = this.applied_): string[] {
    if (profile === GUEST_PROFILE || !isValidProfileId(profile)) {
      return [];
    }

    return this.entryKeys_(profile).filter((key) => this.isDirty(key, profile));
  }

  // --- Profiles --------------------------------------------------------------------------------------------

  readMeta(profile: string): ProfileMeta | null {
    if (!isValidProfileId(profile)) {
      return null;
    }
    const raw = this.get_(profileMetaKey(profile));

    if (raw === null) {
      return null;
    }
    try {
      const parsed = JSON.parse(raw) as Partial<ProfileMeta> | null;

      if (parsed && typeof parsed === 'object' && parsed.v === 1 && typeof parsed.complete === 'boolean') {
        return {
          v: 1,
          complete: parsed.complete,
          createdAt: Number(parsed.createdAt) || 0,
          lastPullAt: Number(parsed.lastPullAt) || 0,
          ...(parsed.pruneDefaults ? { pruneDefaults: true } : {}),
        };
      }
    } catch {
      // Falls through to the corrupt report.
    }
    this.onCorrupt_(profileMetaKey(profile));

    return null;
  }

  /**
   * Create an account profile in one step: entries and acknowledgements first, the meta record last, so an interrupted
   * call leaves no profile. Starts empty when no entries are given. Never points at the profile.
   */
  createProfile(profile: string, entries: Record<string, ProfileSeedEntry> = {}, options: { pruneDefaults?: boolean; lastPullAt?: number } = {}): boolean {
    if (!isValidProfileId(profile)) {
      return false;
    }
    const written: string[] = [];
    const previous = new Map<string, string>();
    const put = (key: string, value: string): boolean => {
      const before = this.get_(key);

      if (!this.set_(key, value)) {
        return false;
      }
      written.push(key);
      if (before !== null) {
        previous.set(key, before);
      }

      return true;
    };
    let ok = true;

    for (const [key, entry] of Object.entries(entries)) {
      if (!ACCOUNT_KEY_SET_.has(key)) {
        continue;
      }
      ok = put(profileEntryKey(profile, key), JSON.stringify({ v: entry.v, t: entry.t }));
      if (ok && entry.ack !== undefined) {
        ok = put(profileAckKey(profile, key), String(entry.ack));
      }
      if (!ok) {
        break;
      }
    }
    if (ok) {
      ok = put(profileMetaKey(profile), this.metaJson_(true, options.lastPullAt ?? 0, options.pruneDefaults));
    }
    if (!ok) {
      // Undo, freeing first: a residual entry of unsent edits that this call overwrote gets its old value back
      for (const key of written) {
        this.remove_(key);
      }
      for (const [key, before] of previous) {
        this.set_(key, before);
      }
    }

    return ok;
  }

  /**
   * True when this account's profile was built on this device before, even if compaction or a removal left nothing of
   * it: a profile with keys still stored counts too (it was built before this record existed).
   */
  wasBuilt(profile: string): boolean {
    if (this.isSeedOwed(profile)) {
      return false;
    }

    return this.readBuilt_().includes(profile) || this.profileKeys_(profile).length > 0;
  }

  /**
   * Records that this account's profile was built on this device, with the guest's choices offered to it, and drops any
   * owed seed. Storage full: not recorded, so a profile without keys counts as new.
   */
  markBuilt(profile: string): void {
    const built = this.readBuilt_();

    if (isValidProfileId(profile) && !built.includes(profile) && !this.set_(BUILT_PROFILES_KEY_, JSON.stringify([...built, profile]))) {
      // Not recorded: the seed stays owed, or the next build could not tell this one happened
      return;
    }
    const owed = this.readBuilt_(SEED_OWED_KEY_);

    if (owed.includes(profile)) {
      this.set_(SEED_OWED_KEY_, JSON.stringify(owed.filter((id) => id !== profile)));
    }
  }

  /**
   * Records that this account's profile is being built without the guest's choices (storage full, or a v13 move still owns
   * the flat values): its next build offers them again. Written before the build, so a build that fills storage still
   * leaves it.
   */
  markSeedOwed(profile: string): void {
    const owed = this.readBuilt_(SEED_OWED_KEY_);

    if (isValidProfileId(profile) && !owed.includes(profile)) {
      this.set_(SEED_OWED_KEY_, JSON.stringify([...owed, profile]));
    }
  }

  /** True while this account's profile was built without the guest's choices and no build has offered them since. */
  isSeedOwed(profile: string): boolean {
    return this.readBuilt_(SEED_OWED_KEY_).includes(profile);
  }

  private readBuilt_(key = BUILT_PROFILES_KEY_): string[] {
    try {
      const parsed = JSON.parse(this.get_(key) ?? '[]') as unknown;

      return Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === 'string') : [];
    } catch {
      return [];
    }
  }

  /** Every account profile on the device with its counts. The guest is not listed. */
  listProfiles(): ProfileSummary[] {
    const ids = new Set<string>();

    for (const storageKey of this.allKeys_()) {
      const cls = storageKey.startsWith(ACCOUNT_PREFIX_) ? classifyStorageKey(storageKey) : null;

      if (cls && cls.kind !== 'pointer' && cls.kind !== 'guest' && cls.kind !== 'guest-stamps') {
        ids.add(cls.profile);
      }
    }

    return [...ids].map((id) => {
      const keys = this.entryKeys_(id);

      return {
        id,
        complete: this.readMeta(id)?.complete ?? false,
        entryCount: keys.length,
        dirtyCount: keys.filter((key) => this.isDirty(key, id)).length,
      };
    });
  }

  /** Delete a profile and every key it owns. Refuses the guest and the profile the pointer names. */
  removeProfile(profile: string): boolean {
    if (profile === GUEST_PROFILE || !isValidProfileId(profile) || profile === this.resolvePointer_()) {
      return false;
    }
    for (const storageKey of this.profileKeys_(profile)) {
      this.remove_(storageKey);
    }

    return true;
  }

  /**
   * Reduce a profile to the edits the server does not have: delete every entry at or below its acknowledgement, with
   * the acknowledgement. Deletes the meta record when nothing is left, else marks the profile incomplete. Leaves the
   * profile the pointer names alone. Each entry and acknowledgement is read again just before it is deleted.
   */
  compact(profile: string): { removed: number; skipped: boolean } {
    if (profile === GUEST_PROFILE || !isValidProfileId(profile) || profile === this.resolvePointer_()) {
      return { removed: 0, skipped: true };
    }
    let removed = 0;

    for (const storageKey of this.profileKeys_(profile)) {
      const cls = classifyStorageKey(storageKey);

      if (cls?.kind === 'entry') {
        const entry = this.readEntry(cls.storageKey, profile);

        if (!entry || entry.t <= this.readAck(cls.storageKey, profile)) {
          this.remove_(storageKey);
          this.remove_(profileAckKey(profile, cls.storageKey));
          removed++;
        }
      }
    }
    for (const storageKey of this.profileKeys_(profile)) {
      const cls = classifyStorageKey(storageKey);

      if (cls?.kind === 'ack' && !this.readEntry(cls.storageKey, profile)) {
        this.remove_(storageKey);
      }
    }
    if (this.entryKeys_(profile).length === 0) {
      this.remove_(profileMetaKey(profile));
    } else {
      const meta = this.readMeta(profile);

      this.set_(profileMetaKey(profile), this.metaJson_(false, meta?.lastPullAt ?? 0, meta?.pruneDefaults));
    }

    return { removed, skipped: false };
  }

  /**
   * Delete entries whose value equals the given default and clear the prune flag. The hook for the pass that drops values
   * a v13 build stored only because they were the defaults. Returns the number of entries deleted.
   */
  pruneDefaultEntries(profile: string, defaults: Record<string, string | null>): number {
    if (profile === GUEST_PROFILE || !isValidProfileId(profile)) {
      return 0;
    }
    let pruned = 0;

    for (const key of this.entryKeys_(profile)) {
      const entry = this.readEntry(key, profile);

      if (entry && key in defaults && entry.v === defaults[key]) {
        this.remove_(profileEntryKey(profile, key));
        this.remove_(profileAckKey(profile, key));
        pruned++;
      }
    }
    const meta = this.readMeta(profile);

    if (meta?.pruneDefaults) {
      this.set_(profileMetaKey(profile), this.metaJson_(meta.complete, meta.lastPullAt, false, meta.createdAt));
    }

    return pruned;
  }

  // --- Migration from the v13 flat layout ------------------------------------------------------------------

  /**
   * Runs at every boot while the v13 flat layout is not fully moved. Signed out with nothing in progress: the flat keys
   * stay as the guest profile. Signed in: the flat account keys move one by one into the account's profile with their
   * stamps, and the guest starts empty. Either way the anonymous saved searches become the guest's list.
   *
   * A marker names the account whose data is moving. It is written first and removed last, and while it is there the
   * flat account keys belong to that account: a run cut off by a crash or by full storage resumes into the same account
   * at a later boot, whoever is signed in then, and no other account may adopt them. Each key is written to the profile
   * before its flat copy goes; when that does not fit, the flat copy goes first and comes back if the write still fails,
   * so the move needs no more space than the largest value's envelope. The account's meta record says complete only when
   * the move finished in that account's own session; otherwise the moved data waits as its leftover profile for its next
   * sign-in. Returns true when this call finished the migration.
   */
  migrateFromV13(options: { sessionUserId: string | null }): boolean {
    if (this.get_(ACTIVE_PROFILE_KEY) !== null && this.get_(MIGRATION_MARKER_KEY_) === null && this.get_(ANONYMOUS_SEARCHES_KEY_) === null) {
      return false;
    }
    /*
     * The move runs inside the synchronous boot step that builds this store, so the asynchronous Web Locks API cannot
     * guard it; a lease in storage does. A tab that finds another tab's live lease skips the move this time: it runs on
     * the unmigrated data, which no account adopts (see isMigrationUnfinished), and follows the pointer once it is written.
     */
    const userId = options.sessionUserId && isValidProfileId(options.sessionUserId) ? options.sessionUserId : null;

    if (userId !== null && this.get_(ACTIVE_PROFILE_KEY) === null && this.pendingMigrationOwner() === null) {
      /*
       * The marker goes first, before the lease: from the first write on, a boot cut off at any point resumes into this
       * account, whoever is signed in then. Every tab of the device sees the same session, so a second tab writes the same.
       */
      if (!this.set_(MIGRATION_MARKER_KEY_, userId)) {
        this.setFreeingScratch_(MIGRATION_MARKER_KEY_, userId);
      }
    }
    const lease = this.takeMigrationLease_();

    if (lease === null) {
      return false;
    }
    this.lease_ = lease;
    try {
      return this.migrateUnderLease_(options);
    } finally {
      this.lease_ = null;
      if (this.get_(MIGRATION_LEASE_KEY_) === lease) {
        this.remove_(MIGRATION_LEASE_KEY_);
      }
    }
  }

  private takeMigrationLease_(): string | null {
    const held = this.get_(MIGRATION_LEASE_KEY_);
    const expiry = Number(held?.split('|')[1]);

    if (held !== null && Number.isFinite(expiry) && expiry > this.now_() && expiry <= this.now_() + MIGRATION_LEASE_MS_) {
      return null;
    }
    const lease = `${Math.random().toString(36).slice(2)}|${this.now_() + MIGRATION_LEASE_MS_}`;

    // Storage too full for the lease: the move would not fit either, but it is still safe to try alone
    if (!this.set_(MIGRATION_LEASE_KEY_, lease)) {
      return held === null ? '' : null;
    }

    return this.get_(MIGRATION_LEASE_KEY_) === lease ? lease : null;
  }

  private migrateUnderLease_(options: { sessionUserId: string | null }): boolean {
    const pointer = this.get_(ACTIVE_PROFILE_KEY);
    const marker = this.pendingMigrationOwner();

    if (pointer !== null && marker === null) {
      // Left by a run cut off after its pointer was written, or written since by a v13 tab still open: merged into the
      // guest's list by name before it goes, so a search saved there is never lost
      const anon = this.get_(ANONYMOUS_SEARCHES_KEY_);
      const searches = StorageKey.FIND_SAT_PRO_SAVED_SEARCHES;

      if (anon !== null && (this.get_(searches) === anon || this.set_(searches, mergeSearchLists_(this.get_(searches), anon)))) {
        this.remove_(ANONYMOUS_SEARCHES_KEY_);
      }

      return false;
    }
    const userId = options.sessionUserId && isValidProfileId(options.sessionUserId) ? options.sessionUserId : null;
    const owner = marker ?? userId;

    this.migrationFellBack_ = false;
    if (owner === null) {
      if (!this.adoptAnonymousSearches_() || (!this.set_(ACTIVE_PROFILE_KEY, GUEST_PROFILE) && !this.setFreeingScratch_(ACTIVE_PROFILE_KEY, GUEST_PROFILE))) {
        return false;
      }
    } else {
      const moved = this.moveFlatKeysTo_(owner);

      if (moved !== 'done') {
        // Storage full or a remove failed: the marker stays, so the flat data stays the owner's and the next boot resumes
        this.migrationFellBack_ = moved === 'failed';

        return false;
      }
      // The owner's v13 data is the account's own: guest values set later must not fill keys the account deletes
      this.markBuilt(owner);
      const ownSession = owner === userId && (pointer === null || pointer === owner);

      if (pointer === null && ownSession && !this.finishOwnerMeta_(owner)) {
        this.migrationFellBack_ = true;

        return false;
      }
      if (pointer === null && !this.set_(ACTIVE_PROFILE_KEY, ownSession ? owner : GUEST_PROFILE)) {
        this.migrationFellBack_ = true;

        return false;
      }
    }
    // The marker goes before the anonymous key: a rerun after a crash here must not take the guest's list for the account's
    this.remove_(MIGRATION_MARKER_KEY_);
    this.remove_(ANONYMOUS_SEARCHES_KEY_);
    this.remove_(LEGACY_ACCOUNT_IDS_KEY_);
    this.applied_ = this.resolvePointer_();

    return true;
  }

  /** True when the last migration run could not finish for lack of space; the data stays its owner's and is moved later. */
  didMigrationFallBack(): boolean {
    return this.migrationFellBack_;
  }

  /** True while v13 flat data may still be on the device with no known owner moved out of it (no pointer yet, or a marker). */
  isMigrationUnfinished(): boolean {
    return this.get_(ACTIVE_PROFILE_KEY) === null || this.pendingMigrationOwner() !== null;
  }

  /**
   * True when unmoved v13 data may be on the device: storage exists and holds a flat account key or the anonymous saved
   * searches. A device without storage, or one with nothing left from v13, has nothing to move.
   */
  holdsUnmovedV13Data(): boolean {
    if (this.storage_ === NULL_STORAGE_) {
      return false;
    }

    return this.get_(ANONYMOUS_SEARCHES_KEY_) !== null || ACCOUNT_STORAGE_KEYS.some((key) => this.get_(key) !== null);
  }

  /** The account whose v13 data is still being moved (its flat keys are its own until then), or null. */
  pendingMigrationOwner(): string | null {
    const marker = this.get_(MIGRATION_MARKER_KEY_);

    return marker !== null && isValidProfileId(marker) ? marker : null;
  }

  /**
   * Move the flat account keys of a v13 device into the owner's profile, then make the anonymous searches the guest's
   * list. 'failed' = a write did not fit (nothing is lost, the run resumes later); 'interrupted' = a remove failed.
   */
  private moveFlatKeysTo_(owner: string): 'done' | 'failed' | 'interrupted' {
    const anonKey = ANONYMOUS_SEARCHES_KEY_;
    const searches = StorageKey.FIND_SAT_PRO_SAVED_SEARCHES;

    if (this.get_(MIGRATION_MARKER_KEY_) !== owner && !this.set_(MIGRATION_MARKER_KEY_, owner) && !this.setFreeingScratch_(MIGRATION_MARKER_KEY_, owner)) {
      // Without the marker nothing may move: the flat data would have no recorded owner
      return 'failed';
    }
    if (this.get_(profileMetaKey(owner)) === null && !this.set_(profileMetaKey(owner), this.metaJson_(false, 0, true))) {
      return 'failed';
    }
    const stamps = this.readGuestStamps_();
    const anon = this.get_(anonKey);

    for (const key of ACCOUNT_STORAGE_KEYS) {
      const flat = this.get_(key);

      if (flat === null) {
        if (!this.keepRemovalDuringPause_(owner, key, stamps[key])) {
          return 'failed';
        }
        continue;
      }
      if (key === searches && this.get_(profileEntryKey(owner, key)) !== null && (anon !== null || flat !== this.readEntry(key, owner)?.v)) {
        // Moved already: the flat key now holds the guest's list, copied from the anonymous key by an earlier run or tab
        continue;
      }
      const moved = this.readEntry(key, owner);

      if (moved === null) {
        const stamp = stamps[key];
        const entry = JSON.stringify({ v: flat, t: typeof stamp === 'number' && stamp > 0 ? stamp : 1 });

        if (!this.set_(profileEntryKey(owner, key), entry) && !this.moveFreeingFirst_(key, flat, profileEntryKey(owner, key), entry)) {
          return 'failed';
        }
      } else if (moved.v !== flat) {
        // Moved already, then set again while the move was paused (the app ran on the flat keys): that edit is newer and is kept
        const stamp = stamps[key];
        const entry = JSON.stringify({ v: flat, t: Math.max(typeof stamp === 'number' ? stamp : 0, moved.t + 1) });

        if (!this.set_(profileEntryKey(owner, key), entry) && !this.moveFreeingFirst_(key, flat, profileEntryKey(owner, key), entry)) {
          return 'failed';
        }
      }
      this.remove_(key);
      if (this.get_(key) !== null) {
        return 'interrupted';
      }
    }
    // Every stamp now sits in its entry
    this.remove_(StorageKey.SYNC_META);
    if (anon !== null && this.get_(searches) !== anon && !this.set_(searches, anon) && !this.moveFreeingFirst_(anonKey, anon, searches, anon)) {
      return 'failed';
    }

    return 'done';
  }

  /** True when a v13 move is paused and `key` already moved into the marked account's profile. */
  private isMovedDuringPause_(key: string): boolean {
    const marker = this.pendingMigrationOwner();

    return marker !== null && this.get_(profileEntryKey(marker, key)) !== null;
  }

  /**
   * A moved key the user removed while the move was paused (see writeGuest_): its removal stamp is newer than the moved
   * entry, so the entry becomes a removal too. Returns false when storage refused that write.
   */
  private keepRemovalDuringPause_(owner: string, key: string, stamp: number | undefined): boolean {
    const moved = typeof stamp === 'number' ? this.readEntry(key, owner) : null;

    if (moved === null || moved.v === null || typeof stamp !== 'number' || stamp <= moved.t) {
      return true;
    }

    return this.set_(profileEntryKey(owner, key), JSON.stringify({ v: null, t: stamp }));
  }

  /**
   * The marker is the only proof of who owns the flat data once the boot's session is gone, so it must fit: free this
   * tab's own lease and the v13 account-ids key (removed at the end of the move anyway), then write again.
   */
  private setFreeingScratch_(key: string, value: string): boolean {
    if (this.lease_ !== null && this.lease_ !== '' && this.get_(MIGRATION_LEASE_KEY_) === this.lease_) {
      this.remove_(MIGRATION_LEASE_KEY_);
    }
    this.remove_(LEGACY_ACCOUNT_IDS_KEY_);

    return this.set_(key, value);
  }

  /** Storage full: free the flat copy, then write its entry; the flat copy comes back when the entry still does not fit. */
  private moveFreeingFirst_(flatKey: string, flat: string, entryKey: string, entry: string): boolean {
    this.remove_(flatKey);
    if (this.set_(entryKey, entry)) {
      return true;
    }
    this.set_(flatKey, flat);

    return false;
  }

  /** The owner's own session finished the move: its profile now holds its full data. */
  private finishOwnerMeta_(owner: string): boolean {
    const meta = this.readMeta(owner);

    // The move writes the meta with the prune flag first; a meta without it means a tab already ran the prune, so keep it off
    const pruneDefaults = meta === null ? true : meta.pruneDefaults === true;

    return this.set_(profileMetaKey(owner), this.metaJson_(true, meta?.lastPullAt ?? 0, pruneDefaults, meta?.createdAt));
  }

  /** Make the anonymous saved searches the guest's list (a signed-out v13 device). Returns false when the write failed. */
  private adoptAnonymousSearches_(): boolean {
    const anonKey = ANONYMOUS_SEARCHES_KEY_;
    const anon = this.get_(anonKey);

    if (anon === null) {
      return true;
    }
    if (!this.set_(StorageKey.FIND_SAT_PRO_SAVED_SEARCHES, anon)) {
      return false;
    }
    this.remove_(anonKey);

    return true;
  }

  // --- Internals -------------------------------------------------------------------------------------------

  private metaJson_(complete: boolean, lastPullAt: number, pruneDefaults?: boolean, createdAt: number = this.now_()): string {
    const meta: ProfileMeta = { v: 1, complete, createdAt, lastPullAt, ...(pruneDefaults ? { pruneDefaults: true } : {}) };

    return JSON.stringify(meta);
  }

  /**
   * The pointer names an account whose meta record exists but cannot be read. Falling back to the guest would send
   * writes to the guest while the session says that account, and the next attach would treat the account as new and
   * seed it from the guest. The entries are intact, so the account stays applied with a rebuilt meta that says it is
   * incomplete: the next attach pulls and merges.
   */
  private repairPointerMeta_(): void {
    const raw = this.get_(ACTIVE_PROFILE_KEY);

    if (raw === null || raw === GUEST_PROFILE || !isValidProfileId(raw) || this.readMeta(raw) || this.get_(profileMetaKey(raw)) === null) {
      return;
    }
    // A profile nothing was ever acknowledged in (a v13 move that never synced) keeps its prune-defaults mark: its
    // values are the old stored defaults, which must not win and upload at the attach that rebuilds it
    const summary = this.listProfiles().find((p) => p.id === raw);
    const neverSynced = summary !== undefined && summary.entryCount > 0 && summary.dirtyCount === summary.entryCount;

    this.set_(profileMetaKey(raw), this.metaJson_(false, 0, neverSynced || undefined));
  }

  private resolvePointer_(): string {
    const raw = this.get_(ACTIVE_PROFILE_KEY);

    if (raw === null || raw === GUEST_PROFILE) {
      return GUEST_PROFILE;
    }
    if (!isValidProfileId(raw)) {
      this.onCorrupt_(ACTIVE_PROFILE_KEY);

      return GUEST_PROFILE;
    }

    return this.readMeta(raw) ? raw : GUEST_PROFILE;
  }

  private parseEntry_(storageKey: string): ProfileEntry | null {
    const raw = this.get_(storageKey);

    if (raw === null) {
      return null;
    }
    try {
      const parsed = JSON.parse(raw) as Partial<ProfileEntry> | null;

      if (
        parsed &&
        typeof parsed === 'object' &&
        !Array.isArray(parsed) &&
        (typeof parsed.v === 'string' || parsed.v === null) &&
        typeof parsed.t === 'number' &&
        Number.isFinite(parsed.t) &&
        parsed.t >= 0 &&
        (parsed.b === undefined || parsed.b === null || typeof parsed.b === 'string')
      ) {
        return parsed.b === undefined ? { v: parsed.v, t: parsed.t } : { v: parsed.v, t: parsed.t, b: parsed.b };
      }
    } catch {
      // Falls through to the corrupt report.
    }
    this.onCorrupt_(storageKey);

    return null;
  }

  private readGuestStamps_(): Record<string, number> {
    const raw = this.get_(StorageKey.SYNC_META);

    if (raw === null) {
      return {};
    }
    try {
      const parsed = JSON.parse(raw) as Record<string, number> | null;

      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed;
      }
    } catch {
      // Falls through to the corrupt report.
    }
    this.onCorrupt_(StorageKey.SYNC_META);

    return {};
  }

  private writeRaw_(key: string, value: string | null): WriteResult {
    try {
      if (value === null) {
        this.storage_.removeItem(key);
      } else if (this.get_(key) !== value) {
        this.storage_.setItem(key, value);
      }

      return { ok: true, entry: value === null ? null : { v: value, t: 0 } };
    } catch (error) {
      return { ok: false, reason: isQuotaError_(error) ? 'quota' : 'error' };
    }
  }

  private writeGuest_(key: string, value: string | null): WriteResult {
    if (this.get_(key) === value) {
      return { ok: true, entry: this.readEntry(key, GUEST_PROFILE) };
    }
    const stamps = this.readGuestStamps_();
    const next = Math.max(this.now_(), (stamps[key] ?? 0) + 1);

    try {
      if (value === null) {
        this.storage_.removeItem(key);
        if (this.isMovedDuringPause_(key)) {
          // The move is paused and this key already moved: the stamp records the removal, so resuming does not bring back the moved value
          stamps[key] = next;
        } else {
          delete stamps[key];
        }
      } else {
        this.storage_.setItem(key, value);
        stamps[key] = next;
      }
      this.storage_.setItem(StorageKey.SYNC_META, JSON.stringify(stamps));

      return { ok: true, entry: value === null ? null : { v: value, t: next } };
    } catch (error) {
      return { ok: false, reason: isQuotaError_(error) ? 'quota' : 'error' };
    }
  }

  private writeAccount_(profile: string, key: string, value: string | null): WriteResult {
    const prev = this.readEntry(key, profile);

    if (prev && prev.v === value) {
      return { ok: true, entry: prev };
    }
    if (!prev && value === null) {
      return { ok: true, entry: null };
    }
    const t = Math.max(this.now_(), (prev?.t ?? 0) + 1);
    const entry: ProfileEntry = { v: value, t };

    if (isCollectionKey(key as StorageKey)) {
      const dirty = !!prev && prev.t > this.readAck(key, profile);

      if (dirty) {
        if (prev.b !== undefined) {
          entry.b = prev.b;
        }
      } else {
        entry.b = prev ? prev.v : null;
      }
    }
    try {
      this.storage_.setItem(profileEntryKey(profile, key), JSON.stringify(entry));

      return { ok: true, entry };
    } catch (error) {
      return { ok: false, reason: isQuotaError_(error) ? 'quota' : 'error' };
    }
  }

  private allKeys_(): string[] {
    const keys: string[] = [];

    try {
      for (let i = 0; i < this.storage_.length; i++) {
        const key = this.storage_.key(i);

        if (key !== null) {
          keys.push(key);
        }
      }
    } catch {
      return [];
    }

    return keys;
  }

  private profileKeys_(profile: string): string[] {
    const prefix = `${ACCOUNT_PREFIX_}${profile}:`;

    return this.allKeys_().filter((key) => key.startsWith(prefix));
  }

  /** Storage keys (account keys) of the entries that parse, in a profile. */
  private entryKeys_(profile: string): string[] {
    const keys: string[] = [];

    for (const storageKey of this.profileKeys_(profile)) {
      const cls = classifyStorageKey(storageKey);

      if (cls?.kind === 'entry' && this.readEntry(cls.storageKey, profile)) {
        keys.push(cls.storageKey);
      }
    }

    return keys;
  }

  private get_(key: string): string | null {
    try {
      return this.storage_.getItem(key);
    } catch {
      return null;
    }
  }

  private set_(key: string, value: string): boolean {
    try {
      this.storage_.setItem(key, value);

      return true;
    } catch {
      return false;
    }
  }

  private remove_(key: string): void {
    try {
      this.storage_.removeItem(key);
    } catch {
      // Nothing to do: a key that cannot be removed stays and is retried by the next compaction.
    }
  }

  private handleStorageEvent_(event: StorageEventLike): void {
    if (event.storageArea !== undefined && event.storageArea !== null && event.storageArea !== this.storage_) {
      return;
    }
    if (event.key === null) {
      this.applied_ = this.resolvePointer_();
      this.emit_({ kind: 'cleared' });

      return;
    }
    const cls = classifyStorageKey(event.key);

    if (!cls) {
      return;
    }
    if (cls.kind === 'pointer') {
      const previous = this.applied_;
      const next = this.resolvePointer_();

      if (next !== previous) {
        this.applied_ = next;
        this.emit_({ kind: 'pointer', profile: next, previous });
      }

      return;
    }
    if (cls.kind === 'guest' || cls.kind === 'guest-stamps') {
      this.emit_({ ...cls, forApplied: this.applied_ === GUEST_PROFILE });

      return;
    }
    this.emit_({ ...cls, forApplied: cls.profile === this.applied_ });
  }

  private emit_(change: ProfileChange): void {
    for (const listener of [...this.listeners_]) {
      try {
        listener(change);
      } catch {
        // One failing listener must not stop the others or the storage event path.
      }
    }
  }
}
