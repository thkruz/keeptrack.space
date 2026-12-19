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

/**
 * When the stored session was issued, in ms since the epoch: `expires_at - expires_in` of the session JSON, both of which
 * the auth client writes at every sign-in and refresh. Null when the JSON does not tell. No token is read.
 */
const sessionIssuedAtMs_ = (raw: string | null): number | null => {
  if (raw === null) {
    return null;
  }
  try {
    const parsed = JSON.parse(raw) as { expires_at?: unknown; expires_in?: unknown; currentSession?: { expires_at?: unknown; expires_in?: unknown } } | null;
    const source = typeof parsed?.expires_at === 'number' ? parsed : parsed?.currentSession;
    const expiresAt = source?.expires_at;
    const expiresIn = source?.expires_in;

    return typeof expiresAt === 'number' && typeof expiresIn === 'number' && Number.isFinite(expiresAt - expiresIn) ? (expiresAt - expiresIn) * 1000 : null;
  } catch {
    return null;
  }
};

/**
 * True when an explicit-logout flag stamp is newer than the stored session, so the sign-out came after that session was
 * issued and the session is a stale copy (v13.17.0 could write a tab's pre-sign-out copy back into localStorage). A flag
 * older than the session is stale instead: v13.17.0 never cleared it at a later sign-in. The flag is a `Date.now()`
 * string; when either time cannot be read, the sign-out wins, so a guest's data never counts as an account's.
 */
const isSignOutNewerThanSession_ = (flags: readonly (string | null)[], sessionRaw: string | null): boolean => {
  const present = flags.filter((flag): flag is string => flag !== null);

  if (present.length === 0) {
    return false;
  }
  const issuedAt = sessionIssuedAtMs_(sessionRaw);
  const stamps = present.map(Number);

  if (issuedAt === null || stamps.some((stamp) => !Number.isFinite(stamp))) {
    return true;
  }

  return Math.max(...stamps) > issuedAt;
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
 * The user id of the stored session, or null when none is stored.
 *
 * The session in localStorage is the one every tab shares and the one the auth client restores: when present the device
 * is signed in unless the explicit-logout flag is newer than the session's issue time (see
 * {@link isSignOutNewerThanSession_}). v13.17.0 never cleared that flag at a later sign-in, so a signed-in v13 device can
 * hold both. The flag only stops a secondary copy from counting: the copy sessionStorage keeps for one tab,
 * and the cookie mirror, which a device whose local storage was purged still holds. Where localStorage cannot be used at
 * all, sessionStorage is the primary copy.
 */
export const readStoredSessionUserId = (storage: StorageLike | null, session: StorageLike | null = null, cookieJar: { cookie: string } | null = null): string | null => {
  const localRaw = safeGet_(storage, SESSION_TOKEN_KEY_);
  const local = userIdOf_(localRaw);

  if (local !== null) {
    /*
     * Only the shared flag counts against the shared session. This tab's flag copy in sessionStorage is never cleared by a
     * sign-in in another tab, so it may predate a later session; every v14 session write removes the shared flag, and
     * v13.17.0 never removed it, so a shared flag beside a newer-issued copy still marks the sign-out.
     */
    return isSignOutNewerThanSession_([safeGet_(storage, EXPLICIT_LOGOUT_KEY_)], localRaw) ? null : local;
  }
  const tabCopy = userIdOf_(safeGet_(session, SESSION_TOKEN_KEY_));

  if (storage === null && tabCopy !== null) {
    return tabCopy;
  }
  if (safeGet_(storage, EXPLICIT_LOGOUT_KEY_) !== null || safeGet_(session, EXPLICIT_LOGOUT_KEY_) !== null) {
    return null;
  }

  return tabCopy ?? userIdOf_(cookieValue_(cookieJar));
};
