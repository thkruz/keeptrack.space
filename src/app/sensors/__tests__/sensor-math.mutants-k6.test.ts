import { sensors } from '@app/app/data/catalogs/sensors';
import { SensorMath } from '@app/app/sensors/sensor-math';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { SatMath, SunStatus } from '@app/engine/math/sat-math';
import { DetailedSensor } from '@app/engine/sensors/DetailedSensor';
import { Degrees, Kilometers, Satellite, SpaceObjectType, TAU, TemeVec3 } from '@ootk/src/main';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { vi } from 'vitest';

/*
 * Pass search (nextNpasses, nextpass, nextpassList) and lighting guards of SensorMath.
 * The look angles are synthetic: SatMath.getRae returns an elevation that is 20 deg inside given in-view windows
 * (seconds after T0) and 0 deg outside, against a sensor whose elevation floor is 5 deg. Every expected time is
 * the first whole second of a window, derived from the window by hand.
 */

const T0 = Date.UTC(2026, 0, 1, 0, 0, 0);
/** A 90 minute orbit: mean motion in rad/min is TAU / 90, so the search jumps 0.75 * 90 min = 4050 s after a pass. */
const NINETY_MIN_NO = TAU / 90;

type Window = [number, number];

const fakeSat = { satrec: { no: NINETY_MIN_NO } } as unknown as Satellite;

const makeSensor = (id: string): DetailedSensor =>
  ({
    id,
    minAz: 0,
    maxAz: 360,
    minEl: 5,
    maxEl: 90,
    minRng: 0,
    maxRng: 1e6,
  }) as unknown as DetailedSensor;

/** Windows per sensor id; an array applies to every sensor. */
const installWindows = (windows: Window[] | Record<string, Window[]>) => {
  vi.spyOn(SatMath, 'getRae').mockImplementation((now: Date, _satrec: unknown, sensor: DetailedSensor) => {
    const list = Array.isArray(windows) ? windows : (windows[sensor.id as unknown as string] ?? []);
    const sec = (now.getTime() - T0) / 1000;
    const inside = list.some(([a, b]) => sec >= a && sec <= b);

    return { az: 180 as Degrees, el: (inside ? 20 : 0) as Degrees, rng: 1000 as Kilometers };
  });
};

const secOf = (date: Date) => (date.getTime() - T0) / 1000;

