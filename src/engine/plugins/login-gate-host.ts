/**
 * Host-only login-gate state. Nothing here is reachable from the public plugin API: the token table, the token provider and the
 * login-modal opener live in this module's closure, keyed by plugin instance, and only the account host (through the
 * `/internal` account-host commands) can write them. A plugin can ask whether its own gate is open and ask the host to show
 * the sign-in modal; it cannot issue, read or forge a token.
 */

/** What the account host installs: the current valid token (or null when signed out) and the sign-in modal opener. */
export interface LoginGateHost {
  tokenProvider: (() => string | null) | null;
  openModal: (() => void) | null;
}

const tokens_ = new WeakMap<object, string | null>();
let host_: LoginGateHost = { tokenProvider: null, openModal: null };

/** Install (or clear with null) the account host callbacks; fields left out keep their value. */
export const installLoginGateHost = (host: Partial<LoginGateHost>): void => {
  host_ = { ...host_, ...host };
};

/** Give a plugin instance the current gate token, or clear it with null. */
export const setLoginGateToken = (plugin: object, token: string | null): void => {
  tokens_.set(plugin, token);
};

/** True when the host holds a gate token, which means someone is signed in. */
export const hasLoginGateToken = (): boolean => (host_.tokenProvider?.() ?? null) !== null;

/** True when this instance holds the host's current token. */
export const holdsCurrentLoginGateToken = (plugin: object): boolean => {
  const expected = host_.tokenProvider?.() ?? null;

  return !!expected && tokens_.get(plugin) === expected;
};

/** True when the host can show a sign-in modal. */
export const isSignInModalAvailable = (): boolean => typeof host_.openModal === 'function';

/** Ask the host to show the sign-in modal; does nothing when none is installed. */
export const requestSignInModal = (): void => {
  host_.openModal?.();
};
