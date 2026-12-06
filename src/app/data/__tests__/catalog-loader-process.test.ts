import { CatalogLoader } from '@app/app/data/catalog-loader';
import { PluginRegistry } from '@app/engine/core/plugin-registry';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { errorManagerInstance } from '@app/engine/utils/errorManager';
import { SpaceObjectType } from '@ootk/src/main';
import { mockSelection } from '@test/environment/selection-requests';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { vi } from 'vitest';

vi.mock('@app/engine/utils/showLoading', () => ({ showLoadingSticky: vi.fn(), hideLoading: vi.fn() }));

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const Loader = CatalogLoader as any;

describe('CatalogLoader processing paths', () => {
  beforeAll(() => {
    setupStandardEnvironment();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    settingsManager.isDebrisOnly = false;
    settingsManager.isNotionalDebris = false;
  });

  describe('processAllSats_', () => {
    const row = (type: SpaceObjectType) => [{ type, tle1: 'T1', source: 's', rcs: '' }];

    const spyAll = () => ({
      prepare: vi.spyOn(Loader, 'prepareSatRow_').mockReturnValue(true),
      confidence: vi.spyOn(Loader, 'applyConfidence_').mockReturnValue('T1c'),
      rcs: vi.spyOn(Loader, 'parseRcs_').mockReturnValue(1),
      add: vi.spyOn(Loader, 'addSatToCatalog_').mockReturnValue(true),
      notional: vi.spyOn(Loader, 'addNotionalDebris_').mockImplementation(() => undefined),
    });

    it('stops when the row is rejected', () => {
      const s = spyAll();

      s.prepare.mockReturnValue(false);
      Loader.processAllSats_(row(SpaceObjectType.PAYLOAD), 0, {}, [], 0);
      expect(s.add).not.toHaveBeenCalled();
    });

    it('adds a payload to the catalog with adjusted TLE and parsed RCS', () => {
      const s = spyAll();
      const resp = row(SpaceObjectType.PAYLOAD);

      Loader.processAllSats_(resp, 0, {}, [], 0);
      expect(resp[0].tle1).toBe('T1c');
      expect(s.add).toHaveBeenCalledTimes(1);
      expect(s.notional).not.toHaveBeenCalled();
    });

    it('skips payloads in debris-only mode but keeps debris, then adds notional debris when enabled', () => {
      const s = spyAll();

      settingsManager.isDebrisOnly = true;
      Loader.processAllSats_(row(SpaceObjectType.PAYLOAD), 0, {}, [], 0);
      expect(s.add).not.toHaveBeenCalled();

      settingsManager.isNotionalDebris = true;
      Loader.processAllSats_(row(SpaceObjectType.DEBRIS), 0, {}, [], 0);
      expect(s.add).toHaveBeenCalledTimes(1);
      expect(s.notional).toHaveBeenCalledTimes(1);
    });

    it('does not add notional debris when the satellite is a duplicate', () => {
      const s = spyAll();

      s.add.mockReturnValue(false);
      settingsManager.isNotionalDebris = true;
      Loader.processAllSats_(row(SpaceObjectType.DEBRIS), 0, {}, [], 0);
      expect(s.notional).not.toHaveBeenCalled();
    });
  });

  describe('processExtraSats_', () => {
    it('skips incomplete entries and routes known and new satellites', () => {
      const update = vi.spyOn(Loader, 'updateExtraSat_').mockImplementation(() => undefined);
      const add = vi.spyOn(Loader, 'addExtraSat_').mockImplementation(() => undefined);
      const mgr = { sccIndex: { 11111: 0 } };

      Loader.processExtraSats_(
        [
          { SCC: '', TLE1: 'a', TLE2: 'b' },
          { SCC: '11111', TLE1: 'a', TLE2: 'b' },
          { SCC: '22222', TLE1: 'a', TLE2: 'b' },
          { SCC: '33333', TLE1: 'a' },
        ],
        mgr,
        []
      );
      expect(update).toHaveBeenCalledTimes(1);
      expect(add).toHaveBeenCalledTimes(1);
    });
  });

  describe('processAsciiCatalogUnknown_', () => {
    const el = (over = {}) =>
      ({
        SCC: '99001',
        TLE1: '1 99001U 98067A   24001.50000000  .00016717  00000-0  10270-3 0  9002',
        TLE2: '2 99001  51.6400 208.9163 0006703 300.3030  59.7403 15.49560830434827',
        ...over,
      }) as never;

    it('returns early for a filtered regime', () => {
      vi.spyOn(Loader, 'shouldSkipRegime_').mockReturnValue(true);
      const temp: unknown[] = [];

      Loader.processAsciiCatalogUnknown_(el(), temp, { sccIndex: {}, cosparIndex: {} });
      expect(temp).toHaveLength(0);
    });

    it('rejects a malformed SCC', () => {
      vi.spyOn(Loader, 'shouldSkipRegime_').mockReturnValue(false);
      vi.spyOn(Loader, 'canonicalSccKey').mockReturnValue(null);
      const info = vi.spyOn(errorManagerInstance, 'info').mockImplementation(() => undefined);
      const temp: unknown[] = [];

      Loader.processAsciiCatalogUnknown_(el(), temp, { sccIndex: {}, cosparIndex: {} });
      expect(info).toHaveBeenCalled();
      expect(temp).toHaveLength(0);
    });

    it('updates an already indexed satellite in place', () => {
      vi.spyOn(Loader, 'shouldSkipRegime_').mockReturnValue(false);
      const known = vi.spyOn(Loader, 'processAsciiCatalogKnown_').mockImplementation(() => undefined);

      Loader.processAsciiCatalogUnknown_(el(), [{}], { sccIndex: { 99001: 0 }, cosparIndex: {} });
      expect(known).toHaveBeenCalledTimes(1);
    });

    it('adds a new external satellite and indexes it', () => {
      vi.spyOn(Loader, 'shouldSkipRegime_').mockReturnValue(false);
      const mgr = { sccIndex: {} as Record<string, number>, cosparIndex: {} as Record<string, number> };
      const temp: { altId?: string }[] = [];

      Loader.processAsciiCatalogUnknown_(el(), temp, mgr);
      expect(temp).toHaveLength(1);
      expect(temp[0].altId).toBe('EXTERNAL_SAT');
      expect(mgr.sccIndex['99001']).toBe(0);
    });

    it('warns when the satellite cannot be built', () => {
      vi.spyOn(Loader, 'shouldSkipRegime_').mockReturnValue(false);
      vi.spyOn(Loader, 'buildAsciiSatInfo_').mockReturnValue({ tle1: 'bad', tle2: 'bad' });
      const warn = vi.spyOn(errorManagerInstance, 'warn').mockImplementation(() => undefined);
      const temp: unknown[] = [];

      Loader.processAsciiCatalogUnknown_(el(), temp, { sccIndex: {}, cosparIndex: {} });
      expect(warn).toHaveBeenCalled();
      expect(temp).toHaveLength(0);
    });
  });

  describe('mergeAndReloadCatalog', () => {
    const wire = () => {
      const orbit = { clearSelectOrbit: vi.fn(), clearHoverOrbit: vi.fn(), clearInViewOrbit: vi.fn(), orbitCache: { clear: vi.fn() }, resetForCatalogSwap: vi.fn() };
      const dots = { resetForCatalogSwap: vi.fn(), initBuffers: vi.fn(), positionData: [1], velocityData: [1], isReady: true };
      const colors = { resetForCatalogSwap: vi.fn(), colorBuffer: {} };
      const selectSat = vi.fn();

      vi.spyOn(ServiceLocator, 'getOrbitManager').mockReturnValue(orbit as never);
      vi.spyOn(ServiceLocator, 'getDotsManager').mockReturnValue(dots as never);
      vi.spyOn(ServiceLocator, 'getColorSchemeManager').mockReturnValue(colors as never);
      vi.spyOn(ServiceLocator, 'getHoverManager').mockReturnValue({ setHoverId: vi.fn() } as never);
      vi.spyOn(ServiceLocator, 'getCatalogManager').mockReturnValue({} as never);
      mockSelection({ selectSat });

      return { orbit, dots, selectSat };
    };

    it('rejects content with no TLEs', async () => {
      wire();
      vi.spyOn(Loader, 'parseTceContent').mockReturnValue([]);
      await expect(CatalogLoader.mergeAndReloadCatalog('x')).rejects.toThrow('No valid TLE data found in file');
    });

    it('rebuilds the catalog from merged TLEs and resets the render state', async () => {
      const w = wire();

      vi.spyOn(Loader, 'parseTceContent').mockReturnValue([{}]);
      vi.spyOn(Loader, 'buildIncomingMap_').mockReturnValue(new Map());
      vi.spyOn(Loader, 'mergeExistingSats_').mockImplementation(() => undefined);
      vi.spyOn(Loader, 'appendUnmatchedSats_').mockImplementation(() => undefined);
      const parse = vi.spyOn(CatalogLoader, 'parse').mockResolvedValue(undefined as never);

      await CatalogLoader.mergeAndReloadCatalog('x');
      expect(w.selectSat).toHaveBeenCalledWith(-1);
      expect(parse).toHaveBeenCalledTimes(1);
      expect(w.dots.initBuffers).toHaveBeenCalled();
      expect(w.dots.isReady).toBe(false);
      expect(w.orbit.resetForCatalogSwap).toHaveBeenCalled();
    });
  });
});
