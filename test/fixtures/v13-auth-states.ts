/**
 * The auth storage a v13.17.0 device can hold at its first boot of v14, built from the v13.17.0 source.
 *
 * What v13.17.0 did (Pro `user-account/auth-storage.ts`, `auth.ts` and `supabase-client.ts` at that release):
 * - The auth client used `storageKey: 'sb-auth'`. Its storage adapter wrote every value to memory, localStorage and
 *   sessionStorage. The session JSON therefore sat under `sb-auth` in both storages while signed in.
 * - Sign-out wrote `kt-auth-explicit-logout` (a `Date.now()` string) to localStorage and sessionStorage, then removed
 *   every `sb-*` key and `v2-keepTrack-userLastSynced` from both storages and expired the `kt_auth_session` cookie.
 * - The flag was cleared only when the adapter stored the key `sb-auth-token`, a name the auth client never wrote.
 *   A later sign-in therefore kept the flag: a signed-in device that once signed out holds the flag and a session.
 * - The cookie mirror was written only for `sb-auth-token` too, so v13.17.0 never wrote it. Builds before the
 *   explicit-logout change mirrored the session to `kt_auth_session` (30-day cookie); such a cookie can outlive them.
 * - Every page load with the flag present expired the cookie mirror.
 * - The adapter read memory, then localStorage, then sessionStorage, and wrote a sessionStorage hit back to localStorage
 *   with no flag check. A tab that kept the session in its sessionStorage while another tab signed out could therefore
 *   copy the session from before the sign-out back into localStorage at its next reload: the flag is then newer than
 *   the session's issue time, and the device is signed out.
 */

export const V13_SESSION_KEY = 'sb-auth';
export const V13_LOGOUT_FLAG_KEY = 'kt-auth-explicit-logout';
export const V13_COOKIE_NAME = 'kt_auth_session';
export const V13_LAST_SYNCED_KEY = 'v2-keepTrack-userLastSynced';

export type V13AuthState =
  /** Signed in, never signed out on this device. */
  | 'signedInNeverSignedOut'
  /** Signed in after an earlier sign-out: the stale flag plus a valid session. */
  | 'signedInAfterSignOut'
  /** Signed in a minute after a sign-out: the session was issued just after the flag's stamp. */
  | 'signedInRightAfterSignOut'
  /** Signed out, then another tab copied its session from before the sign-out back: the flag is newer than the session. */
  | 'signedOutWithRestoredSession'
  /** Signed out: the flag, no session. */
  | 'signedOut'
  /** Signed out, with a session copy in the cookie mirror left by an older build. */
  | 'signedOutWithCookieCopy'
  /** Signed in, but the stored access token expired long ago (the refresh token may or may not still work). */
  | 'sessionExpired'
  /** The browser purged local storage; only the cookie mirror of an older build still holds the session. */
  | 'cookieOnly';

export interface V13AuthSeed {
  /** localStorage entries. */
  local: Record<string, string>;
  /** sessionStorage entries of the tab that reloads into v14 (a new tab has none). */
  session: Record<string, string>;
  /** `document.cookie` as the page reads it. */
  cookie: string;
  /** The account the device is signed in as, or null when it is the guest's. */
  signedInAs: string | null;
}

export const V13_AUTH_STATES: readonly V13AuthState[] = ['signedInNeverSignedOut', 'signedInAfterSignOut', 'signedInRightAfterSignOut', 'signedOutWithRestoredSession', 'signedOut', 'signedOutWithCookieCopy', 'sessionExpired', 'cookieOnly'];

/** A session JSON as the v2 auth client stores it. Token values are placeholders. */
export const v13SessionJson = (accountId: string, issuedAtMs: number): string => {
  const expiresIn = 3600;

  return JSON.stringify({
    access_token: 'fixture-access-token',
    token_type: 'bearer',
    expires_in: expiresIn,
    expires_at: Math.floor(issuedAtMs / 1000) + expiresIn,
    refresh_token: 'fixture-refresh-token',
    user: { id: accountId, aud: 'authenticated', role: 'authenticated', email: `${accountId}@example.test` },
  });
};

