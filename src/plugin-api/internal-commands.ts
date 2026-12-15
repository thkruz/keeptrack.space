/**
 * First-party-only setting commands (account, security, debug). Exported from `@keeptrack/plugin-api/internal`, not
 * from the public entry: these settings are not part of the community plugin contract.
 */

import { settingsManager } from '@app/settings/settings';

/** Turn the login-gate bypass on or off for this session (the user-account cheat code). */
export function setLoginGateBypass(isBypassed: boolean): void {
  if (typeof isBypassed !== 'boolean') {
    throw new TypeError('setLoginGateBypass: expected a boolean');
  }
  settingsManager.isDisableLoginGate = isBypassed;
}

/** Use a personal API key for data requests from now on (after sign-in). Empty string clears it. */
export function setAccountApiKey(apiKey: string): void {
  if (typeof apiKey !== 'string') {
    throw new TypeError('setAccountApiKey: expected a string');
  }
  settingsManager.apiKey = apiKey;
}

/** Draw the mobile picking debug overlay. */
export function setDebugMobilePicking(isOn: boolean): void {
  if (typeof isOn !== 'boolean') {
    throw new TypeError('setDebugMobilePicking: expected a boolean');
  }
  settingsManager.debugMobilePicking = isOn;
}
