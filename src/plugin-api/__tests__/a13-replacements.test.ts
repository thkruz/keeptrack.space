import * as analysis from '@keeptrack/plugin-api/analysis';
import * as catalog from '@keeptrack/plugin-api/catalog';
import { vi } from 'vitest';

const respond_ = (body: unknown) => vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce({ ok: true, status: 200, json: () => Promise.resolve(body) } as Response);

describe('replacements for deprecated APIs on the public subpaths', () => {
  it('/analysis exports computeTearr', () => {
    expect(typeof (analysis as Record<string, unknown>).computeTearr).toBe('function');
  });

  it('/catalog fetchSensorGroups returns the groups from the API', async () => {
    const fetchSensorGroups = (catalog as Record<string, unknown>).fetchSensorGroups as () => Promise<unknown[]>;

    respond_([{ name: 'ssn', list: ['A'] }]);
    expect(typeof fetchSensorGroups).toBe('function');
    await expect(fetchSensorGroups()).resolves.toEqual([{ name: 'ssn', list: ['A'] }]);
  });

  it('/catalog fetchSensorGroups falls back to the built-in list when the API returns none', async () => {
    const fetchSensorGroups = (catalog as Record<string, unknown>).fetchSensorGroups as () => Promise<unknown[]>;

    respond_([]);
    await expect(fetchSensorGroups()).resolves.toBe(catalog.sensorGroups);
  });

  it('CatalogManager no longer has the public starName2Id method', () => {
    expect('starName2Id' in catalog.CatalogManager.prototype).toBe(false);
  });
});
