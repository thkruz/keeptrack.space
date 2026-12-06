import { afterEach, expect, it, vi } from 'vitest';
import { isMobileDevice } from '../mobile-device';

// Import settings in a fresh DOM without the normal app fixture.
vi.mock('@app/keeptrack', () => {
  throw new Error('Importing settings must not load the application');
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('loads settings without the application bootstrap', async () => {
  const { settingsManager } = await import('../settings');

  expect(settingsManager).toBeDefined();
});

it.each([
  ['iPhone', undefined, true],
  ['Desktop', undefined, false],
  ['iPhone', false, false],
  ['Desktop', true, true],
])('detects %s with override %s', (userAgent, override, expected) => {
  vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(String(userAgent));
  vi.stubGlobal('settingsOverride', { isForceMobileMode: override });
  expect(isMobileDevice()).toBe(expected);
});
