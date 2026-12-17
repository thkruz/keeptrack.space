/**
 * The account holder as event listeners see them: only that someone is signed in, frozen. No user id, email or session
 * record travels on the event bus; a plugin that needs a display name asks the host through an allow-listed route.
 */
export interface AccountUserInfo {
  readonly isSignedIn: true;
}

const SIGNED_IN: AccountUserInfo = Object.freeze({ isSignedIn: true as const });

/** Reduce a sign-in session user to what `userLogin` and `userAccountChange` listeners may see. */
export const toAccountUserInfo = (user: unknown): AccountUserInfo | null => (user ? SIGNED_IN : null);
