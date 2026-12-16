import { ServiceLocator } from '@app/engine/core/service-locator';
import { DotsManager } from '@app/engine/rendering/dots-manager';
import { llaDegToEciWgs84 } from '@app/engine/utils/transforms';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { vi } from 'vitest';

type FakeMissile = {
  active: boolean;
  altList: number[];
  latList: number[];
  lonList: number[];
  startTime: number;
  isVisibleNow: () => boolean;
};

describe('DotsManager.interpolatePositionsOfMissiles_', () => {
  const CURRENT_GMST = 1;
  const CRUNCHER_GMST = 0.25;
  const NOW_MS = 10_000_000;
  let dots: DotsManager;
  let catalog: { missileSats: number | null; missileSet: unknown[]; objectCache: unknown[] };

  const run = () => (dots as unknown as { interpolatePositionsOfMissiles_: () => void }).interpolatePositionsOfMissiles_();
  const missile = (over: Partial<FakeMissile> = {}): FakeMissile => ({
    active: true,
    altList: [0, 500, 1000],
    latList: [10, 20, 30],
    lonList: [40, 50, 60],
    startTime: NOW_MS - 500,
    isVisibleNow: () => true,
    ...over,
  });
  const toEci = (m: FakeMissile, idx: number, gmst: number) => llaDegToEciWgs84(m.latList[idx], m.lonList[idx], m.altList[idx], gmst as never);
  const lerp = (a: number, b: number, f: number) => a + (b - a) * f;
  // Slot 3 holds missile 0 and slot 4 missile 1: the reservation is the block ending at missileSats.
  const setMissiles = (...ms: FakeMissile[]) => {
    catalog.missileSet = ms.map(() => ({}));
    catalog.missileSats = 3 + ms.length;
    catalog.objectCache = [null, null, null, ...ms];
  };

  beforeEach(() => {
    setupStandardEnvironment();
    dots = new DotsManager();
    dots.cruncherGmst = CRUNCHER_GMST;
    dots.positionData = new Float32Array(15).fill(-1);
    catalog = { missileSats: null, missileSet: [], objectCache: [] };
    vi.spyOn(ServiceLocator, 'getCatalogManager').mockImplementation(() => catalog as never);
    vi.spyOn(ServiceLocator, 'getTimeManager').mockImplementation(() => ({ simulationTimeObj: new Date(NOW_MS), gmst: CURRENT_GMST }) as never);
  });

  afterEach(() => vi.restoreAllMocks());

  it('does nothing before position data exists', () => {
    const m = missile();

    setMissiles(m);
    (dots as unknown as { positionData: unknown }).positionData = null;

    run();

    expect(dots.positionData).toBeNull();
  });

  it('does nothing when the catalog has no missile reservation', () => {
    catalog.missileSats = null;
    run();

    expect(Array.from(dots.positionData)).toEqual(new Array(15).fill(-1));
  });

  it('does nothing when the missile set is empty', () => {
    catalog.missileSats = 3;
    catalog.missileSet = [];
    run();

    expect(Array.from(dots.positionData)).toEqual(new Array(15).fill(-1));
  });

  it('interpolates between the bracketing samples in the current frame above the ground band', () => {
    // Samples 1 and 2 are at 500 km and 1000 km, well above the 6421 km shader band.
    const m = missile({ altList: [500, 500, 1000], startTime: NOW_MS - 1500 });

    setMissiles(m);
    run();

    const v0 = toEci(m, 1, CURRENT_GMST);
    const v1 = toEci(m, 2, CURRENT_GMST);

    expect(dots.positionData[9]).toBeCloseTo(lerp(v0.x, v1.x, 0.5), 0);
    expect(dots.positionData[10]).toBeCloseTo(lerp(v0.y, v1.y, 0.5), 0);
    expect(dots.positionData[11]).toBeCloseTo(lerp(v0.z, v1.z, 0.5), 0);
    // Slots outside the missile block are untouched.
    expect(dots.positionData[0]).toBe(-1);
  });

  it('expresses a low-altitude position in the cruncher frame', () => {
    const m = missile({ altList: [0, 0, 0], startTime: NOW_MS - 500 });

    setMissiles(m);
    run();

    const v0 = toEci(m, 0, CRUNCHER_GMST);
    const v1 = toEci(m, 1, CRUNCHER_GMST);
    const current = toEci(m, 0, CURRENT_GMST);

    expect(dots.positionData[9]).toBeCloseTo(lerp(v0.x, v1.x, 0.5), 0);
    expect(dots.positionData[10]).toBeCloseTo(lerp(v0.y, v1.y, 0.5), 0);
    expect(dots.positionData[11]).toBeCloseTo(lerp(v0.z, v1.z, 0.5), 0);
    expect(Math.abs(dots.positionData[9] - current.x)).toBeGreaterThan(100);
  });

  it('falls back to the current GMST when the cruncher GMST is unset', () => {
    const m = missile({ altList: [0, 0, 0] });

    setMissiles(m);
    dots.cruncherGmst = undefined as never;
    run();

    const v0 = toEci(m, 0, CURRENT_GMST);
    const v1 = toEci(m, 1, CURRENT_GMST);

    expect(dots.positionData[9]).toBeCloseTo(lerp(v0.x, v1.x, 0.5), 0);
  });

  it('clamps to the last sample once the flight is over', () => {
    const m = missile({ altList: [500, 500, 500], startTime: NOW_MS - 60_000 });

    setMissiles(m);
    run();

    const end = toEci(m, 2, CURRENT_GMST);

    expect(dots.positionData[9]).toBeCloseTo(end.x, 0);
    expect(dots.positionData[10]).toBeCloseTo(end.y, 0);
    expect(dots.positionData[11]).toBeCloseTo(end.z, 0);
  });

  it('holds the first sample before launch', () => {
    const m = missile({ altList: [500, 500, 500], startTime: NOW_MS + 60_000 });

    setMissiles(m);
    run();

    const start = toEci(m, 0, CURRENT_GMST);

    expect(dots.positionData[9]).toBeCloseTo(start.x, 0);
    expect(dots.positionData[10]).toBeCloseTo(start.y, 0);
  });

  it('handles a single-sample trajectory', () => {
    const m = missile({ altList: [500], latList: [10], lonList: [40], startTime: NOW_MS });

    setMissiles(m);
    run();

    const only = toEci(m, 0, CURRENT_GMST);

    expect(dots.positionData[9]).toBeCloseTo(only.x, 0);
    expect(dots.positionData[11]).toBeCloseTo(only.z, 0);
  });

  it('skips inactive missiles and missiles with no trajectory', () => {
    setMissiles(missile({ active: false }), missile({ altList: [] }));
    run();

    expect(Array.from(dots.positionData)).toEqual(new Array(15).fill(-1));
  });

  it('parks a MIRV child at the origin until it separates', () => {
    setMissiles(missile({ isVisibleNow: () => false, altList: [500, 500, 500] }), missile({ altList: [500, 500, 500] }));
    run();

    expect(Array.from(dots.positionData.slice(9, 12))).toEqual([0, 0, 0]);
    expect(Math.hypot(dots.positionData[12], dots.positionData[13], dots.positionData[14])).toBeGreaterThan(6000);
  });
});
