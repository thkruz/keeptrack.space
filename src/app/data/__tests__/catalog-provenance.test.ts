import { getCatalogProvenance, getElsetReceivedAt, provenanceOf, resetCatalogProvenance, setElsetReceivedAt } from '@app/app/data/catalog-provenance';
import type { Satellite } from '@ootk/src/main';

const TLE1 = '1 25544U 98067A   26364.51782528  .00016717  00000-0  30000-3 0  9990';
const TLE2 = '2 25544  51.6400 208.9163 0006317  69.9862 290.2100 15.49815000    13';
const withHeaders = (headers: Record<string, string>) => ({ headers: new Headers(headers) });
const satOf = (tle1 = TLE1) => ({ tle1, tle2: TLE2 }) as unknown as Satellite;

describe('catalog provenance', () => {
  beforeEach(() => {
    resetCatalogProvenance();
  });

  it('knows nothing before a catalog is loaded', () => {
    expect(getCatalogProvenance()).toBeNull();
    expect(getElsetReceivedAt(satOf())).toBeNull();
  });

  it('reads the catalog version and data time from the server', () => {
    const p = provenanceOf(withHeaders({ ETag: 'W/"0123456789abcdef0123"', 'X-Data-Updated-At': '2026-12-30T13:00:00.000Z' }), false, 5000);

    expect(p).toEqual({ loadedAtMs: 5000, snapshotId: '0123456789ab', updatedAtMs: Date.UTC(2026, 11, 30, 13), isBundledCopy: false });
  });

  it('does not take a file server tag for a catalog version', () => {
    expect(provenanceOf(withHeaders({ ETag: '"abc"' }), false, 5000).snapshotId).toBeNull();
    expect(provenanceOf(withHeaders({ ETag: '"abc"', 'X-Data-Updated-At': '2026-12-30T13:00:00.000Z' }), true, 5000)).toEqual({
      loadedAtMs: 5000,
      snapshotId: null,
      updatedAtMs: null,
      isBundledCopy: true,
    });
  });

  it('gives the received time until the satellite gets another element set', () => {
    const sat = satOf();

    setElsetReceivedAt(sat, 1767099600);
    expect(getElsetReceivedAt(sat)?.getTime()).toBe(1767099600000);

    sat.tle1 = TLE1.replace('26364.51782528', '26365.51782528') as Satellite['tle1'];
    expect(getElsetReceivedAt(sat)).toBeNull();
  });

  it('drops the received time when an orbit is edited without a new epoch', () => {
    const sat = satOf();

    setElsetReceivedAt(sat, 1767099600);
    sat.tle2 = TLE2.replace(' 51.6400', ' 52.6400') as Satellite['tle2'];
    expect(getElsetReceivedAt(sat)).toBeNull();
  });

  it.each([undefined, null, 0, Number.NaN, '1767099600'])('ignores a time that is not a number of seconds: %s', (value) => {
    const sat = satOf();

    setElsetReceivedAt(sat, value);
    expect(getElsetReceivedAt(sat)).toBeNull();
  });
});
