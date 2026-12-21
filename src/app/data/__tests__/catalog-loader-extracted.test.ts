import { AsciiTleSat, CatalogLoader, ExtraSat, JsSat } from '@app/app/data/catalog-loader';
import { CatalogSource, Satellite, TleLine1, TleLine2 } from '@app/engine/ootk/src/main';
import { errorManagerInstance } from '@app/engine/utils/errorManager';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { vi } from 'vitest';

/*
 * Helpers split out of the large CatalogLoader functions (filterTLEDatabase, processAllSats_,
 * addNonSatelliteObjects_, mergeAndReloadCatalog, ...). Private statics are reached through a cast.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const Loader = CatalogLoader as any;

const ISS_TLE1 = '1 25544U 98067A   24001.50000000  .00016717  00000-0  10270-3 0  9002' as TleLine1;
const ISS_TLE2 = '2 25544  51.6400 208.9163 0006703 300.3030  59.7403 15.49560830434827' as TleLine2;

const makeMgr = () => ({ sccIndex: {} as Record<string, number>, cosparIndex: {} as Record<string, number> });

const makeSat = (id: number, sccNum = '25544', source: string = CatalogSource.USSF) => new Satellite({ id, name: `SAT ${id}`, sccNum, tle1: ISS_TLE1, tle2: ISS_TLE2, source });

describe('CatalogLoader extracted helpers', () => {
  beforeAll(() => {
    setupStandardEnvironment();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe('convertSccNum_', () => {
    it('converts the SCC number in place and reports success', () => {
      const resp = [{ sccNum: '25544' }];

      expect(Loader.convertSccNum_(resp, 0)).toBe(true);
      expect(resp[0].sccNum).toBe('25544');
    });

    it('reports a malformed SCC and returns false', () => {
      const info = vi.spyOn(errorManagerInstance, 'info').mockImplementation(() => undefined);
      const resp = [{ sccNum: 'ŽŽŽŽŽ' }];

      expect(Loader.convertSccNum_(resp, 0)).toBe(false);
      expect(info).toHaveBeenCalledWith(expect.stringContaining('Skipping catalog entry 0'));
    });
  });

  describe('hasEntries_', () => {
    it.each([
      [null, false],
      [undefined, false],
      [[], false],
      [[1], true],
    ])('%j -> %s', (list, expected) => {
      expect(Loader.hasEntries_(list)).toBe(expected);
    });
  });

  describe('mergeSecondaryCatalogs_', () => {
    it('routes each non-empty catalog to its processor and returns the ASCII result', () => {
      const extra = vi.spyOn(Loader, 'processExtraSats_').mockImplementation(() => undefined);
      const ascii = vi.spyOn(Loader, 'processAsciiCatalog_').mockReturnValue(['replaced']);
      const js = vi.spyOn(Loader, 'processJsCatalog_').mockImplementation(() => undefined);

      const result = Loader.mergeSecondaryCatalogs_([{}] as ExtraSat[], [{}] as AsciiTleSat[], [{}] as JsSat[], makeMgr(), []);

      expect(result).toEqual(['replaced']);
      expect(extra).toHaveBeenCalledTimes(1);
      expect(ascii).toHaveBeenCalledTimes(1);
      expect(js).toHaveBeenCalledTimes(1);
    });

    it('skips processors for null catalogs and returns the input list', () => {
      const extra = vi.spyOn(Loader, 'processExtraSats_').mockImplementation(() => undefined);
      const list = [makeSat(0)];

      expect(Loader.mergeSecondaryCatalogs_(null, null, null, makeMgr(), list)).toBe(list);
      expect(extra).not.toHaveBeenCalled();
    });
  });

  describe('row preparation', () => {
    const row = (over = {}) => ({ name: 'ISS', sccNum: '25544', tle1: ISS_TLE1, tle2: ISS_TLE2, ...over }) as never;

    it('ensureRowName_ fills a missing name with a placeholder', () => {
      const resp = [row({ name: undefined })] as { name: string }[];

      Loader.ensureRowName_(resp, 0);
      expect(resp[0].name).toBe('Unknown 25544');
    });

    it('ensureRowName_ leaves an existing name', () => {
      const resp = [row()] as { name: string }[];

      Loader.ensureRowName_(resp, 0);
      expect(resp[0].name).toBe('ISS');
    });

    it('isRowFiltered_ drops non-Starlink rows when Starlink-only', () => {
      settingsManager.isStarlinkOnly = true;
      expect(Loader.isRowFiltered_([row()], 0)).toBe(true);
      expect(Loader.isRowFiltered_([row({ name: 'STARLINK-1' })], 0)).toBe(false);
      settingsManager.isStarlinkOnly = false;
    });

    it('isRowFiltered_ honours the regime filter', () => {
      vi.spyOn(Loader, 'shouldSkipRegime_').mockReturnValueOnce(true).mockReturnValue(false);
      expect(Loader.isRowFiltered_([row()], 0)).toBe(true);
      expect(Loader.isRowFiltered_([row()], 0)).toBe(false);
    });

    it('resolveRowSource_ uses Celestrak, keeps a set source and defaults to unknown', () => {
      const saved = { ...settingsManager.dataSources };

      settingsManager.dataSources.externalTLEs = '';
      settingsManager.dataSources.tle = 'https://x/sats/celestrak';
      const a = {} as { source?: string };

      Loader.resolveRowSource_(a);
      expect(a.source).toBe(CatalogSource.CELESTRAK);

      settingsManager.dataSources.tle = 'https://x/other';
      const b = { source: 'KEEP' };

      Loader.resolveRowSource_(b);
      expect(b.source).toBe('KEEP');
      const c = {} as { source?: string };

      Loader.resolveRowSource_(c);
      expect(c.source).toBe(CatalogSource.UNKNOWN);
      Object.assign(settingsManager.dataSources, saved);
    });

    it('prepareSatRow_ marks a good row active and stamps its designator', () => {
      const resp = [row()] as { active?: boolean; intlDes?: string; source?: string }[];

      expect(Loader.prepareSatRow_(resp, 0)).toBe(true);
      expect(resp[0].active).toBe(true);
      expect(resp[0].intlDes).toBe('1998-067A');
    });

    it('prepareSatRow_ rejects a filtered row', () => {
      vi.spyOn(Loader, 'isRowFiltered_').mockReturnValue(true);
      expect(Loader.prepareSatRow_([row()], 0)).toBe(false);
    });
  });

  describe('parseRcs_', () => {
    it.each([
      ['LARGE', 5],
      ['MEDIUM', 0.5],
      ['SMALL', 0.05],
      ['1.25', 1.25],
      ['', null],
      ['n/a', null],
    ])('%s -> %s', (field, expected) => {
      expect(Loader.parseRcs_(field)).toBe(expected);
    });
  });

  describe('addSatToCatalog_', () => {
    const resp = () => [{ name: 'ISS', sccNum: '25544', tle1: ISS_TLE1, tle2: ISS_TLE2, source: CatalogSource.USSF, intlDes: '1998-067A' }];

    it('appends a new satellite and indexes it', () => {
      const mgr = makeMgr();
      const temp: Satellite[] = [];

      expect(Loader.addSatToCatalog_(resp(), 0, mgr, temp, 5)).toBe(true);
      expect(temp).toHaveLength(1);
      expect(mgr.sccIndex['25544']).toBe(0);
      expect(mgr.cosparIndex['1998-067A']).toBe(0);
    });

    it('reports a duplicate and keeps the stored satellite when its source ranks higher', () => {
      const mgr = makeMgr();
      const temp: Satellite[] = [makeSat(0, '25544', CatalogSource.USSF)];

      mgr.sccIndex['25544'] = 0;
      const incoming = resp();

      incoming[0].source = CatalogSource.UNKNOWN;
      expect(Loader.addSatToCatalog_(incoming, 0, mgr, temp, null)).toBe(false);
      expect(temp).toHaveLength(1);
      expect(temp[0].source).toBe(CatalogSource.USSF);
    });

    it('logs and skips a satellite that cannot be built', () => {
      const log = vi.spyOn(errorManagerInstance, 'log').mockImplementation(() => undefined);

      vi.spyOn(Loader, 'createSatellite_').mockImplementation(() => {
        throw new Error('bad');
      });
      const mgr = makeMgr();
      const temp: Satellite[] = [];

      expect(Loader.addSatToCatalog_(resp(), 0, mgr, temp, null)).toBe(true);
      expect(temp).toHaveLength(0);
      expect(log).toHaveBeenCalled();
      expect(mgr.sccIndex['25544']).toBeUndefined();
    });
  });

  describe('replaceDuplicateSat_', () => {
    const incoming = (source: string) => [{ name: 'ISS', sccNum: '25544', tle1: ISS_TLE1, tle2: ISS_TLE2, source }];

    it('overwrites in place when the incoming source outranks the stored one', () => {
      const temp: Satellite[] = [makeSat(0, '25544', CatalogSource.UNKNOWN)];

      Loader.replaceDuplicateSat_(incoming(CatalogSource.USSF), 0, 0, temp[0], 1, temp);
      expect(temp).toHaveLength(1);
      expect(temp[0].source).toBe(CatalogSource.USSF);
    });

    it('logs when the replacement cannot be built', () => {
      const log = vi.spyOn(errorManagerInstance, 'log').mockImplementation(() => undefined);

      vi.spyOn(Loader, 'createSatellite_').mockImplementation(() => {
        throw new Error('bad');
      });
      const temp: Satellite[] = [makeSat(0, '25544', CatalogSource.UNKNOWN)];

      Loader.replaceDuplicateSat_(incoming(CatalogSource.USSF), 0, 0, temp[0], 1, temp);
      expect(log).toHaveBeenCalled();
    });
  });

  describe('addNotionalDebris_', () => {
    it('adds notional debris until the cap is reached', () => {
      settingsManager.maxNotionalDebris = 10;
      const make = vi.spyOn(Loader, 'makeDebris').mockImplementation((_d: unknown, _inc: number, _n: number, list: unknown[]) => {
        list.push({});
      });
      const temp: unknown[] = [];

      Loader.addNotionalDebris_({ name: 'DEB', tle1: ISS_TLE1, tle2: ISS_TLE2 }, temp, 400000);
      expect(make).toHaveBeenCalled();
      expect(temp.length).toBeGreaterThan(10);
    });

    it('stops immediately when the list is already over the cap', () => {
      settingsManager.maxNotionalDebris = 0;
      const make = vi.spyOn(Loader, 'makeDebris').mockImplementation(() => undefined);

      Loader.addNotionalDebris_({ name: 'DEB', tle1: ISS_TLE1, tle2: ISS_TLE2 }, [{}], 400000);
      expect(make).not.toHaveBeenCalled();
    });
  });
});
