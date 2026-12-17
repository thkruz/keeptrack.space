/**
 * The account holder as event listeners see them: an id and an optional email, frozen. The sign-in session's own
 * user record (tokens, provider metadata) never travels on the event bus.
 */
export interface AccountUserInfo {
  readonly id: string;
  readonly email?: string;
}

/** Reduce a sign-in session user to what `userLogin` and `userAccountChange` listeners may see. */
export const toAccountUserInfo = (user: { id: string; email?: string | null } | null): AccountUserInfo | null => {
  if (!user) {
    return null;
  }

  return Object.freeze(typeof user.email === 'string' ? { id: user.id, email: user.email } : { id: user.id });
};
