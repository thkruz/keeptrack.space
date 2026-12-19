import type { StorageLike } from './profile-store';

/*
 * The last-resort reset offered when the app fails to start. It clears what this device stores and signs the device
 * out locally: every profile (the guest's and each account's local copy), the pointer and the device keys. Nothing on
 * the server is touched, so an account's stored values return at its next sign-in. A stored value that itself breaks
 * start-up would come back with that sign-in; that is a defect in the code reading the value, not something this
 * reset can fix.
 */

/** Every key the app stores starts with this. */
const APP_KEY_PREFIX_ = 'v2-';
/** The auth client's stored session and its cookie mirror (names shared with the account plugin). */
const SESSION_TOKEN_KEY_ = 'sb-auth-token';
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

/**
 * Clear every profile and device key and the stored session. Best effort, never throws. Returns the number of
 * storage keys removed.
 */
export const resetLocalData = (options: { storage?: StorageLike | null; session?: StorageLike | null; cookies?: { cookie: string } | null } = {}): number => {
  const storage = 'storage' in options ? options.storage : globalStorage_('localStorage');
  const session = 'session' in options ? options.session : globalStorage_('sessionStorage');
  const cookies = 'cookies' in options ? options.cookies : globalThis.document;
  const isAppOrSession = (key: string): boolean => key.startsWith(APP_KEY_PREFIX_) || key === SESSION_TOKEN_KEY_;

  expireSessionCookie_(cookies);

  return removeAll_(storage, isAppOrSession) + removeAll_(session, (key) => key === SESSION_TOKEN_KEY_);
};
