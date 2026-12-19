import { isUserContentKey } from './account-key-appliers';
import { ACTIVE_PROFILE_KEY, GUEST_PROFILE, ProfileStore, type StorageLike } from './profile-store';
import { StorageKey } from './storage-key';
import { isAccountKey } from './storage-scope';
import { AUTH_SESSION_STORAGE_KEY } from './stored-session';

/*
 * The last-resort reset offered when the app fails to start. A stored setting that is valid but harmful (orbits off
 * deferred a worker, a colour scheme wedged the colour worker) can stop start-up, so the reset clears settings and signs
 * the device out locally:
 * - the guest profile loses its settings: every Account key the key table calls a setting, and every key under the
 *   setting prefixes that the reset has always cleared (display, filter and graphics settings, colour scheme);
 * - each account's local copy loses everything the server already has; edits it has not sent stay as that account's
 *   leftover profile, which its next sign-in merges and sends (the server's values return at that sign-in too);
 * - the stored sign-in session goes, and the device points at the guest.
 * What the user made (watchlists, saved searches, custom sensors, scenarios, layouts) and the other device keys stay.
 */

/** The setting prefixes the reset has always cleared, in every layout (a colour scheme override is one of them). */
const SETTING_PREFIXES_ = ['v2-keepTrack-settings-', 'v2-filter-settings-', 'v2-keepTrack-graphicsSettings-', 'v2-keepTrack-colorScheme'];
const STORAGE_KEY_SET_: ReadonlySet<string> = new Set<string>(Object.values(StorageKey));

/** A guest (flat) key the reset clears. */
export const isResetSettingKey = (key: string): boolean =>
  SETTING_PREFIXES_.some((prefix) => key.startsWith(prefix)) || (STORAGE_KEY_SET_.has(key) && isAccountKey(key as StorageKey) && !isUserContentKey(key));

/** The auth client's stored session and its cookie mirror (names shared with the account plugin). */
const SESSION_TOKEN_KEY_ = AUTH_SESSION_STORAGE_KEY;
/** The session key and the auth client's companion keys (`<key>-user`, `<key>-code-verifier`). */
const isSessionKey_ = (key: string): boolean => key === SESSION_TOKEN_KEY_ || key.startsWith(`${SESSION_TOKEN_KEY_}-`);
const SESSION_COOKIE_NAME_ = 'kt_auth_session';

const keysOf_ = (storage: StorageLike): string[] => {
  const keys: string[] = [];

  for (let i = 0; i < storage.length; i++) {
    const key = storage.key(i);

    if (key !== null) {
      keys.push(key);
    }
  }

  return keys;
};

const removeAll_ = (storage: StorageLike | null | undefined, match: (key: string) => boolean): number => {
  if (!storage) {
    return 0;
  }
  let removed = 0;

  try {
    for (const key of keysOf_(storage).filter(match)) {
      storage.removeItem(key);
      removed++;
    }
  } catch {
    // Storage unavailable or locked down: what was removed stays removed
  }

  return removed;
};

const expireSessionCookie_ = (doc: { cookie: string } | null | undefined): void => {
  if (!doc) {
    return;
  }
  try {
    doc.cookie = `${SESSION_COOKIE_NAME_}=;expires=Thu, 01 Jan 1970 00:00:00 GMT;max-age=0;path=/;SameSite=Strict`;
  } catch {
    // No cookie access
  }
};

/** Reading `localStorage` itself throws where storage is blocked. */
const globalStorage_ = (name: 'localStorage' | 'sessionStorage'): StorageLike | null => {
  try {
    return globalThis[name] ?? null;
  } catch {
    return null;
  }
};

/** Point the device at the guest and reduce every account profile to its unsent edits. Best effort. */
const signOutProfiles_ = (storage: StorageLike): void => {
  try {
    const store = new ProfileStore({ storage });

    // No pointer means the v13 layout is not migrated yet: writing one would skip that migration
    if (storage.getItem(ACTIVE_PROFILE_KEY) !== null && !store.switchTo(GUEST_PROFILE)) {
      return;
    }
    for (const profile of store.listProfiles()) {
      store.compact(profile.id);
    }
    store.dispose();
  } catch {
    // Storage unavailable: the setting keys below still go where they can
  }
};

/**
 * True when the reset would also sign the device out or keep account edits: an account profile is applied, or a session
 * is stored. Decides which confirm text the reset shows. Best effort, never throws.
 */
export const hasSignedInState = (options: { storage?: StorageLike | null; session?: StorageLike | null; cookies?: { cookie: string } | null } = {}): boolean => {
  const storage = 'storage' in options ? options.storage : globalStorage_('localStorage');
  const session = 'session' in options ? options.session : globalStorage_('sessionStorage');
  const cookies = 'cookies' in options ? options.cookies : globalThis.document;

  try {
    const pointer = storage?.getItem(ACTIVE_PROFILE_KEY);

    return (
      (typeof pointer === 'string' && pointer !== GUEST_PROFILE) ||
      (storage?.getItem(SESSION_TOKEN_KEY_) ?? null) !== null ||
      (session?.getItem(SESSION_TOKEN_KEY_) ?? null) !== null ||
      (cookies?.cookie ?? '').split(';').some((part) => part.trim().startsWith(`${SESSION_COOKIE_NAME_}=`))
    );
  } catch {
    return true;
  }
};

/**
 * Clear the settings of every local profile and the stored session (see the comment at the top). Best effort, never
 * throws. Returns the number of storage keys removed.
 */
export const resetLocalData = (options: { storage?: StorageLike | null; session?: StorageLike | null; cookies?: { cookie: string } | null } = {}): number => {
  const storage = 'storage' in options ? options.storage : globalStorage_('localStorage');
  const session = 'session' in options ? options.session : globalStorage_('sessionStorage');
  const cookies = 'cookies' in options ? options.cookies : globalThis.document;

  expireSessionCookie_(cookies);
  if (storage) {
    signOutProfiles_(storage);
  }

  return removeAll_(storage, (key) => isSessionKey_(key) || isResetSettingKey(key)) + removeAll_(session, isSessionKey_);
};
