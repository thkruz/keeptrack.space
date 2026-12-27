import { afterEach, vi } from 'vitest';
import { type CatalogEntry, downloadCatalog, findCatalogProblems, withoutVimpel } from '../lib/offline-catalog';

const NOW = Date.UTC(2026, 11, 27);
const line1 = (epoch: string) => `1 25544U 98067A   ${epoch}  .00005637  00000+0  10664-3 0  9991`;
const catalog = (epoch: string, count = 25_000): CatalogEntry[] => Array.from({ length: count }, () => ({ tle1: line1(epoch), tle2: '2 25544' }));

describe('offline satellite catalog', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('accepts a complete, recent catalog', () => {
    expect(findCatalogProblems(catalog('26360.50000000'), NOW)).toEqual([]);
  });

  it('rejects the snapshot that shipped from March 2026, even with one planned epoch in the future', () => {
    expect(findCatalogProblems([...catalog('26068.70691881'), ...catalog('26364.00000000', 1)], NOW)).toEqual([
      'its median epoch is 2026-03-09, more than 14 days old',
    ]);
  });

  it('rejects a short, malformed or non-array file', () => {
    expect(findCatalogProblems(catalog('26360.50000000', 5), NOW)[0]).toContain('5 objects');
    expect(findCatalogProblems([...catalog('26360.50000000'), {}], NOW)[0]).toContain('1 objects have no readable');
    expect(findCatalogProblems([], NOW).at(-1)).toContain('missing');
    expect(findCatalogProblems({ error: 'x' }, NOW)).toEqual(['it is not a JSON array']);
  });

  it('leaves out Vimpel objects, which have their own file', () => {
    const [entry] = catalog('26360.50000000', 1);

    expect(withoutVimpel([entry, { ...entry, source: 'vimpel' }, { ...entry, source: 'celestrak' }])).toHaveLength(2);
  });

  it('stops without a key or when the API refuses it', async () => {
    const fetchMock = vi.fn(() => Promise.resolve({ ok: false, status: 401 }));

    vi.stubGlobal('fetch', fetchMock);
    await expect(downloadCatalog('')).rejects.toThrow('KEEPTRACK_API_KEY');
    expect(fetchMock).not.toHaveBeenCalled();
    await expect(downloadCatalog('k')).rejects.toThrow('HTTP 401');
  });
});
