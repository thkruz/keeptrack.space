import { CatalogLoader } from '@app/app/data/catalog-loader';
import { PluginRegistry } from '@app/engine/core/plugin-registry';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { EventBus } from '@app/engine/events/event-bus';
import { EventBusEvent } from '@app/engine/events/event-bus-events';
import { errorManagerInstance } from '@app/engine/utils/errorManager';
import { SelectSatManager } from '@app/plugins/select-sat-manager/select-sat-manager';
import { Satellite, TleLine1, TleLine2 } from '@ootk/src/main';
import { defaultSat } from '@test/environment/apiMocks';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;

const Loader = CatalogLoader as Any;

describe('CatalogLoader gates x7', () => {
  beforeEach(() => {
    setupStandardEnvironment();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe('makeDebris', () => {
    const notional = () => new Satellite({ id: 0, name: 'NOTIONAL', tle1: defaultSat.tle1, tle2: defaultSat.tle2 } as Any);
    const meanAnomOf = (sat: Satellite) => Number.parseFloat(sat.tle2.slice(43, 51));

    it('appends a debris satellite with the next catalog id and a small cross section', () => {
      const out: Any[] = [{}, {}];

      Loader.makeDebris(notional(), 10, 900000, out);
      expect(out).toHaveLength(3);
      expect(out[2]).toBeInstanceOf(Satellite);
      expect(out[2].id).toBe(2);
      expect(out[2].sccNum).toBe('900000');
      expect(out[2].rcs).toBeGreaterThanOrEqual(0.01);
      expect(out[2].rcs).toBeLessThan(0.1);
      expect(out[2].name).toBe('NOTIONAL');
    });

    it('labels the very small population and gives it a millimetre cross section', () => {
      const out: Any[] = [];

      Loader.makeDebris(notional(), 10, 1300000, out);
      expect(out[0].name).toBe('NOTIONAL (1mm Notional)');
      expect(out[0].rcs).toBeGreaterThanOrEqual(0.001);
      expect(out[0].rcs).toBeLessThan(0.01);
    });

    it('offsets the mean anomaly and wraps it into 0 to 360', () => {
      const base = meanAnomOf(notional());
      const out: Any[] = [];

      Loader.makeDebris(notional(), 20, 900000, out);
      expect(meanAnomOf(out[0])).toBeCloseTo(base + 20, 3);
      Loader.makeDebris(notional(), 100, 900000, out);
      expect(meanAnomOf(out[1])).toBeCloseTo(base + 100 - 360, 3);
      Loader.makeDebris(notional(), -base - 30, 900000, out);
      expect(meanAnomOf(out[2])).toBeCloseTo(330, 3);
    });

    it('randomises only the right ascension and keeps the other elements', () => {
      const n = notional();
      const out: Any[] = [];

      Loader.makeDebris(n, 0, 900000, out);
      expect(out[0].tle2.slice(0, 17)).toBe(n.tle2.slice(0, 17));
      expect(out[0].tle2.slice(25, 43)).toBe(n.tle2.slice(25, 43));
      expect(out[0].tle2.slice(51)).toBe(n.tle2.slice(51));
      expect(out[0].tle2).toHaveLength(n.tle2.length);
    });
  });

  describe('parseAsciiCsv_', () => {
    const HEADER =
      'OBJECT_NAME,OBJECT_ID,EPOCH,MEAN_MOTION,ECCENTRICITY,INCLINATION,RA_OF_ASC_NODE,ARG_OF_PERICENTER,MEAN_ANOMALY,EPHEMERIS_TYPE,CLASSIFICATION_TYPE,NORAD_CAT_ID,ELEMENT_SET_NO,REV_AT_EPOCH,BSTAR,MEAN_MOTION_DOT,MEAN_MOTION_DDOT';
    const ISS = 'ISS (ZARYA),1998-067A,2024-01-15T12:00:00.000000,15.49,0.0005,51.64,100.0,50.0,310.0,0,U,25544,999,43000,0.0001,0.0001,0';

    it('converts valid rows to element sets keyed by the catalog number', () => {
      const out: Any[] = [];

      Loader.parseAsciiCsv_(`${HEADER}\n${ISS}\n`, out);
      expect(out).toHaveLength(1);
      expect(out[0].ON).toBe('ISS (ZARYA)');
      expect(String(out[0].SCC)).toBe('25544');
      expect(out[0].TLE1.startsWith('1 25544')).toBe(true);
      expect(out[0].TLE2.startsWith('2 25544')).toBe(true);
    });

    it('skips rows without an id or a name', () => {
      const out: Any[] = [];
      const noId = ISS.replace(',25544,', ',,');
      const noName = ISS.replace('ISS (ZARYA)', '');

      Loader.parseAsciiCsv_(`${HEADER}\n${noId}\n${noName}\n`, out);
      expect(out).toHaveLength(0);
    });

    it('logs and skips a row that cannot be converted', () => {
      const info = vi.spyOn(errorManagerInstance, 'info').mockImplementation(() => undefined);
      const out: Any[] = [];

      vi.spyOn(Satellite, 'fromOmm').mockImplementation(() => {
        throw new Error('bad omm');
      });
      Loader.parseAsciiCsv_(`${HEADER}\n${ISS}\n`, out);
      expect(out).toHaveLength(0);
      expect(info).toHaveBeenCalledTimes(1);
      expect(String(info.mock.calls[0][0])).toContain('bad omm');
    });

    it('reports parser errors with the row number and still reads the other rows', () => {
      const info = vi.spyOn(errorManagerInstance, 'info').mockImplementation(() => undefined);
      const out: Any[] = [];

      Loader.parseAsciiCsv_(`${HEADER}\n${ISS},extra,columns\n${ISS}\n`, out);
      expect(info.mock.calls.some((c) => String(c[0]).includes('External CSV parse reported'))).toBe(true);
      expect(info.mock.calls.some((c) => String(c[0]).includes('at row'))).toBe(true);
      expect(out.length).toBeGreaterThan(0);
    });
  });

  describe('processAsciiCatalogKnown_', () => {
    const element = (over: Record<string, unknown> = {}) => ({ SCC: '25544', ON: 'NEW NAME', TLE1: defaultSat.tle1 as TleLine1, TLE2: defaultSat.tle2 as TleLine2, ...over });
    const makeCatalog = (index: Record<string, number>) => ({ sccIndex: index }) as Any;
    const makeSlot = () => new Satellite({ id: 0, name: 'OLD', tle1: defaultSat.tle1, tle2: defaultSat.tle2 } as Any);

    beforeEach(() => {
      (globalThis as Any).settingsManager.dataSources.externalTLEs = 'https://example.invalid/data/ext.txt';
    });

    it('updates an existing slot in place with the external name and element set', () => {
      const slots: Any[] = [makeSlot()];
      const newTle2 = defaultSat.tle2.replace('15.48839820', '15.50000000') as TleLine2;

      Loader.processAsciiCatalogKnown_(makeCatalog({ 25544: 0 }), element({ TLE2: newTle2 }), slots);
      expect(slots).toHaveLength(1);
      expect(slots[0]).toBeInstanceOf(Satellite);
      expect(slots[0].name).toBe('NEW NAME');
      expect(slots[0].tle2).toBe(newTle2);
      expect(slots[0].altId).toBe('EXTERNAL_SAT');
    });

    it('takes the source from the external TLE host, or marks the known celestrak mirror', () => {
      const slots: Any[] = [makeSlot()];

      Loader.processAsciiCatalogKnown_(makeCatalog({ 25544: 0 }), element(), slots);
      expect(slots[0].source).toBe('example.invalid');

      const slots2: Any[] = [makeSlot()];

      (globalThis as Any).settingsManager.dataSources.externalTLEs = 'https://storage.keeptrack.space/data/celestrak.txt';
      Loader.processAsciiCatalogKnown_(makeCatalog({ 25544: 0 }), element(), slots2);
      expect(slots2[0].source).toBe('celestrak');
    });

    it('keeps the old name when the element has none', () => {
      const slots: Any[] = [makeSlot()];

      Loader.processAsciiCatalogKnown_(makeCatalog({ 25544: 0 }), element({ ON: undefined }), slots);
      expect(slots[0].name).toBe('OLD');
    });

    it('hands a malformed catalog number to the unknown path', () => {
      const unknown = vi.spyOn(Loader, 'processAsciiCatalogUnknown_').mockImplementation(() => undefined);

      vi.spyOn(Loader, 'canonicalSccKey').mockReturnValue(null);
      Loader.processAsciiCatalogKnown_(makeCatalog({}), element({ SCC: '!!' }), []);
      expect(unknown).toHaveBeenCalledTimes(1);
    });

    it('hands a number with no slot to the unknown path', () => {
      const unknown = vi.spyOn(Loader, 'processAsciiCatalogUnknown_').mockImplementation(() => undefined);

      Loader.processAsciiCatalogKnown_(makeCatalog({}), element(), []);
      expect(unknown).toHaveBeenCalledTimes(1);
      Loader.processAsciiCatalogKnown_(makeCatalog({ 25544: 3 }), element(), [makeSlot()]);
      expect(unknown).toHaveBeenCalledTimes(2);
    });

    it('warns and keeps the old slot when the new element set cannot be built', () => {
      const warn = vi.spyOn(errorManagerInstance, 'warn').mockImplementation(() => undefined);
      const slot = makeSlot();
      const slots: Any[] = [slot];

      vi.spyOn(Loader, 'applyConfidence_').mockImplementation(() => {
        throw new Error('bad');
      });
      expect(() => Loader.processAsciiCatalogKnown_(makeCatalog({ 25544: 0 }), element(), slots)).toThrow();
      warn.mockClear();

      Loader.applyConfidence_.mockReturnValue('not a tle');
      Loader.processAsciiCatalogKnown_(makeCatalog({ 25544: 0 }), element(), slots);
      expect(warn).toHaveBeenCalledTimes(1);
      expect(slots[0]).toBe(slot);
    });
  });

  describe('reloadCatalogFromData', () => {
    const orbit = {
      clearSelectOrbit: vi.fn(),
      clearHoverOrbit: vi.fn(),
      clearInViewOrbit: vi.fn(),
      orbitCache: { clear: vi.fn() },
      resetForCatalogSwap: vi.fn(),
    };
    const hover = { setHoverId: vi.fn() };
    const dots: Any = { resetForCatalogSwap: vi.fn(), initBuffers: vi.fn(), positionData: new Float32Array(1), velocityData: new Float32Array(1), isReady: true };
    const colors = { resetForCatalogSwap: vi.fn(), colorBuffer: new Float32Array(1) };
    const selectSat = { selectSat: vi.fn() };
    let parse: ReturnType<typeof vi.spyOn>;

    beforeEach(() => {
      for (const m of [
        orbit.clearSelectOrbit,
        orbit.clearHoverOrbit,
        orbit.clearInViewOrbit,
        orbit.orbitCache.clear,
        orbit.resetForCatalogSwap,
        hover.setHoverId,
        dots.resetForCatalogSwap,
        dots.initBuffers,
        colors.resetForCatalogSwap,
        selectSat.selectSat,
      ]) {
        m.mockReset();
      }
      dots.isReady = true;
      dots.positionData = new Float32Array(1);
      vi.spyOn(ServiceLocator, 'getOrbitManager').mockReturnValue(orbit as Any);
      vi.spyOn(ServiceLocator, 'getHoverManager').mockReturnValue(hover as Any);
      vi.spyOn(ServiceLocator, 'getDotsManager').mockReturnValue(dots);
      vi.spyOn(ServiceLocator, 'getColorSchemeManager').mockReturnValue(colors as Any);
      vi.spyOn(PluginRegistry, 'getPlugin').mockImplementation(((cls: unknown) => (cls === SelectSatManager ? selectSat : null)) as Any);
      parse = vi.spyOn(CatalogLoader, 'parse').mockResolvedValue(undefined as Any);
    });

    it('clears the selection, orbits and buffers, then parses the new data', async () => {
      const data = [{ sccNum: '1' }] as Any;

      (globalThis as Any).settingsManager.catalogReferenceTime = 123;
      await CatalogLoader.reloadCatalogFromData(data);
      expect(selectSat.selectSat).toHaveBeenCalledWith(-1);
      expect(orbit.clearSelectOrbit).toHaveBeenCalledWith(false);
      expect(orbit.clearSelectOrbit).toHaveBeenCalledWith(true);
      expect(orbit.orbitCache.clear).toHaveBeenCalledTimes(1);
      expect(hover.setHoverId).toHaveBeenCalledWith(-1);
      expect(dots.resetForCatalogSwap).toHaveBeenCalledTimes(1);
      expect(colors.resetForCatalogSwap).toHaveBeenCalledTimes(1);
      expect(parse).toHaveBeenCalledWith({ keepTrackTle: data });
      expect(dots.initBuffers).toHaveBeenCalledWith(colors.colorBuffer);
      expect(orbit.resetForCatalogSwap).toHaveBeenCalledTimes(1);
      expect(dots.positionData).toBeNull();
      expect(dots.isReady).toBe(false);
      expect((globalThis as Any).settingsManager.catalogReferenceTime).toBeNull();
      expect((globalThis as Any).settingsManager.cruncherReady).toBe(false);
    });

    it('passes Vimpel objects through to the parser as a promise', async () => {
      const vimpel = [{ id: 1 }] as Any;

      await CatalogLoader.reloadCatalogFromData([], vimpel);
      const arg = parse.mock.calls[0][0] as Any;

      expect(arg.keepTrackTle).toEqual([]);
      await expect(arg.vimpelCatalog).resolves.toBe(vimpel);
    });

    it('skips the selection reset when there is no select-sat plugin', async () => {
      (PluginRegistry.getPlugin as Any).mockReturnValue(null);
      await CatalogLoader.reloadCatalogFromData([]);
      expect(selectSat.selectSat).not.toHaveBeenCalled();
      expect(parse).toHaveBeenCalledTimes(1);
    });

    it('announces the reload once, when the cruncher is ready', async () => {
      const bus = EventBus.getInstance();
      const reloaded = vi.fn();

      bus.on(EventBusEvent.catalogReloaded, reloaded);
      await CatalogLoader.reloadCatalogFromData([]);
      expect(reloaded).not.toHaveBeenCalled();
      bus.emit(EventBusEvent.onCruncherReady);
      expect(reloaded).toHaveBeenCalledTimes(1);
      bus.emit(EventBusEvent.onCruncherReady);
      expect(reloaded).toHaveBeenCalledTimes(1);
    });

    it('rethrows a parse failure without announcing a reload', async () => {
      const reloaded = vi.fn();

      EventBus.getInstance().on(EventBusEvent.catalogReloaded, reloaded);
      parse.mockRejectedValue(new Error('parse failed'));
      await expect(CatalogLoader.reloadCatalogFromData([])).rejects.toThrow('parse failed');
      EventBus.getInstance().emit(EventBusEvent.onCruncherReady);
      expect(reloaded).not.toHaveBeenCalled();
      expect(dots.initBuffers).not.toHaveBeenCalled();
    });
  });
});
