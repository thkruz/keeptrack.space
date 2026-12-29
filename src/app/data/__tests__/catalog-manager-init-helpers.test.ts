import { CatalogExporter } from '@app/app/data/catalog-exporter';
import { CatalogManager } from '@app/app/data/catalog-manager';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { SatMath } from '@app/engine/math/sat-math';
import { errorManagerInstance } from '@app/engine/utils/errorManager';
import { dotsDouble } from '@test/environment/dots-double';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { vi } from 'vitest';

/*
 * Helpers split out of CatalogManager.initObjects and seedDotPositionOnly_, and the line collectors
 * split out of CatalogExporter.exportTle2Txt / exportTce. Private members are reached through casts.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const make = () => new CatalogManager() as any;

describe('CatalogManager init helpers', () => {
  beforeAll(() => {
    setupStandardEnvironment();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    settingsManager.lowPerf = false;
    settingsManager.isDisableStars = false;
    settingsManager.isDisableSensors = false;
    settingsManager.isDisableLaunchSites = false;
  });

  it('initStars_ loads the stars unless low performance or disabled', () => {
    const m = make();

    settingsManager.lowPerf = false;
    settingsManager.isDisableStars = false;
    m.initStars_();
    expect(m.isStarManagerLoaded).toBe(true);
    expect(m.staticSet.length).toBeGreaterThan(0);

    const off = make();

    settingsManager.isDisableStars = true;
    off.initStars_();
    expect(off.isStarManagerLoaded).toBe(false);
    expect(off.staticSet).toHaveLength(0);
  });

  it('initSensors_ numbers the sensors in the static set, and does nothing when disabled', () => {
    const m = make();

    m.initSensors_();
    expect(m.staticSet.length).toBeGreaterThan(1);
    expect(m.staticSet[0].sensorId).toBe(0);
    expect(m.staticSet[1].sensorId).toBe(1);

    const off = make();

    settingsManager.isDisableSensors = true;
    off.initSensors_();
    expect(off.staticSet).toHaveLength(0);
  });

  it('initLaunchSites_ loads launch sites unless disabled', () => {
    const m = make();

    m.initLaunchSites_();
    expect(m.isLaunchSiteManagerLoaded).toBe(true);

    const off = make();

    settingsManager.isDisableLaunchSites = true;
    off.initLaunchSites_();
    expect(off.isLaunchSiteManagerLoaded).toBe(false);
    expect(off.staticSet).toHaveLength(0);
  });

  it('initFovMarkers_ builds the marker buffer, or reports a missing setting', () => {
    const m = make();
    const saved = settingsManager.maxFieldOfViewMarkers;

    settingsManager.maxFieldOfViewMarkers = 3;
    m.initFovMarkers_();
    expect(m.fieldOfViewSet).toEqual([
      { static: true, marker: true, id: 0 },
      { static: true, marker: true, id: 1 },
      { static: true, marker: true, id: 2 },
    ]);

    const debug = vi.spyOn(errorManagerInstance, 'debug').mockImplementation(() => undefined);

    settingsManager.maxFieldOfViewMarkers = undefined as never;
    m.initFovMarkers_();
    expect(debug).toHaveBeenCalledWith('settingsManager.maxFieldOfViewMarkers missing or broken!');
    settingsManager.maxFieldOfViewMarkers = saved;
  });

  describe('seedDotPositionOnly_', () => {
    const dots = () => dotsDouble({ positionData: new Float32Array(9), velocityData: new Float32Array(9) });

    it('ignores ids that are not satellites', () => {
      const m = make();
      const eci = vi.spyOn(SatMath, 'getEci');

      m.objectCache = [undefined, { isSatellite: () => false }];
      m.seedDotPositionOnly_(0);
      m.seedDotPositionOnly_(1);
      expect(eci).not.toHaveBeenCalled();
    });

    it('writes position and velocity for a satellite away from the origin', () => {
      const m = make();
      const d = dots();

      vi.spyOn(ServiceLocator, 'getDotsManager').mockReturnValue(d as never);
      vi.spyOn(SatMath, 'getEci').mockReturnValue({ position: { x: 1, y: 2, z: 3 }, velocity: { x: 4, y: 5, z: 6 } } as never);
      m.objectCache = [{ isSatellite: () => true }, { isSatellite: () => true }];
      m.seedDotPositionOnly_(1);
      expect(Array.from(d.positionData.slice(3, 6))).toEqual([1, 2, 3]);
      expect(Array.from(d.velocityData.slice(3, 6))).toEqual([4, 5, 6]);
    });

    it('skips a satellite at the origin and tolerates missing velocity data', () => {
      const m = make();
      const d = dots();

      vi.spyOn(ServiceLocator, 'getDotsManager').mockReturnValue(d as never);
      const eci = vi.spyOn(SatMath, 'getEci').mockReturnValue({ position: { x: 0, y: 0, z: 0 }, velocity: { x: 4, y: 5, z: 6 } } as never);

      m.objectCache = [{ isSatellite: () => true }];
      m.seedDotPositionOnly_(0);
      expect(Array.from(d.positionData)).toEqual(new Array(9).fill(0));

      eci.mockReturnValue({ position: { x: 1, y: 1, z: 1 }, velocity: { x: 4, y: 5, z: 6 } } as never);
      (d as { velocityData?: Float32Array }).velocityData = undefined;
      m.seedDotPositionOnly_(0);
      expect(Array.from(d.positionData.slice(0, 3))).toEqual([1, 1, 1]);
    });
  });
});

describe('CatalogExporter line collectors', () => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const Exp = CatalogExporter as any;
  const sat = (over: object) => ({ name: 'SAT', sccNum: '1', tle1: 'L1', tle2: 'L2', country: 'US', ...over });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('collectTle2Lines_ writes two lines per satellite, three with names, skipping missing TLEs and analysts', () => {
    const lines: string[] = [];

    Exp.collectTle2Lines_([sat({}), sat({ tle1: undefined }), sat({ country: 'ANALSAT', name: 'AN' })], lines, 2, true);
    expect(lines).toEqual(['L1', 'L2']);

    const named: string[] = [];

    Exp.collectTle2Lines_([sat({ name: 'ISS' }), sat({ country: 'ANALSAT', name: 'AN' })], named, 3, false);
    expect(named).toEqual(['ISS', 'L1', 'L2', 'AN', 'L1', 'L2']);
  });

  it('collectTle2Lines_ logs the SCC of a placeholder TLE', () => {
    const log = vi.spyOn(errorManagerInstance, 'log').mockImplementation(() => undefined);

    Exp.collectTle2Lines_([sat({ sccNum: '7', tle1: 'NO TLE', tle2: 'NO TLE' })], [], 2, false);
    expect(log).toHaveBeenCalledTimes(2);
    expect(log).toHaveBeenCalledWith('7');
  });

  it('collectTceLines_ keeps only usable TLE pairs', () => {
    const lines: string[] = [];

    Exp.collectTceLines_([sat({}), sat({ tle1: undefined }), sat({ country: 'ANALSAT' }), sat({ tle1: 'NO TLE' }), sat({ tle2: 'NO TLE' })], lines, true);
    expect(lines).toEqual(['L1', 'L2']);

    const all: string[] = [];

    Exp.collectTceLines_([sat({ country: 'ANALSAT' })], all, false);
    expect(all).toEqual(['L1', 'L2']);
  });
});
