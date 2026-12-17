import { settingsManager as liveSettings } from '@app/settings/settings';
import { settingsManager } from '@keeptrack/plugin-api';
import { ACCOUNT_API_KEY_MAX_LENGTH, setAccountApiKey, setLoginGateBypass } from '@keeptrack/plugin-api/internal';
import { afterEach, describe, expect, it } from 'vitest';

describe('account session commands', () => {
  const initialKey = liveSettings.apiKey;
  const initialGate = liveSettings.isDisableLoginGate;

  afterEach(() => {
    liveSettings.apiKey = initialKey;
    liveSettings.isDisableLoginGate = initialGate;
  });

  it('setLoginGateBypass turns the bypass on and off, read back through the read-only view', () => {
    setLoginGateBypass(true);
    expect(settingsManager.isDisableLoginGate).toBe(true);
    setLoginGateBypass(false);
    expect(settingsManager.isDisableLoginGate).toBe(false);
  });

  it('setLoginGateBypass rejects a non-boolean and leaves the state alone', () => {
    setLoginGateBypass(true);
    expect(() => setLoginGateBypass('false' as unknown as boolean)).toThrow(TypeError);
    expect(settingsManager.isDisableLoginGate).toBe(true);
  });

  it('setAccountApiKey sets and clears the key', () => {
    setAccountApiKey('abc123-DEF_456');
    expect(settingsManager.apiKey).toBe('abc123-DEF_456');
    setAccountApiKey('');
    expect(settingsManager.apiKey).toBe('');
  });

  it('setAccountApiKey rejects a non-string, an over-long key and header-unsafe characters', () => {
    setAccountApiKey('good');
    expect(() => setAccountApiKey(42 as unknown as string)).toThrow(TypeError);
    expect(() => setAccountApiKey('x'.repeat(ACCOUNT_API_KEY_MAX_LENGTH + 1))).toThrow(RangeError);
    expect(() => setAccountApiKey('a b')).toThrow(RangeError);
    expect(() => setAccountApiKey('a\nb')).toThrow(RangeError);
    expect(settingsManager.apiKey).toBe('good');
    expect(() => setAccountApiKey('x'.repeat(ACCOUNT_API_KEY_MAX_LENGTH))).not.toThrow();
  });
});
