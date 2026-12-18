import type { StorageLike } from './profile-store';

/*
 * The account whose session the browser stores, read before any account code loads. The one-time move of the v13
 * flat storage needs it at the first boot of this build: a signed-in device moves its flat values into that account's
 * profile. The names match the Supabase storage key and the explicit-logout flag of the account plugin.
 */
const SESSION_TOKEN_KEY_ = 'sb-auth-token';
const EXPLICIT_LOGOUT_KEY_ = 'kt-auth-explicit-logout';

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

/** The user id of the stored session, or null when none is stored or the user logged out explicitly. */
export const readStoredSessionUserId = (storage: StorageLike | null, session: StorageLike | null = null): string | null => {
  if (safeGet_(storage, EXPLICIT_LOGOUT_KEY_) !== null || safeGet_(session, EXPLICIT_LOGOUT_KEY_) !== null) {
    return null;
  }

  return userIdOf_(safeGet_(storage, SESSION_TOKEN_KEY_)) ?? userIdOf_(safeGet_(session, SESSION_TOKEN_KEY_));
};