const cookieOf_ = (value: string): string => `other=1; ${V13_COOKIE_NAME}=${encodeURIComponent(value)}`;

/** The storage a device in `state` holds, for `accountId`, at `nowMs`. */
export const v13AuthSeed = (state: V13AuthState, accountId: string, nowMs: number): V13AuthSeed => {
  const day = 86_400_000;
  const signOutStamp = String(nowMs - 10 * day);
  const freshSession = v13SessionJson(accountId, nowMs - 1000);
  const lastSynced = String(nowMs - 2000);

  switch (state) {
    case 'signedInNeverSignedOut':
      return {
        local: { [V13_SESSION_KEY]: freshSession, [V13_LAST_SYNCED_KEY]: lastSynced },
        session: { [V13_SESSION_KEY]: freshSession },
        cookie: 'other=1',
        signedInAs: accountId,
      };
    case 'signedInAfterSignOut':
      return {
        local: { [V13_SESSION_KEY]: freshSession, [V13_LOGOUT_FLAG_KEY]: signOutStamp, [V13_LAST_SYNCED_KEY]: lastSynced },
        session: { [V13_SESSION_KEY]: freshSession, [V13_LOGOUT_FLAG_KEY]: signOutStamp },
        cookie: 'other=1',
        signedInAs: accountId,
      };
    case 'signedInRightAfterSignOut': {
      const flag = String(nowMs - 120_000);
      const issued = v13SessionJson(accountId, nowMs - 60_000);

      return {
        local: { [V13_SESSION_KEY]: issued, [V13_LOGOUT_FLAG_KEY]: flag, [V13_LAST_SYNCED_KEY]: lastSynced },
        session: { [V13_SESSION_KEY]: issued, [V13_LOGOUT_FLAG_KEY]: flag },
        cookie: 'other=1',
        signedInAs: accountId,
      };
    }
    case 'signedOutWithRestoredSession': {
      // The session was issued two minutes before the sign-out and is still within its access-token life.
      const beforeSignOut = v13SessionJson(accountId, nowMs - 180_000);
      const flag = String(nowMs - 60_000);

      return {
        local: { [V13_SESSION_KEY]: beforeSignOut, [V13_LOGOUT_FLAG_KEY]: flag },
        session: { [V13_SESSION_KEY]: beforeSignOut },
        cookie: 'other=1',
        signedInAs: null,
      };
    }
    case 'signedOut':
      return { local: { [V13_LOGOUT_FLAG_KEY]: signOutStamp }, session: { [V13_LOGOUT_FLAG_KEY]: signOutStamp }, cookie: 'other=1', signedInAs: null };
    case 'signedOutWithCookieCopy':
      return {
        local: { [V13_LOGOUT_FLAG_KEY]: signOutStamp },
        session: { [V13_LOGOUT_FLAG_KEY]: signOutStamp },
        cookie: cookieOf_(v13SessionJson(accountId, nowMs - 20 * day)),
        signedInAs: null,
      };
    case 'sessionExpired': {
      const old = v13SessionJson(accountId, nowMs - 60 * day);

      return { local: { [V13_SESSION_KEY]: old, [V13_LAST_SYNCED_KEY]: lastSynced }, session: {}, cookie: 'other=1', signedInAs: accountId };
    }
    case 'cookieOnly':
      return { local: {}, session: {}, cookie: cookieOf_(v13SessionJson(accountId, nowMs - 20 * day)), signedInAs: accountId };
    default:
      throw new Error(`unknown v13 state ${String(state)}`);
  }
};

interface StorageWriter_ {
  setItem: (key: string, value: string) => void;
}

/** Writes the seed into the given storages and returns the cookie jar the page reads. */
export const applyV13AuthSeed = (seed: V13AuthSeed, local: StorageWriter_, session: StorageWriter_ | null = null): { cookie: string } => {
  for (const [key, value] of Object.entries(seed.local)) {
    local.setItem(key, value);
  }
  if (session) {
    for (const [key, value] of Object.entries(seed.session)) {
      session.setItem(key, value);
    }
  }

  return { cookie: seed.cookie };
};
