import { AsciiTleSat, CatalogLoader, ExtraSat, JsSat } from '@app/app/data/catalog-loader';
import { LaunchSite } from '@app/app/data/catalog-manager/LaunchFacility';
import { SolarBody } from '@app/engine/core/interfaces';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { CatalogSource, Satellite, SpaceObjectType, TleLine1, TleLine2 } from '@app/engine/ootk/src/main';
import { clearPlanetSystems, registerPlanetSystem } from '@app/engine/rendering/draw-manager/celestial-bodies/planet-moon-systems';
import { errorManagerInstance } from '@app/engine/utils/errorManager';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { vi } from 'vitest';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const Loader = CatalogLoader as any;

const ISS_TLE1 = '1 25544U 98067A   24001.50000000  .00016717  00000-0  10270-3 0  9002' as TleLine1;
const ISS_TLE2 = '2 25544  51.6400 208.9163 0006703 300.3030  59.7403 15.49560830434827' as TleLine2;

const makeSat = (id: number, sccNum = '25544') => new Satellite({ id, name: `SAT ${id}`, sccNum, tle1: ISS_TLE1, tle2: ISS_TLE2, source: CatalogSource.USSF });

describe('CatalogLoader extracted object builders', () => {
  beforeAll(() => {
    setupStandardEnvironment();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    clearPlanetSystems();
  });

  describe('addStaticAndAnalystObjects_', () => {
    it('builds launch sites, stars, land objects and analyst slots with sequential ids', () => {
      const launchSite = new LaunchSite({ name: 'KSC', lat: 28, lon: -80, alt: 0 });
      const analSat = { id: -1, name: 'Analyst 1' };
      const mgr = {
        staticSet: [launchSite, { name: 'Polaris', type: SpaceObjectType.STAR, ra: 1, dec: 1 }, { name: 'Hill', type: SpaceObjectType.UNKNOWN, lat: 1, lon: 1, alt: 0 }],
        analSatSet: [analSat],
      };
      const temp: { id: number; name: string }[] = [{ id: 0, name: 'first' }];

      Loader.addStaticAndAnalystObjects_(mgr, temp);

      expect(temp.map((o) => o.name)).toEqual(['first', 'KSC', 'Polaris', 'Hill', 'Analyst 1']);
      expect(temp.map((o) => o.id)).toEqual([0, 1, 2, 3, 4]);
      expect(mgr.staticSet[0].id).toBe(1);
    });

    it('builds a sensor for entries with a max range', () => {
      const mgr = {
        staticSet: [
          {
            name: 'Radar',
            maxRng: 5000,
            minRng: 0,
            minAz: 0,
            maxAz: 360,
            minEl: 0,
            maxEl: 90,
            lat: 1,
            lon: 1,
            alt: 0,
            sensorId: 'RADAR',
            objName: 'RADAR',
            uiName: 'Radar',
            system: 'S',
            operator: 'O',
            country: 'US',
            type: SpaceObjectType.PHASED_ARRAY_RADAR,
          },
        ],
        analSatSet: [],
      };
      const temp: { name: string; id: number }[] = [];

      Loader.addStaticAndAnalystObjects_(mgr, temp);
      expect(temp).toHaveLength(1);
      expect(temp[0].id).toBe(0);
    });
  });

  describe('reserveOemSlots_', () => {
    it('clears the occupied set and pushes one placeholder per OEM slot', () => {
      settingsManager.maxOemSatellites = 2;
      const clear = vi.fn();
      const temp: { name: string }[] = [];

      Loader.reserveOemSlots_({ oemSatelliteIds: { clear } }, temp);
      expect(clear).toHaveBeenCalledTimes(1);
      expect(temp.map((o) => o.name)).toEqual(['OEM Satellite 1', 'OEM Satellite 2']);
    });
  });

  describe('dot builders', () => {
    const scene = (over = {}) => ({ planets: null, dwarfPlanets: null, asteroids: null, moons: null, deepSpaceSatellites: null, earth: {}, ...over });

    it('addPlanetDots_ adds a dot per planet, links it back and appends Earth', () => {
      const earth = {} as { planetObject?: unknown };
      const mars = { type: SpaceObjectType.TERRESTRIAL_PLANET, color: [1, 0, 0, 1] } as { planetObject?: { name: string }; color: number[]; type: number };

      vi.spyOn(ServiceLocator, 'getScene').mockReturnValue(scene({ earth }) as never);
      const temp: { name: string; color: number[] }[] = [];

      Loader.addPlanetDots_({ [SolarBody.Mars]: mars, Bare: null }, temp);

      expect(temp.map((o) => o.name)).toEqual([SolarBody.Mars, 'Bare', SolarBody.Earth]);
      expect(mars.planetObject?.name).toBe(SolarBody.Mars);
      expect(temp[0].color).toEqual([1, 0, 0, 1]);
      expect(temp[1].color).toEqual([1, 1, 1, 1]);
      expect(temp[2].color).toEqual([0, 0.5, 1, 1]);
      expect(earth.planetObject).toBe(temp[2]);
    });

    it('addDwarfPlanetDots_ adds a dot per dwarf planet', () => {
      const ceres = { type: SpaceObjectType.DWARF_PLANET ?? SpaceObjectType.UNKNOWN } as { planetObject?: unknown; type: number };
      const temp: { name: string; color: number[] }[] = [];

      Loader.addDwarfPlanetDots_({ [SolarBody.Ceres]: ceres, Ghost: null }, temp);

      expect(temp.map((o) => o.name)).toEqual([SolarBody.Ceres, 'Ghost']);
      expect(ceres.planetObject).toBe(temp[0]);
      expect(temp[0].color).toEqual([1, 1, 1, 1]);
    });

    it('addAsteroidDots_ skips missing entries and links the rest', () => {
      const vesta = { type: SpaceObjectType.UNKNOWN, color: [0.5, 0.5, 0.5, 1] } as { planetObject?: unknown; type: number; color: number[] };

      vi.spyOn(ServiceLocator, 'getScene').mockReturnValue(scene({ asteroids: { [SolarBody.Vesta]: vesta, [SolarBody.Pallas]: null } }) as never);
      const temp: { name: string }[] = [];

      Loader.addAsteroidDots_(temp);
      expect(temp.map((o) => o.name)).toEqual([SolarBody.Vesta]);
      expect(vesta.planetObject).toBe(temp[0]);
    });

    it('addAsteroidDots_ tolerates a missing asteroid table', () => {
      vi.spyOn(ServiceLocator, 'getScene').mockReturnValue(scene() as never);
      const temp: unknown[] = [];

      Loader.addAsteroidDots_(temp);
      expect(temp).toHaveLength(0);
    });

    it('addMoonDots_ adds a dot for each registered moon that exists', () => {
      registerPlanetSystem(SolarBody.Jupiter, [SolarBody.Io, SolarBody.Europa]);
      const io = { type: SpaceObjectType.UNKNOWN } as { planetObject?: unknown; type: number };

      vi.spyOn(ServiceLocator, 'getScene').mockReturnValue(scene({ moons: { [SolarBody.Io]: io } }) as never);
      const temp: { name: string; color: number[] }[] = [];

      Loader.addMoonDots_(temp);
      expect(temp.map((o) => o.name)).toEqual([SolarBody.Io]);
      expect(io.planetObject).toBe(temp[0]);
      expect(temp[0].color).toEqual([1, 1, 1, 1]);
    });

    it('addMoonDots_ tolerates a missing moon table', () => {
      registerPlanetSystem(SolarBody.Jupiter, [SolarBody.Io]);
      vi.spyOn(ServiceLocator, 'getScene').mockReturnValue(scene() as never);
      const temp: unknown[] = [];

      Loader.addMoonDots_(temp);
      expect(temp).toHaveLength(0);
    });

    it('addDeepSpaceDots_ adds a dot per probe and links it back', () => {
      const probe = { type: SpaceObjectType.PAYLOAD, color: [0, 1, 0, 1] } as { planetObject?: unknown; type: number; color: number[] };

      vi.spyOn(ServiceLocator, 'getScene').mockReturnValue(scene({ deepSpaceSatellites: { Voyager: probe, Ghost: null } }) as never);
      const temp: { name: string; color: number[] }[] = [];

      Loader.addDeepSpaceDots_(temp);
      expect(temp.map((o) => o.name)).toEqual(['Voyager', 'Ghost']);
      expect(probe.planetObject).toBe(temp[0]);
      expect(temp[1].color).toEqual([1, 1, 1, 1]);
    });

    it('addDeepSpaceDots_ does nothing without probes', () => {
      vi.spyOn(ServiceLocator, 'getScene').mockReturnValue(scene() as never);
      const temp: unknown[] = [];

      Loader.addDeepSpaceDots_(temp);
      expect(temp).toHaveLength(0);
    });
  });

  describe('incoming TLE merge helpers', () => {
    const ascii = (scc: string, on?: string): AsciiTleSat => ({ SCC: scc, TLE1: ISS_TLE1, TLE2: ISS_TLE2, ON: on, OT: SpaceObjectType.PAYLOAD }) as AsciiTleSat;

    it('buildIncomingMap_ keys by 6-digit SCC and skips malformed entries', () => {
      const info = vi.spyOn(errorManagerInstance, 'info').mockImplementation(() => undefined);
      const map = Loader.buildIncomingMap_([ascii('25544'), ascii('ŽŽŽŽŽ')]);

      expect([...map.keys()]).toEqual(['25544']);
      expect(info).toHaveBeenCalledWith(expect.stringContaining('malformed SCC'));
    });

    it('mergeExistingSats_ keeps metadata for matched satellites only', () => {
      const keep = makeSat(1, '25544');
      const drop = makeSat(2, '11111');
      const mgr = { objectCache: [{ isSatellite: () => false }, keep, drop] };
      const incoming = new Map([['25544', ascii('25544')]]);
      const matched = new Set<string>();
      const merged: { name: string; rcs: string | null }[] = [];

      Loader.mergeExistingSats_(mgr, incoming, matched, merged);

      expect(merged).toHaveLength(1);
      expect(merged[0].name).toBe('SAT 1');
      expect([...matched]).toEqual(['25544']);
    });

    it('appendUnmatchedSats_ adds only entries that were not matched', () => {
      const incoming = new Map([
        ['25544', ascii('25544', 'ISS')],
        ['99999', ascii('99999')],
      ]);
      const merged: { name: string }[] = [];

      Loader.appendUnmatchedSats_(incoming, new Set(['25544']), merged);
      expect(merged).toEqual([expect.objectContaining({ name: 'Unknown', tle1: ISS_TLE1 })]);
    });
  });

  describe('ASCII catalog helpers', () => {
    it('buildAsciiSatInfo_ labels analyst-range slots and external sources', () => {
      const saved = settingsManager.dataSources.externalTLEs;

      settingsManager.dataSources.externalTLEs = 'https://example.org/data/x.txt';
      const el = { SCC: '90001', TLE1: ISS_TLE1, TLE2: ISS_TLE2, ON: 'Real', OT: SpaceObjectType.PAYLOAD } as AsciiTleSat;
      const info = Loader.buildAsciiSatInfo_(el, '90001', '1998-067A', 7);

      expect(info.name).toBe('Analyst 90001');
      expect(info.source).toBe('example.org');
      expect(info.id).toBe(7);
      settingsManager.dataSources.externalTLEs = saved;
    });

    it('buildAsciiSatInfo_ uses the element name outside the analyst range and TLE.txt without an external source', () => {
      const saved = settingsManager.dataSources.externalTLEs;

      settingsManager.dataSources.externalTLEs = '';
      const el = { SCC: '25544', TLE1: ISS_TLE1, TLE2: ISS_TLE2, ON: 'ISS', OT: SpaceObjectType.PAYLOAD } as AsciiTleSat;
      const info = Loader.buildAsciiSatInfo_(el, '25544', '1998-067A', 0);

      expect(info.name).toBe('ISS');
      expect(info.source).toBe(CatalogSource.TLE_TXT);
      settingsManager.dataSources.externalTLEs = saved;
    });

    it('buildAsciiSatInfo_ marks the bundled celestrak file as Celestrak', () => {
      const saved = settingsManager.dataSources.externalTLEs;

      settingsManager.dataSources.externalTLEs = 'https://storage.keeptrack.space/data/celestrak.txt';
      const el = { SCC: '25544', TLE1: ISS_TLE1, TLE2: ISS_TLE2, ON: 'ISS', OT: SpaceObjectType.PAYLOAD } as AsciiTleSat;

      expect(Loader.buildAsciiSatInfo_(el, '25544', '1998-067A', 0).source).toBe(CatalogSource.CELESTRAK);
      settingsManager.dataSources.externalTLEs = saved;
    });

    it('logAsciiCatalogSource_ logs the external file, nothing for the bundled one, and the default catalog', () => {
      const log = vi.spyOn(errorManagerInstance, 'log').mockImplementation(() => undefined);
      const saved = settingsManager.dataSources.externalTLEs;

      settingsManager.dataSources.externalTLEs = 'https://example.org/x.txt';
      Loader.logAsciiCatalogSource_();
      expect(log).toHaveBeenLastCalledWith('Processing https://example.org/x.txt');

      log.mockClear();
      settingsManager.dataSources.externalTLEs = 'https://storage.keeptrack.space/data/celestrak.txt';
      Loader.logAsciiCatalogSource_();
      expect(log).not.toHaveBeenCalled();

      settingsManager.dataSources.externalTLEs = '';
      Loader.logAsciiCatalogSource_();
      expect(log).toHaveBeenCalledWith('Processing ASCII Catalog');
      settingsManager.dataSources.externalTLEs = saved;
    });

    it('reindexAfterExternal_ does nothing without an external source', () => {
      const saved = settingsManager.dataSources.externalTLEs;

      settingsManager.dataSources.externalTLEs = '';
      const list = [makeSat(5)];
      const mgr = { sccIndex: { keep: 1 } as Record<string, number>, cosparIndex: {} as Record<string, number> };

      expect(Loader.reindexAfterExternal_(mgr, list)).toBe(list);
      expect(list[0].id).toBe(5);
      expect(mgr.sccIndex).toEqual({ keep: 1 });
      settingsManager.dataSources.externalTLEs = saved;
    });

    it('reindexAfterExternal_ keeps external-only satellites, renumbers them and rebuilds the indexes', () => {
      const saved = { ...settingsManager.dataSources };
      const ext = makeSat(5);

      ext.altId = 'EXTERNAL_SAT';
      const other = makeSat(6, '11111');

      settingsManager.dataSources.externalTLEs = 'https://example.org/x.txt';
      settingsManager.dataSources.externalTLEsOnly = true;
      const mgr = { sccIndex: {} as Record<string, number>, cosparIndex: {} as Record<string, number> };

      const result = Loader.reindexAfterExternal_(mgr, [other, ext]);

      expect(result).toEqual([ext]);
      expect(ext.id).toBe(0);
      expect(ext.altId).toBe('');
      expect(mgr.sccIndex['25544']).toBe(0);
      expect(Object.keys(mgr.cosparIndex)).toEqual([ext.intlDes]);
      Object.assign(settingsManager.dataSources, saved);
    });
  });

  describe('extra.json helpers', () => {
    const extra = (over = {}) => ({ SCC: '25544', TLE1: ISS_TLE1, TLE2: ISS_TLE2, ON: 'Extra', ...over }) as unknown as ExtraSat;

    it('updateExtraSat_ rewrites the TLE and source of an indexed satellite', () => {
      const temp = [makeSat(0)];

      Loader.updateExtraSat_(extra(), '25544', { sccIndex: { 25544: 0 } }, temp);
      expect(temp[0].source).toBe(CatalogSource.EXTRA_JSON);
      expect(temp[0].tle2).toBe(ISS_TLE2);
    });

    it('updateExtraSat_ ignores an index that points at nothing', () => {
      const temp: Satellite[] = [];

      Loader.updateExtraSat_(extra(), '25544', { sccIndex: { 25544: 3 } }, temp);
      expect(temp).toHaveLength(0);
    });

    it('addExtraSat_ appends and indexes a new satellite', () => {
      const mgr = { sccIndex: {} as Record<string, number>, cosparIndex: {} as Record<string, number> };
      const temp: Satellite[] = [];

      Loader.addExtraSat_(extra({ OT: undefined, ON: undefined }), '25544', mgr, temp);
      expect(temp).toHaveLength(1);
      expect(temp[0].name).toBe('Unknown');
      expect(mgr.sccIndex['25544']).toBe(0);
    });

    it('addExtraSat_ skips regimes that are filtered out', () => {
      vi.spyOn(Loader, 'shouldSkipRegime_').mockReturnValue(true);
      const temp: Satellite[] = [];

      Loader.addExtraSat_(extra(), '25544', { sccIndex: {}, cosparIndex: {} }, temp);
      expect(temp).toHaveLength(0);
    });
  });

  describe('addVimpelSat_', () => {
    const vimpelTle1 = '1 25544V 78304    26272.19097222 +.00000000 +00000+0 +00000-0 0  9997' as TleLine1;

    it('adds a synthetic Vimpel satellite', () => {
      const temp: Satellite[] = [];

      Loader.addVimpelSat_({ TLE1: vimpelTle1, TLE2: ISS_TLE2 } as JsSat, temp);
      expect(temp).toHaveLength(1);
      expect(temp[0].source).toBe(CatalogSource.VIMPEL);
    });

    it('skips rows that are not Vimpel', () => {
      const debug = vi.spyOn(errorManagerInstance, 'debug').mockImplementation(() => undefined);
      const temp: Satellite[] = [];

      Loader.addVimpelSat_({ TLE1: ISS_TLE1, TLE2: ISS_TLE2 } as JsSat, temp);
      expect(temp).toHaveLength(0);
      expect(debug).toHaveBeenCalledWith('Skipping non-Vimpel satellite in JSC Vimpel catalog');
    });

    it('skips filtered regimes and unbuildable rows', () => {
      const info = vi.spyOn(errorManagerInstance, 'info').mockImplementation(() => undefined);
      const temp: Satellite[] = [];

      vi.spyOn(Loader, 'shouldSkipRegime_').mockReturnValueOnce(true);
      Loader.addVimpelSat_({ TLE1: vimpelTle1, TLE2: ISS_TLE2 } as JsSat, temp);
      expect(temp).toHaveLength(0);

      Loader.addVimpelSat_({ TLE1: vimpelTle1, TLE2: 'garbage' } as unknown as JsSat, temp);
      expect(temp).toHaveLength(0);
      expect(info).toHaveBeenCalledWith(expect.stringContaining('Skipping jsCatalog Vimpel entry'));
    });
  });
});
