import { CatalogLoader } from '@app/app/data/catalog-loader';
import { CatalogBrowserPlugin } from '@app/plugins/catalog-browser/catalog-browser';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { vi } from 'vitest';

describe('CatalogBrowserPlugin mergeWithCache_ edge cases', () => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let plugin: any;

  beforeEach(() => {
    setupStandardEnvironment();
    plugin = new CatalogBrowserPlugin();
    plugin.cachedCatalog_ = [
      { tle1: 'o1', tle2: 'o2', name: 'ISS', sccNum: '25544' },
      { tle1: 'p1', tle2: 'p2', name: 'NOT_IN_FEED', sccNum: '11111' },
    ];
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('skips incoming entries whose SCC cannot be canonicalised', () => {
    vi.spyOn(CatalogLoader, 'parseTceContent').mockReturnValue([{ SCC: 'garbage', TLE1: 'x1', TLE2: 'x2', ON: 'BAD' }] as never);
    vi.spyOn(CatalogLoader, 'canonicalSccKey').mockReturnValue(null);

    expect(plugin.mergeWithCache_('feed')).toEqual([]);
  });

  it('keeps only cached satellites that appear in the feed, with the feed TLE and cached metadata', () => {
    vi.spyOn(CatalogLoader, 'parseTceContent').mockReturnValue([{ SCC: '25544', TLE1: 'n1', TLE2: 'n2', ON: 'ISS (ZARYA)' }] as never);
    vi.spyOn(CatalogLoader, 'canonicalSccKey').mockImplementation((scc: string) => scc);

    const merged = plugin.mergeWithCache_('feed');

    expect(merged).toEqual([{ tle1: 'n1', tle2: 'n2', name: 'ISS', sccNum: '25544' }]);
  });

  it('names an uncached incoming satellite Unknown when the feed gives no name', () => {
    vi.spyOn(CatalogLoader, 'parseTceContent').mockReturnValue([{ SCC: '99999', TLE1: 'u1', TLE2: 'u2' }] as never);
    vi.spyOn(CatalogLoader, 'canonicalSccKey').mockImplementation((scc: string) => scc);

    expect(plugin.mergeWithCache_('feed')).toEqual([{ tle1: 'u1', tle2: 'u2', name: 'Unknown' }]);
  });

  it('matches a zero-padded incoming SCC to the canonical cached one', () => {
    vi.spyOn(CatalogLoader, 'parseTceContent').mockReturnValue([{ SCC: '025544', TLE1: 'z1', TLE2: 'z2', ON: 'ISS' }] as never);

    const merged = plugin.mergeWithCache_('feed');

    expect(merged).toHaveLength(1);
    expect(merged[0].sccNum).toBe('25544');
    expect(merged[0].tle1).toBe('z1');
  });
});
