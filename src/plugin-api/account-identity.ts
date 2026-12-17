/**
 * The signed-in user's identity (id, name, organisation), for first-party consumers only: exported from
 * `@keeptrack/plugin-api/internal`, never from the public entry. The account plugin installs a reader; telemetry and
 * the report writer read it. The public `account` capability carries only `isSignedIn` and `openLogin()`.
 */
export interface AccountIdentity {
  readonly userId: string | undefined;
  readonly userName: string | undefined;
  readonly userOrganisation: string | undefined;
}

const ANONYMOUS: AccountIdentity = Object.freeze({ userId: undefined, userName: undefined, userOrganisation: undefined });

let reader_: (() => AccountIdentity) | null = null;

/** Account host only: install (or clear with null) the identity reader. */
export function setAccountIdentityReader(reader: (() => AccountIdentity) | null): void {
  if (reader !== null && typeof reader !== 'function') {
    throw new TypeError('setAccountIdentityReader: expected a function or null');
  }
  reader_ = reader;
}

/** The signed-in user's identity, or an all-undefined record when nobody is signed in or no account plugin is loaded. Throws when the reader throws. */
export function getAccountIdentity(): AccountIdentity {
  const identity = reader_?.();

  return identity ? Object.freeze({ userId: identity.userId, userName: identity.userName, userOrganisation: identity.userOrganisation }) : ANONYMOUS;
}
