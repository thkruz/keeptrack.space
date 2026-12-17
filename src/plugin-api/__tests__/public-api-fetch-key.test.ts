/**
 * The public `apiFetch` (imported from the public catalog entry, not the app module) sends the key to the exact API
 * origin and to nothing else. `fetch` is replaced by a recorder.
 */
import { settingsManager as liveSettings } from '@app/settings/settings';
import { apiFetch } from '@keeptrack/plugin-api/catalog';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

describe('public apiFetch: key scope', () => {
  const recorder = vi.fn();
  let initialKey: string;
  const realFetch = globalThis.fetch;

  beforeEach(() => {
    initialKey = liveSettings.apiKey;
    liveSettings.apiKey = 'secret-key-2';
    recorder.mockReset();
    recorder.mockResolvedValue({ status: 200, ok: true } as Response);
    globalThis.fetch = recorder as unknown as typeof fetch;
  });

  afterEach(() => {
    liveSettings.apiKey = initialKey;
    globalThis.fetch = realFetch;
  });

  const keyOf = (): string | null => recorder.mock.calls[0][1]?.headers?.get?.('x-api-key') ?? null;

  it('sends the key to the API origin', async () => {
    await apiFetch('https://api.keeptrack.space/v4/sats/brief');
    expect(keyOf()).toBe('secret-key-2');
  });

  it.each([
    'https://api.keeptrack.space.example.com/x',
    'https://example.com/?api.keeptrack.space',
    'https://user@api.keeptrack.space/x',
    'https://api.keeptrack.space@example.com/x',
    '/relative/path',
  ])('does not send the key to %s', async (url) => {
    await apiFetch(url);
    expect(keyOf()).toBeNull();
  });
});
