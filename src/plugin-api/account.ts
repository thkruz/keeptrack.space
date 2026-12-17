/**
 * Account session commands, first-party only: exported from `@keeptrack/plugin-api/internal`, never from the public entry
 * (a community plugin must not be able to switch off the login gate or replace the account key). The account plugin (Pro user-account, or a community sign-in plugin in
 * an OSS build) owns the signed-in session; these are the two session values it hands to the host. Both are
 * session-only: nothing is persisted, and the next start begins from the configured values.
 *
 * Availability: always available, from plugin construction on (they write the live settings, which exist before any
 * plugin loads). Read the current values from the read-only `settingsManager` view.
 */
import { bumpApiKeyRevision } from '@app/app/data/api-fetch';
import { settingsManager } from '@app/settings/settings';

/** Longest personal API key the host accepts. */
export const ACCOUNT_API_KEY_MAX_LENGTH = 256;

/**
 * Turn the login-gate bypass on or off for this session (the account plugin's unlock code; an embed sets it at boot).
 * The gate only hides menus that need an account; it is not access control: server data still needs the signed-in
 * user's token or API key. Read the state from `settingsManager.isDisableLoginGate`.
 *
 * @throws TypeError when `isBypassed` is not a boolean.
 */
export function setLoginGateBypass(isBypassed: boolean): void {
  if (typeof isBypassed !== 'boolean') {
    throw new TypeError('setLoginGateBypass: expected a boolean');
  }
  settingsManager.isDisableLoginGate = isBypassed;
}

/**
 * Use the signed-in user's personal API key for data requests from now on. An empty string clears it (requests go
 * back to the anonymous quota). Read the current key from `settingsManager.apiKey`.
 *
 * @throws TypeError when `apiKey` is not a string.
 * @throws RangeError when `apiKey` is longer than {@link ACCOUNT_API_KEY_MAX_LENGTH} or contains whitespace or control
 * characters (it is sent in a request header).
 */
export function setAccountApiKey(apiKey: string): void {
  if (typeof apiKey !== 'string') {
    throw new TypeError('setAccountApiKey: expected a string');
  }
  if (apiKey.length > ACCOUNT_API_KEY_MAX_LENGTH) {
    throw new RangeError(`setAccountApiKey: key longer than ${ACCOUNT_API_KEY_MAX_LENGTH} characters`);
  }
  if (/[\s\p{Cc}]/u.test(apiKey)) {
    throw new RangeError('setAccountApiKey: key contains whitespace or control characters');
  }
  settingsManager.apiKey = apiKey;
  bumpApiKeyRevision();
}
