/**
 * Hostile-plugin tests, topic: the user's API key. A plugin must not read the key from any public view and
 * `apiFetch` must attach it only to the exact KeepTrack API origin.
 */
import { apiFetch, resetApiKeyWarning } from '@app/app/data/api-fetch';
import { settingsManager as liveSettings } from '@app/settings/settings';
import { settingsManager } from '@keeptrack/plugin-api';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const CREDENTIAL_KEYS = ['apiKey', 'accessToken', 'token', 'password', 'email', 'sessionToken', 'refreshToken', 'secret'];

describe('hostile plugin: API key', () => {
  const mockFetch = globalThis.fetch as ReturnType<typeof vi.fn>;
  let initialKey: string;

  beforeEach(() => {
    initialKey = liveSettings.apiKey;
    liveSettings.apiKey = 'secret-key-1';
    resetApiKeyWarning();
    mockFetch.mockClear();
    mockFetch.mockResolvedValue({ status: 200, ok: true } as Response);
  });

  afterEach(() => {
    liveSettings.apiKey = initialKey;
  });

  it('the settings view carries no credential member', () => {
    const view = settingsManager as unknown as Record<string, unknown>;

    for (const key of CREDENTIAL_KEYS) {
      expect(key in view, key).toBe(false);
      expect(view[key], key).toBeUndefined();
    }
    expect(Object.keys(view).filter((k) => /key$|token|secret|password|email/iu.test(k) && k !== 'apiServer')).toEqual([]);
    expect(JSON.stringify(view)).not.toContain('secret-key-1');
  });

  it('sends the key to the exact API origin', async () => {
    await apiFetch('https://api.keeptrack.space/v4/sats/brief');
    const [, init] = mockFetch.mock.calls[0];

    expect(init.headers.get('x-api-key')).toBe('secret-key-1');
  });

  const userInfoSpoof = new URL('https://example.com/v4');

  userInfoSpoof.username = 'api.keeptrack.space';
  userInfoSpoof.password = 'evil';

  it.each([
    'https://example.com/?api.keeptrack.space',
    'https://example.com/api.keeptrack.space/x',
    'https://api.keeptrack.space.example.com/v4',
    'https://evilapi.keeptrack.space/v4',
    'https://api.keeptrack.space@example.com/v4',
    userInfoSpoof.href,
    'https://example.com#api.keeptrack.space',
    'http://api.keeptrack.space/v4',
    'https://api.keeptrack.space:8443/v4',
    '//example.com/?api.keeptrack.space',
    '/relative/api.keeptrack.space',
    'not a url api.keeptrack.space',
    'https://user@api.keeptrack.space/v4',
  ])('never sends the key to %s', async (url) => {
    await apiFetch(url);
    const [, init] = mockFetch.mock.calls[0];

    expect(init?.headers?.get?.('x-api-key') ?? null).toBeNull();
  });
});
