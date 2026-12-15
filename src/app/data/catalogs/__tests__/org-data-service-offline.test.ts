import { orgDataService } from '@app/app/data/catalogs/org-data-service';
import { settingsManager } from '@app/settings/settings';
import { afterEach, describe, expect, it, vi } from 'vitest';

const flush = async () => {
  for (let i = 0; i < 20; i++) {
    await Promise.resolve();
  }
};

/*
 * F-021: an offline build must not reach r2.keeptrack.space for the organisation database.
 * The service falls back to the bundled static maps, so skipping the request loses nothing.
 */
describe('OrgDataService in offline mode', () => {
  afterEach(() => {
    settingsManager.offlineMode = false;
    vi.restoreAllMocks();
  });

  it('makes no request and stays on the bundled fallback', async () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (window as any).settingsManager = settingsManager;
    settingsManager.offlineMode = true;
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new TypeError('Failed to fetch'));

    orgDataService.init();
    await flush();

    expect(fetchSpy).not.toHaveBeenCalled();
    expect(orgDataService.isLoaded).toBe(false);
    expect(orgDataService.resolveCode('US', { US: 'United States' })).toBe('United States');
  });
});
