import type { StorageLike } from './profile-store';

/*
 * The account whose session the browser stores, read before any account code loads. The one-time move of the v13
 * flat storage needs it at the first boot of this build: a signed-in device moves its flat values into that account's
 * profile. The explicit-logout flag matches the one of the account plugin.
 */
/**
 * The `storageKey` the account plugin configures its auth client with. The auth client stores the session JSON under
 * exactly this key (no suffix), so every reader of the stored session uses this constant and no copy of the name.
 */
export const AUTH_SESSION_STORAGE_KEY = 'sb-auth';
const SESSION_TOKEN_KEY_ = AUTH_SESSION_STORAGE_KEY;
const EXPLICIT_LOGOUT_KEY_ = 'kt-auth-explicit-logout';
/** The cookie mirror of the session (URI-encoded session JSON), which survives browsers that purge local storage. */
const SESSION_COOKIE_NAME_ = 'kt_auth_session';

const userIdOf_ = (raw: string | null): string | null => {
  if (raw === null) {
    return null;
  }
  try {
    const parsed = JSON.parse(raw) as { user?: { id?: unknown }; currentSession?: { user?: { id?: unknown } } } | null;
    const id = parsed?.user?.id ?? parsed?.currentSession?.user?.id;

    return typeof id === 'string' && id !== '' ? id : null;
  } catch {
    return null;
  }
};

const safeGet_ = (storage: StorageLike | null | undefined, key: string): string | null => {
  try {
    return storage?.getItem(key) ?? null;
  } catch {
    return null;
  }
};

const cookieValue_ = (jar: { cookie: string } | null | undefined): string | null => {
  try {
    const match = new RegExp(`(^|;\\s*)${SESSION_COOKIE_NAME_}=([^;]+)`, 'u').exec(jar?.cookie ?? '');

    return match ? decodeURIComponent(match[2]) : null;
  } catch {
    return null;
  }
};

/**
 * The user id of the stored session, or null when none is stored or the user logged out explicitly. The cookie mirror
 * is the last source: a device whose local storage was purged still holds its session there.
 */
export const readStoredSessionUserId = (storage: StorageLike | null, session: StorageLike | null = null, cookieJar: { cookie: string } | null = null): string | null => {
  if (safeGet_(storage, EXPLICIT_LOGOUT_KEY_) !== null || safeGet_(session, EXPLICIT_LOGOUT_KEY_) !== null) {
    return null;
  }

  return userIdOf_(safeGet_(storage, SESSION_TOKEN_KEY_)) ?? userIdOf_(safeGet_(session, SESSION_TOKEN_KEY_)) ?? userIdOf_(cookieValue_(cookieJar));
};