describe('SensorMath pass search', () => {
  beforeEach(() => {
    setupStandardEnvironment([]);
    vi.spyOn(ServiceLocator, 'getTimeManager').mockReturnValue({ getOffsetTimeObj: (ms: number) => new Date(T0 + ms) } as never);
    vi.spyOn(ServiceLocator, 'getSensorManager').mockReturnValue({ verifySensors: (s: DetailedSensor[]) => s } as never);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe('rise refinement', () => {
    it('reports the first whole second in view, not the coarse sample that found it', () => {
      // Samples at 0, 30, 60, 90 are out; 120 is in. The rise is at 100.340 s, so the pass starts at 101 s.
      installWindows([[100.34, 400]]);

      expect(SensorMath.nextNpasses(fakeSat, [makeSensor('a')], 2, 30, 1).map(secOf)).toStrictEqual([101]);
    });

    it('reports the search start for a pass already under way at that start', () => {
      // In view from -10 s: the first sample (0 s) is in view and the step before it is out of view.
      installWindows([[-10, 400]]);

      expect(SensorMath.nextNpasses(fakeSat, [makeSensor('a')], 2, 30, 1).map(secOf)).toStrictEqual([0]);
    });

    it('does not refine back when the sample before the first one found was already in view (after a jump)', () => {
      // Pass 1 starts at 101 s, first sampled at 120 s. The search jumps 4050 s to 4170 s, and its next sample is 4200 s.
      // Pass 2 began at 4150 s, so the unsampled 4170 s is in view and the sample 4200 s is reported as is.
      installWindows([
        [100.34, 400],
        [4150, 4600],
      ]);

      expect(SensorMath.nextNpasses(fakeSat, [makeSensor('a')], 2, 30, 2).map(secOf)).toStrictEqual([101, 4200]);
    });

    it('refines a second pass found after the jump to its own first whole second', () => {
      installWindows([
        [100.34, 400],
        [4180.5, 4600],
      ]);

      expect(SensorMath.nextNpasses(fakeSat, [makeSensor('a')], 2, 30, 2).map(secOf)).toStrictEqual([101, 4181]);
    });
  });

  describe('nextNpasses', () => {
    it('skips about three quarters of an orbit after a pass instead of listing the same pass twice', () => {
      installWindows([
        [100.34, 400],
        [4180.5, 4600],
        [8260.5, 8700],
      ]);

      // Orbit 90 min: jump 4050 s. 120 -> 4170 (+30) -> 4200 (second pass) -> 8250 (+30) -> 8280 (third pass, rise at 8260.5 s)
      expect(SensorMath.nextNpasses(fakeSat, [makeSensor('a')], 2, 30, 3).map(secOf)).toStrictEqual([101, 4181, 8261]);
    });

    it('stops at the requested number of passes', () => {
      installWindows([
        [100.34, 400],
        [4180.5, 4600],
        [8260.5, 8700],
      ]);

      expect(SensorMath.nextNpasses(fakeSat, [makeSensor('a')], 2, 30, 1).map(secOf)).toStrictEqual([101]);
      expect(SensorMath.nextNpasses(fakeSat, [makeSensor('a')], 2, 30, 2).map(secOf)).toStrictEqual([101, 4181]);
    });

    it('returns an empty list when nothing is in view', () => {
      installWindows([]);

      expect(SensorMath.nextNpasses(fakeSat, [makeSensor('a')], 2, 30, 3)).toStrictEqual([]);
    });

    it('searches 2 days for 1 pass when those are left out', () => {
      // 1.5 days out: found by the 2 day default; the window at 2.5 days is beyond it and the count is 1.
      installWindows([
        [1.5 * 86400, 1.5 * 86400 + 600],
        [2.5 * 86400, 2.5 * 86400 + 600],
      ]);

      expect(SensorMath.nextNpasses(fakeSat, [makeSensor('a')], 0, 30, 0).map(secOf)).toStrictEqual([1.5 * 86400]);
    });

    it('uses the 30 s step when none is given: a 10 s pass between two samples is missed', () => {
      installWindows([[3605, 3615]]);

      expect(SensorMath.nextNpasses(fakeSat, [makeSensor('a')], 1, 0, 1)).toStrictEqual([]);
      expect(SensorMath.nextNpasses(fakeSat, [makeSensor('a')], 1, 5, 1).map(secOf)).toStrictEqual([3605]);
    });

    it('honours an explicit search length of 1 day', () => {
      installWindows([[1.5 * 86400, 1.5 * 86400 + 600]]);

      expect(SensorMath.nextNpasses(fakeSat, [makeSensor('a')], 1, 30, 1)).toStrictEqual([]);
      expect(SensorMath.nextNpasses(fakeSat, [makeSensor('a')], 2, 30, 1).map(secOf)).toStrictEqual([1.5 * 86400]);
    });

    it('honours an explicit pass count above 1', () => {
      installWindows([
        [100.34, 400],
        [4180.5, 4600],
      ]);

      expect(SensorMath.nextNpasses(fakeSat, [makeSensor('a')], 2, 30, 5).map(secOf)).toStrictEqual([101, 4181]);
    });

    it('does not look past the search length for a pass', () => {
      installWindows([[1.9 * 86400, 1.9 * 86400 + 600]]);

      expect(SensorMath.nextNpasses(fakeSat, [makeSensor('a')], 1, 30, 1)).toStrictEqual([]);
    });
  });

  describe('search window end and look-angle toasts', () => {
    it('does not sample at the exact end of the search window (the loop is half open)', () => {
      // 2 days = 172800 s is a multiple of the 30 s step; an object in view only at that very instant is outside the window
      installWindows([[2 * 86400, 2 * 86400 + 10]]);

      expect(SensorMath.nextNpasses(fakeSat, [makeSensor('a')], 2, 30, 1)).toStrictEqual([]);
      expect(SensorMath.nextpass(fakeSat, [makeSensor('a')], 2, 30)).toBe('No Passes in 2 Days');
    });

    it('asks for look angles without toasts on every sample and refinement step', () => {
      installWindows([[100.34, 400]]);
      SensorMath.nextNpasses(fakeSat, [makeSensor('a')], 1, 30, 1);
      SensorMath.nextpass(fakeSat, [makeSensor('a')], 1, 30);

      const calls = vi.mocked(SatMath.getRae).mock.calls;

      expect(calls.length).toBeGreaterThan(10);
      expect(calls.every((call) => call[3] === true)).toBe(true);
    });
  });

  describe('nextpass', () => {
    it('formats the earliest pass start as a UTC date and time', () => {
      installWindows([[100.34, 400]]);

      expect(SensorMath.nextpass(fakeSat, [makeSensor('a')], 2, 30)).toBe('2026-01-01 00:01:41');
    });

    it('formats in UTC whatever the machine time zone', () => {
      // A machine 7 hours off UTC: the local-time getters read other values, the UTC getters are untouched.
      vi.spyOn(Date.prototype, 'getHours').mockReturnValue(7);
      vi.spyOn(Date.prototype, 'getMinutes').mockReturnValue(33);
      installWindows([[100.34, 400]]);

      expect(SensorMath.nextpass(fakeSat, [makeSensor('a')], 2, 30)).toBe('2026-01-01 00:01:41');
    });

    it('takes the earliest pass over several sensors, whatever their order', () => {
      installWindows({ late: [[2000.5, 2600]], early: [[500.2, 900]] });

      expect(SensorMath.nextpass(fakeSat, [makeSensor('late'), makeSensor('early')], 2, 30)).toBe('2026-01-01 00:08:21');
      expect(SensorMath.nextpass(fakeSat, [makeSensor('early'), makeSensor('late')], 2, 30)).toBe('2026-01-01 00:08:21');
    });

    it('takes the earliest of three sensors given in descending order of pass time', () => {
      installWindows({ c: [[3000.5, 3600]], b: [[2000.5, 2600]], a: [[1000.5, 1500]] });

      expect(SensorMath.nextpass(fakeSat, [makeSensor('c'), makeSensor('b'), makeSensor('a')], 2, 30)).toBe('2026-01-01 00:16:41');
    });

    it('reports only the first pass of a sensor, with its own refined start', () => {
      installWindows([
        [100.34, 400],
        [4180.5, 4600],
      ]);
      expect(SensorMath.nextpass(fakeSat, [makeSensor('a')], 2, 30)).toBe('2026-01-01 00:01:41');
    });

    it('says no passes when nothing is in view, naming the search length in days', () => {
      installWindows([]);

      expect(SensorMath.nextpass(fakeSat, [makeSensor('a')], 3, 3600)).toBe('No Passes in 3 Days');
    });

    it('defaults to 2 days and a 30 s step', () => {
      installWindows([]);
      expect(SensorMath.nextpass(fakeSat, [makeSensor('a')])).toBe('No Passes in 2 Days');

      // 1.5 days out: only found with the 2 day default
      installWindows([[1.5 * 86400 + 0.5, 1.5 * 86400 + 600]]);
      expect(SensorMath.nextpass(fakeSat, [makeSensor('a')])).toBe('2026-01-02 12:00:01');

      // A 10 s pass between two 30 s samples is missed with the default step but seen with a 5 s step
      installWindows([[3605, 3615]]);
      expect(SensorMath.nextpass(fakeSat, [makeSensor('a')])).toBe('No Passes in 2 Days');
      expect(SensorMath.nextpass(fakeSat, [makeSensor('a')], 2, 5)).toBe('2026-01-01 01:00:05');
    });

    it('honours an explicit search length and step', () => {
      installWindows([[1.5 * 86400 + 0.5, 1.5 * 86400 + 600]]);

      expect(SensorMath.nextpass(fakeSat, [makeSensor('a')], 1, 30)).toBe('No Passes in 1 Days');
      installWindows([[3605, 3615]]);
      expect(SensorMath.nextpass(fakeSat, [makeSensor('a')], 2, 30)).toBe('No Passes in 2 Days');
    });

    it('does not look past the search length', () => {
      installWindows([[1.9 * 86400, 1.9 * 86400 + 600]]);

      expect(SensorMath.nextpass(fakeSat, [makeSensor('a')], 1, 30)).toBe('No Passes in 1 Days');
    });
  });

  describe('nextpassList', () => {
    const satA = { satrec: { no: NINETY_MIN_NO }, id: 'A' } as unknown as Satellite;
    const satB = { satrec: { no: NINETY_MIN_NO }, id: 'B' } as unknown as Satellite;
    let savedCount: number;

    beforeEach(() => {
      savedCount = settingsManager.nextNPassesCount;
    });

    afterEach(() => {
      settingsManager.nextNPassesCount = savedCount;
    });

    it('pairs every satellite with its pass times, in satellite order', () => {
      settingsManager.nextNPassesCount = 2;
      installWindows([
        [100.34, 400],
        [4180.5, 4600],
        [8260.5, 8700],
      ]);

      const list = SensorMath.nextpassList([satA, satB], [makeSensor('a')], 30, 1);

      expect(list.map((p) => [(p.sat as unknown as { id: string }).id, secOf(p.time)])).toStrictEqual([
        ['A', 101],
        ['A', 4181],
        ['B', 101],
        ['B', 4181],
      ]);
    });

    it('is empty for no satellites and for satellites that never pass', () => {
      installWindows([]);

      expect(SensorMath.nextpassList([], [makeSensor('a')], 30, 1)).toStrictEqual([]);
      expect(SensorMath.nextpassList([satA], [makeSensor('a')], 30, 1)).toStrictEqual([]);
    });

    it('defaults to a 30 s step and 7 days', () => {
      settingsManager.nextNPassesCount = 1;
      // 10 s pass between 30 s samples at 3 days: missed by the default step, seen with 5 s
      installWindows([[3 * 86400 + 5, 3 * 86400 + 15]]);

      expect(SensorMath.nextpassList([satA], [makeSensor('a')])).toStrictEqual([]);
      expect(SensorMath.nextpassList([satA], [makeSensor('a')], 5).map((p) => secOf(p.time))).toStrictEqual([3 * 86400 + 5]);

      // Within the 7 day default, wide window at 6 days; not within an explicit 1 day
      installWindows([[6 * 86400 + 0.5, 6 * 86400 + 900]]);
      expect(SensorMath.nextpassList([satA], [makeSensor('a')]).map((p) => secOf(p.time))).toStrictEqual([6 * 86400 + 1]);
      expect(SensorMath.nextpassList([satA], [makeSensor('a')], 30, 1)).toStrictEqual([]);
    });
  });
});

describe('SensorMath.isOpticalSensor with no sensor', () => {
  it('is false for undefined', () => {
    expect(SensorMath.isOpticalSensor(undefined)).toBe(false);
  });

  it('is true for optical and observer, false for radar types', () => {
    expect(SensorMath.isOpticalSensor({ type: SpaceObjectType.OPTICAL } as DetailedSensor)).toBe(true);
    expect(SensorMath.isOpticalSensor({ type: SpaceObjectType.OBSERVER } as DetailedSensor)).toBe(true);
    expect(SensorMath.isOpticalSensor({ type: SpaceObjectType.PHASED_ARRAY_RADAR } as DetailedSensor)).toBe(false);
  });
});

describe('SensorMath.getLightingState guards', () => {
  const NIGHT = new Date('2026-10-27T12:00:00Z');
  const site = () => Object.assign(Object.create(Object.getPrototypeOf(sensors.GEODDSSOC)), sensors.GEODDSSOC) as DetailedSensor;
  const v = (x: number, y: number, z: number) => ({ x, y, z }) as unknown as TemeVec3;

  beforeEach(() => {
    setupStandardEnvironment([]);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('has no sunlit state without a satellite position', () => {
    expect(SensorMath.getLightingState(null, site(), NIGHT).sunlit).toBeNull();
    expect(SensorMath.getLightingState(undefined, site(), NIGHT).sunlit).toBeNull();
  });

  it('has no sunlit state for the zero vector (no position yet)', () => {
    expect(SensorMath.getLightingState(v(0, 0, 0), site(), NIGHT).sunlit).toBeNull();
  });

  it.each([
    ['x only', v(7000, 0, 0)],
    ['y only', v(0, 7000, 0)],
    ['z only', v(0, 0, 7000)],
    ['x and y', v(7000, 7000, 0)],
    ['x and z', v(7000, 0, 7000)],
    ['y and z', v(0, 7000, 7000)],
  ])('computes the sunlit state for a real position with a zero component (%s)', (_name, pos) => {
    expect(typeof SensorMath.getLightingState(pos, site(), NIGHT).sunlit).toBe('boolean');
  });

  it('reports unknown (null), not sunlit, when the sun status is unknown', () => {
    vi.spyOn(SatMath, 'calculateIsInSun').mockReturnValue(SunStatus.UNKNOWN);

    expect(SensorMath.getLightingState(v(7000, 0, 0), site(), NIGHT).sunlit).toBeNull();
  });

  it('counts the penumbra as sunlit and only the umbra as eclipsed', () => {
    const spy = vi.spyOn(SatMath, 'calculateIsInSun');

    spy.mockReturnValue(SunStatus.PENUMBRAL);
    expect(SensorMath.getLightingState(v(7000, 0, 0), site(), NIGHT).sunlit).toBe(true);
    spy.mockReturnValue(SunStatus.UMBRAL);
    expect(SensorMath.getLightingState(v(7000, 0, 0), site(), NIGHT).sunlit).toBe(false);
    spy.mockReturnValue(SunStatus.SUN);
    expect(SensorMath.getLightingState(v(7000, 0, 0), site(), NIGHT).sunlit).toBe(true);
  });

  it('has no site-dark state when the Sun elevation cannot be computed', () => {
    vi.spyOn(SatMath, 'calculateGroundSiteSunElevation').mockReturnValue(null);

    const state = SensorMath.getLightingState(v(7000, 0, 0), site(), NIGHT);

    expect(state.siteDark).toBeNull();
    expect(state.sunElDeg).toBeNull();
  });
});
