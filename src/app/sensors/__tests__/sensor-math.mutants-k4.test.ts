import { SensorMath, TearrType } from '@app/app/sensors/sensor-math';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { SatMath } from '@app/engine/math/sat-math';
import { DetailedSensor } from '@app/engine/sensors/DetailedSensor';
import { errorManagerInstance } from '@app/engine/utils/errorManager';
import { Degrees, Kilometers, Satellite, SatelliteRecord, Sensor, Sgp4, SpaceObjectType, TemeVec3 } from '@ootk/src/main';
import { defaultSat } from '@test/environment/apiMocks';
import { vi } from 'vitest';

/*
 * Mutation-kill tests (package K4) for the look angle, mask and visibility half of sensor-math.ts.
 *
 * Analytic overhead pass used for the getTearData rows (same one as sensor-math-mask.test.ts):
 *   el(t) = 50 sin(pi t / 600) degrees, az(t) = 0.3 t degrees, t in [0, 600] s, sensor minEl 10.
 * Hand-derived: el = 10 when sin(pi t / 600) = 0.2, so t = 600 asin(0.2) / pi = 38.457 s (rise) and
 * t = 561.543 s (set); the peak is at t = 300 s with el = 50.
 * Pass edges are reported on whole UTC seconds: the rise on the first in-view second (39 s), the set on the
 * last in-view second (561 s).
 */
const BASE_MS = Date.UTC(2025, 0, 1);
const at = (sec: number) => new Date(BASE_MS + sec * 1000);

const sensor = new DetailedSensor({
  objName: 'K4-SENSOR',
  lat: 0 as Degrees,
  lon: 0 as Degrees,
  alt: 0 as Kilometers,
  type: SpaceObjectType.OPTICAL,
  minAz: 0 as Degrees,
  maxAz: 360 as Degrees,
  minEl: 10 as Degrees,
  maxEl: 90 as Degrees,
  minRng: 0 as Kilometers,
  maxRng: 50000 as Kilometers,
});

const satrec = {} as SatelliteRecord;

type Rae = { az: Degrees | null; el: Degrees | null; rng: Kilometers | null };
const rae = (az: number | null, el: number | null, rng: number | null = 1000): Rae => ({ az: az as Degrees | null, el: el as Degrees | null, rng: rng as Kilometers | null });

const mockPass = () =>
  vi.spyOn(SatMath, 'getRae').mockImplementation((date: Date) => {
    const t = (date.getTime() - BASE_MS) / 1000;

    if (t < 0 || t > 600) {
      return rae(0, -10, 3000);
    }

    return rae(0.3 * t, 50 * Math.sin((Math.PI * t) / 600));
  });

const mockByTime = (fn: (t: number) => Rae) => vi.spyOn(SatMath, 'getRae').mockImplementation((date: Date) => fn((date.getTime() - BASE_MS) / 1000));

afterEach(() => {
  vi.restoreAllMocks();
});

describe('SensorMath.isMaskEdge_ (private helper behind maskLimited)', () => {
  const isMaskEdge = (s: unknown, r: Rae) => (SensorMath as unknown as { isMaskEdge_: (s: unknown, r: Rae) => boolean }).isMaskEdge_(s, r);
  const blocking = { isMaskBlocked: () => true };

  it('is false when the azimuth is unknown, even if the sensor would call the sample blocked', () => {
    expect(isMaskEdge(blocking, rae(null, 30))).toBe(false);
  });

  it('is false when the elevation is unknown, even if the sensor would call the sample blocked', () => {
    expect(isMaskEdge(blocking, rae(30, null))).toBe(false);
  });

  it('is false for a sensor with no isMaskBlocked method', () => {
    expect(isMaskEdge({}, rae(30, 30))).toBe(false);
  });

  it('passes az and el to the sensor and returns its verdict', () => {
    const spy = vi.fn((_az: number, _el: number) => true);

    expect(isMaskEdge({ isMaskBlocked: spy }, rae(123, 45))).toBe(true);
    expect(spy).toHaveBeenCalledWith(123, 45);
    expect(isMaskEdge({ isMaskBlocked: () => false }, rae(123, 45))).toBe(false);
  });

  it('treats az = 0 and el = 0 as known values', () => {
    const spy = vi.fn(() => true);

    expect(isMaskEdge({ isMaskBlocked: spy }, rae(0, 0))).toBe(true);
    expect(spy).toHaveBeenCalledTimes(1);
  });
});

describe('SensorMath.getTearData plain rows', () => {
  it('returns a timed row with the look angles when in view and rise/set is not requested (default)', () => {
    mockPass();
    const row = SensorMath.getTearData(at(100), satrec, [sensor]);

    // 100 s after 00:00:00 UTC is 00:01:40
    expect(row.time).toContain('00:01:40');
    expect(row.az).toBeCloseTo(30, 9);
    expect(row.el).toBeCloseTo(50 * Math.sin((Math.PI * 100) / 600), 9);
    expect(row.rng).toBe(1000);
    expect(row.inView).toBe(true);
    expect(row.objName).toBe('K4-SENSOR');
    expect(row.type).toBeUndefined();
  });

  it('formats the row time in UTC, not local time', () => {
    mockPass();
    const row = SensorMath.getTearData(at(100), satrec, [sensor], false);

    expect(row.time).toContain('2025-01-01');
    expect(row.time).toMatch(/00:01:40/u);
  });

  it('returns an empty-time row with the raw look angles when out of view', () => {
    mockPass();
    const row = SensorMath.getTearData(at(10), satrec, [sensor], true);

    expect(row).toEqual({ time: '', rng: 1000, az: 3, el: row.el, inView: false, objName: 'K4-SENSOR' });
    expect(row.el).toBeCloseTo(50 * Math.sin((Math.PI * 10) / 600), 9);
  });

  it.each([
    ['az', rae(0, 30, 1000)],
    ['el', rae(30, 0, 1000)],
    ['rng', rae(30, 30, 0)],
  ])('treats a zero %s as no data: in view but the row has no time', (_n, value) => {
    vi.spyOn(SatMath, 'getRae').mockReturnValue(value);
    vi.spyOn(SatMath, 'checkIsInView').mockReturnValue(true);

    const row = SensorMath.getTearData(at(0), satrec, [sensor], false);

    expect(row.time).toBe('');
    expect(row.inView).toBe(true);
    expect(row.az).toBe(value.az);
  });

  it('with rise/set on, a mid-pass rising sample is an empty row with null angles', () => {
    mockPass();
    const row = SensorMath.getTearData(at(100), satrec, [sensor], true, false);

    expect(row).toEqual({ time: '', rng: null, az: null, el: null, inView: true, objName: 'K4-SENSOR' });
  });

  it('a flat elevation (next sample equal) is not a peak', () => {
    mockByTime(() => rae(40, 30));
    const row = SensorMath.getTearData(at(0), satrec, [sensor], true, false);

    expect(row.time).toBe('');
    expect(row.type).toBeUndefined();
  });
});

describe('SensorMath.getTearData rise, peak and set rows', () => {
  it('rise: refined to the first in-view whole second, not the sample epoch', () => {
    mockPass();
    // now = 39.2 s; the previous sample (38.2 s) is below minEl, the edge is 38.457 s so the row is 39 s
    const row = SensorMath.getTearData(at(39.2), satrec, [sensor], true, false);

    expect(row.type).toBe(TearrType.RISE);
    expect(row.time).toContain('00:00:39');
    expect(row.az).toBeCloseTo(0.3 * 39, 9);
    expect(row.el).toBeCloseTo(50 * Math.sin((Math.PI * 39) / 600), 9);
    expect(row.inView).toBe(true);
    expect(row.objName).toBe('K4-SENSOR');
    expect(row.maskLimited).toBe(false);
  });

  it('rise: the default isMaxElFound (false) still reports a rise while the elevation climbs', () => {
    mockPass();
    const a = SensorMath.getTearData(at(39.2), satrec, [sensor], true);

    expect(a.type).toBe(TearrType.RISE);
    expect(a.time).toContain('00:00:39');
  });

  it('rise whose elevation then falls is RISE_AND_MAX_EL at the rise second', () => {
    mockByTime((t) => (t < 0 ? rae(10, -5) : rae(10, 30 - 0.5 * t)));
    const row = SensorMath.getTearData(at(0), satrec, [sensor], true, false);

    expect(row.type).toBe(TearrType.RISE_AND_MAX_EL);
    expect(row.time).toContain('00:00:00');
    expect(row.el).toBe(30);
    expect(row.inView).toBe(true);
    expect(row.maskLimited).toBe(false);
  });

  it('peak: reports the whole second of highest elevation and samples with toasts hidden', () => {
    const spy = mockPass();
    const row = SensorMath.getTearData(at(300), satrec, [sensor], true, false);

    expect(row.type).toBe(TearrType.MAX_EL);
    expect(row.time).toContain('00:05:00');
    expect(row.el).toBeCloseTo(50, 9);
    expect(row.az).toBeCloseTo(90, 9);
    expect(row.inView).toBe(true);
    expect(row.objName).toBe('K4-SENSOR');
    expect(row.maskLimited).toBe(false);
    expect(spy.mock.calls.filter((c) => c[3] === true).length).toBeGreaterThan(0);
  });

  it('peak found from a sample off the apex still reports the apex second (does not move with the sample)', () => {
    mockPass();
    const row = SensorMath.getTearData(at(300.4), satrec, [sensor], true, false);

    expect(row.type).toBe(TearrType.MAX_EL);
    expect(row.time).toContain('00:05:00');
    expect(row.el).toBeCloseTo(50, 9);
  });

  it('peak uses the sample itself when no elevation can be read around it', () => {
    // numbers only at the two off-grid epochs; every whole second reads null
    mockByTime((t) => (t === -0.5 ? rae(9, 40) : t === 0.5 ? rae(10, 30) : t === 1.5 ? rae(11, 20) : rae(null, null, null)));
    vi.spyOn(SatMath, 'checkIsInView').mockImplementation((_s, r) => r.el !== null && r.el >= 10);
    const row = SensorMath.getTearData(at(0.5), satrec, [sensor], true, false);

    expect(row.type).toBe(TearrType.MAX_EL);
    expect(row.el).toBe(30);
    expect(row.az).toBe(10);
    expect(row.time).toContain('00:00:00');
  });

  it('with isMaxElFound the falling sample is not a peak row', () => {
    mockPass();
    const row = SensorMath.getTearData(at(300), satrec, [sensor], true, true);

    expect(row.time).toBe('');
    expect(row.type).toBeUndefined();
  });

  it('the default isMaxElFound is false: a falling sample reports the peak', () => {
    mockPass();
    const row = SensorMath.getTearData(at(300), satrec, [sensor], true);

    expect(row.type).toBe(TearrType.MAX_EL);
  });

  it('set with the max already found: refined to the last in-view whole second', () => {
    mockPass();
    // 561 s is the last in-view whole second (set at 561.543 s); sample at 561.2 s
    const row = SensorMath.getTearData(at(561.2), satrec, [sensor], true, true);

    expect(row.type).toBe(TearrType.SET);
    expect(row.time).toContain('00:09:21');
    expect(row.el).toBeCloseTo(50 * Math.sin((Math.PI * 561) / 600), 9);
    expect(row.az).toBeCloseTo(0.3 * 561, 9);
    expect(row.inView).toBe(true);
    expect(row.objName).toBe('K4-SENSOR');
    expect(row.maskLimited).toBe(false);
  });

  it('set edge is searched after the sample, not before it', () => {
    // in view until 1.2 s; the sample is 0.4 s and the next sample (1.4 s) is out of view
    mockByTime((t) => (t <= 1.2 ? rae(40, 30) : rae(40, 0)));
    const row = SensorMath.getTearData(at(0.4), satrec, [sensor], true, true);

    expect(row.type).toBe(TearrType.SET);
    expect(row.time).toContain('00:00:01');
  });

  it('a set without the max found (next elevation not a falling reading) is MAX_EL_AND_SET', () => {
    mockByTime((t) => (t <= 1.2 ? rae(40, 30) : rae(40, 0)));
    const row = SensorMath.getTearData(at(0.4), satrec, [sensor], true, false);

    expect(row.type).toBe(TearrType.MAX_EL_AND_SET);
    expect(row.time).toContain('00:00:01');
  });

  it('flags the set into a mask-blocked sample using the sample after the edge', () => {
    mockByTime((t) => (t <= 1.2 ? rae(40, 30) : rae(40, 0)));
    const blocked = vi.fn((_az: number, _el: number) => true);
    const masked = Object.assign(Object.create(sensor), { isMaskBlocked: blocked }) as DetailedSensor;
    const row = SensorMath.getTearData(at(0.4), satrec, [masked], true, true);

    expect(row.maskLimited).toBe(true);
    expect(blocked).toHaveBeenCalledWith(40, 0);
  });

  it('flags the rise when the sample before it was mask-blocked', () => {
    mockByTime((t) => (t < 0 ? rae(40, 20) : rae(40, 30 + t)));
    const blocked = vi.fn((_az: number, _el: number) => true);
    const masked = Object.assign(Object.create(sensor), { isMaskBlocked: blocked, minEl: 25 }) as DetailedSensor;
    // el 20 before t = 0 is under minEl 25 (out of view); el 30 at t = 0 is in view
    const row = SensorMath.getTearData(at(0), satrec, [masked], true, true);

    expect(row.type).toBe(TearrType.RISE);
    expect(row.maskLimited).toBe(true);
    expect(blocked).toHaveBeenCalledWith(40, 20);
  });
});

describe('SensorMath.getTearData row time text', () => {
  beforeEach(() => {
    // A machine zone five hours behind UTC: only a UTC-formatted time can read 00:xx:xx on 2025-01-01.
    // (Setting process.env.TZ does not reach a test worker, so shift the local-time accessor instead.)
    vi.spyOn(Date.prototype, 'getHours').mockImplementation(function (this: Date) {
      return (this.getUTCHours() + 19) % 24;
    });
  });

  it('plain row: "yyyy-mm-dd HH:MM:ss" in UTC', () => {
    mockPass();

    expect(SensorMath.getTearData(at(100), satrec, [sensor]).time).toBe('2025-01-01 00:01:40');
  });

  it('rise row: "yyyy-mm-dd HH:MM:ss" in UTC', () => {
    mockPass();

    expect(SensorMath.getTearData(at(39.2), satrec, [sensor], true, true).time).toBe('2025-01-01 00:00:39');
  });

  it('peak row: "yyyy-mm-dd HH:MM:ss" in UTC', () => {
    mockPass();

    expect(SensorMath.getTearData(at(300), satrec, [sensor], true, false).time).toBe('2025-01-01 00:05:00');
  });

  it('set row: "yyyy-mm-dd HH:MM:ss" in UTC', () => {
    mockPass();

    expect(SensorMath.getTearData(at(561.2), satrec, [sensor], true, true).time).toBe('2025-01-01 00:09:21');
  });

  it('every look-angle sample taken to find the peak hides toasts (only the three neighbour samples are shown)', () => {
    const spy = mockPass();

    SensorMath.getTearData(at(300), satrec, [sensor], true, false);

    // calls 0..2 are the sample and its neighbours; everything after is the peak search and its result
    const rest = spy.mock.calls.slice(3);

    expect(rest.length).toBeGreaterThan(2);
    expect(rest.every((c) => c[3] === true)).toBe(true);
  });
});

describe('SensorMath.distanceString plain text', () => {
  it('is exactly the break plus the range when there is no beam note', () => {
    vi.spyOn(ServiceLocator, 'getSensorManager').mockReturnValue({ currentTEARR: undefined, currentSensors: [] } as never);
    const mk = (x: number) => ({ type: SpaceObjectType.PAYLOAD, position: { x, y: 0, z: 0 } }) as never;

    expect(SensorMath.distanceString(mk(0), mk(1))).toBe('<br />Range: 1.00 km');
  });
});

describe('SensorMath.getTearr', () => {
  // Satellite on the equator at 500 km altitude over a sensor at (0 N, 0 E, 0 km). With GMST = 0 the TEME
  // and ECEF frames coincide, and the WGS84 equatorial radius is 6378.137 km.
  const A = 6378.137;
  const overhead = { x: (A + 500) as Kilometers, y: 0 as Kilometers, z: 0 as Kilometers };
  const setup = (position: TemeVec3 | false, verify = (s: DetailedSensor[]) => s) => {
    const nowSim = new Date(Date.UTC(2025, 0, 1, 12, 0, 0));

    vi.spyOn(ServiceLocator, 'getTimeManager').mockReturnValue({ simulationTimeObj: nowSim } as never);
    vi.spyOn(ServiceLocator, 'getSensorManager').mockReturnValue({ verifySensors: verify } as never);
    const calc = vi.spyOn(SatMath, 'calculateTimeVariables').mockReturnValue({ m: 7, gmst: 0 } as never);
    const prop = vi.spyOn(Sgp4, 'propagate').mockReturnValue({ position, velocity: false } as never);

    return { nowSim, calc, prop };
  };
  const sat = { satrec: { satnum: '25544' } } as unknown as Satellite;

  it('overhead satellite: lat/lon/alt, el 90, range 500, in view', () => {
    const { nowSim, calc, prop } = setup(overhead);
    const out = SensorMath.getTearr(sat, [sensor]);

    expect(out.alt).toBeCloseTo(500, 6);
    expect(out.lat).toBeCloseTo(0, 6);
    expect(out.lon).toBeCloseTo(0, 6);
    expect(out.el).toBeCloseTo(90, 6);
    expect(out.rng).toBeCloseTo(500, 6);
    expect(out.az).not.toBeNull();
    expect(out.inView).toBe(true);
    expect(calc).toHaveBeenCalledWith(nowSim, sat.satrec);
    expect(prop).toHaveBeenCalledWith(sat.satrec, 7);
  });

  it('satellite a quarter turn east of the sensor is below the horizon and out of view', () => {
    setup({ x: 0 as Kilometers, y: (A + 500) as Kilometers, z: 0 as Kilometers });
    const out = SensorMath.getTearr(sat, [sensor]);

    expect(out.lon).toBeCloseTo(90, 6);
    expect(out.el!).toBeLessThan(0);
    // chord between (a, 0, 0) and (0, a + 500, 0)
    expect(out.rng).toBeCloseTo(Math.hypot(A, A + 500), 6);
    expect(out.inView).toBe(false);
  });

  it('uses the supplied propagation time instead of the simulation clock', () => {
    const { nowSim, calc } = setup(overhead);
    const when = new Date(Date.UTC(2020, 5, 5));

    SensorMath.getTearr(sat, [sensor], when);

    expect(calc).toHaveBeenCalledWith(when, sat.satrec);
    expect(calc).not.toHaveBeenCalledWith(nowSim, expect.anything());
  });

  it('takes the first of the verified sensors', () => {
    const other = Object.create(sensor) as DetailedSensor;

    other.llaRad = () => ({ lat: 0, lon: Math.PI / 2, alt: 0 }) as never;
    setup(overhead, () => [other, sensor]);
    const out = SensorMath.getTearr(sat, [sensor]);

    // the first sensor is 90 degrees east of the satellite, so it is below that sensor's horizon
    expect(out.inView).toBe(false);
  });

  it('with no ECI position: zeros, not in view, and a debug line naming the satellite and time', () => {
    const debug = vi.spyOn(errorManagerInstance, 'debug').mockImplementation(() => undefined);
    const { nowSim } = setup(false);
    const out = SensorMath.getTearr(sat, [sensor]);

    expect(out).toMatchObject({ alt: 0, lon: 0, lat: 0, az: 0, el: 0, rng: 0, inView: false });
    expect(debug).toHaveBeenCalledWith(`No ECI position for 25544 at ${nowSim.toISOString()}`);
  });

  it('names an invalid time in the debug line', () => {
    const debug = vi.spyOn(errorManagerInstance, 'debug').mockImplementation(() => undefined);

    setup(false);
    SensorMath.getTearr(sat, [sensor], new Date(Number.NaN));

    expect(debug).toHaveBeenCalledWith('No ECI position for 25544 at invalid time');
  });

  it('does not log when a position exists', () => {
    const debug = vi.spyOn(errorManagerInstance, 'debug').mockImplementation(() => undefined);

    setup(overhead);
    SensorMath.getTearr(sat, [sensor]);

    expect(debug).not.toHaveBeenCalled();
  });

  it('a failure while computing look angles resets every field to zero', () => {
    const broken = Object.create(sensor) as DetailedSensor;

    broken.llaRad = () => {
      throw new Error('bad sensor');
    };
    setup(overhead, () => [broken]);
    const out = SensorMath.getTearr(sat, [broken]);

    expect(out).toMatchObject({ alt: 0, lon: 0, lat: 0, az: 0, el: 0, rng: 0 });
  });

  it('hands the computed az/el/rng to the view check', () => {
    setup(overhead);
    const check = vi.spyOn(SatMath, 'checkIsInView');

    SensorMath.getTearr(sat, [sensor]);

    const arg = check.mock.calls[0][1];

    expect(arg.el).toBeCloseTo(90, 6);
    expect(arg.rng).toBeCloseTo(500, 6);
    expect(typeof arg.az).toBe('number');
  });
});

describe('SensorMath.distanceString and velocityString guards', () => {
  const obj = (extra: Record<string, unknown>) => ({ type: SpaceObjectType.PAYLOAD, ...extra }) as never;
  const p = (x: number) => ({ x, y: 0, z: 0 });

  it('distanceString returns "" when either argument is missing', () => {
    expect(SensorMath.distanceString(undefined as never, obj({ position: p(1) }))).toBe('');
    expect(SensorMath.distanceString(obj({ position: p(1) }), undefined)).toBe('');
  });

  it('distanceString returns "" when either object is a star', () => {
    expect(SensorMath.distanceString(obj({ position: p(1), type: SpaceObjectType.STAR }), obj({ position: p(2) }))).toBe('');
    expect(SensorMath.distanceString(obj({ position: p(1) }), obj({ position: p(2), type: SpaceObjectType.STAR }))).toBe('');
  });

  it('distanceString returns "" when either object has no position', () => {
    expect(SensorMath.distanceString(obj({}), obj({ position: p(2) }))).toBe('');
    expect(SensorMath.distanceString(obj({ position: p(1) }), obj({}))).toBe('');
  });

  it('distanceString returns "" when a position is null', () => {
    expect(SensorMath.distanceString(obj({ position: null }), obj({ position: p(2) }))).toBe('');
  });

  it('velocityString returns "" when either argument is missing', () => {
    expect(SensorMath.velocityString(undefined as never, obj({ velocity: p(1) }))).toBe('');
    expect(SensorMath.velocityString(obj({ velocity: p(1) }), undefined)).toBe('');
  });

  it('velocityString returns "" when either object is a star', () => {
    expect(SensorMath.velocityString(obj({ velocity: p(1), type: SpaceObjectType.STAR }), obj({ velocity: p(2) }))).toBe('');
    expect(SensorMath.velocityString(obj({ velocity: p(1) }), obj({ velocity: p(2), type: SpaceObjectType.STAR }))).toBe('');
  });

  it('velocityString returns "" when either object has no velocity', () => {
    expect(SensorMath.velocityString(obj({}), obj({ velocity: p(2) }))).toBe('');
    expect(SensorMath.velocityString(obj({ velocity: p(1) }), obj({}))).toBe('');
  });

  it('velocityString reports the relative speed to 3 decimals', () => {
    expect(SensorMath.velocityString(obj({ velocity: { x: 0, y: 0, z: 0 } }), obj({ velocity: { x: 3, y: 4, z: 0 } }))).toContain('5.000');
  });
});

describe('SensorMath.distanceString same-beam note', () => {
  // Beam width at range R for a beam of b degrees is R sin(b). R = 100 km and b = 1 degree gives 1.7452 km.
  const mk = (x: number) => ({ type: SpaceObjectType.PAYLOAD, position: { x, y: 0, z: 0 } }) as never;
  const beamSensor = (beamwidth: number, maxRng: number) => {
    const s = Object.create(Sensor.prototype) as Sensor;

    Object.assign(s, { beamwidth, maxRng });

    return s;
  };
  const manager = (tearr: unknown, sensors: unknown[]) => vi.spyOn(ServiceLocator, 'getSensorManager').mockReturnValue({ currentTEARR: tearr, currentSensors: sensors } as never);
  const hasNote = (s: string) => /\([^)]+\)$/u.test(s);

  it('adds the within-one-beam note when the pair fits in the beam and the range is valid', () => {
    manager({ inView: true, rng: 100 }, [beamSensor(1, 500)]);
    const out = SensorMath.distanceString(mk(0), mk(1));

    expect(out).toContain('1.00');
    expect(hasNote(out)).toBe(true);
  });

  it('has no note when the pair is wider than the beam', () => {
    manager({ inView: true, rng: 100 }, [beamSensor(1, 500)]);

    expect(hasNote(SensorMath.distanceString(mk(0), mk(2)))).toBe(false);
  });

  it('has no note when the pair is exactly as wide as the beam', () => {
    // 2 km apart at range 2 / sin(1 degree) km: the beam width equals the separation
    manager({ inView: true, rng: 2 / Math.sin((Math.PI / 180) * 1) }, [beamSensor(1, 500)]);

    expect(hasNote(SensorMath.distanceString(mk(0), mk(2)))).toBe(false);
  });

  it('has no note when the track is not in view', () => {
    manager({ inView: false, rng: 100 }, [beamSensor(1, 500)]);

    expect(hasNote(SensorMath.distanceString(mk(0), mk(1)))).toBe(false);
  });

  it('has no note when there is no current TEARR (and no exception)', () => {
    manager(undefined, [beamSensor(1, 500)]);

    expect(hasNote(SensorMath.distanceString(mk(0), mk(1)))).toBe(false);
  });

  it('has no note when the first sensor is not a Sensor', () => {
    manager({ inView: true, rng: 100 }, [{ beamwidth: 1, maxRng: 500 }]);

    expect(hasNote(SensorMath.distanceString(mk(0), mk(1)))).toBe(false);
  });

  it('has no note when the sensor has no beamwidth', () => {
    manager({ inView: true, rng: 100 }, [beamSensor(0, 500)]);

    expect(hasNote(SensorMath.distanceString(mk(0), mk(1)))).toBe(false);
  });

  it('has no note when the range is beyond the sensor maximum', () => {
    manager({ inView: true, rng: 100 }, [beamSensor(1, 50)]);

    expect(hasNote(SensorMath.distanceString(mk(0), mk(1)))).toBe(false);
  });

  it('has no note when the range equals the sensor maximum', () => {
    manager({ inView: true, rng: 100 }, [beamSensor(1, 100)]);

    expect(hasNote(SensorMath.distanceString(mk(0), mk(1)))).toBe(false);
  });

  it('has no note when the range is zero', () => {
    manager({ inView: true, rng: 0 }, [beamSensor(1, 500)]);

    expect(hasNote(SensorMath.distanceString(mk(0), mk(1)))).toBe(false);
  });

  it('a 10 degree beam at 100 km is 17.36 km wide: 10 km apart fits, 20 km does not', () => {
    manager({ inView: true, rng: 100 }, [beamSensor(10, 500)]);

    expect(hasNote(SensorMath.distanceString(mk(0), mk(10)))).toBe(true);
    expect(hasNote(SensorMath.distanceString(mk(0), mk(20)))).toBe(false);
  });

  it('survives a sensor manager that throws', () => {
    vi.spyOn(ServiceLocator, 'getSensorManager').mockImplementation(() => {
      throw new Error('no manager');
    });

    expect(SensorMath.distanceString(mk(0), mk(1))).toContain('1.00');
  });
});

describe('SensorMath.getSunTimes entry', () => {
  it('logs and returns nothing when the satellite has no record', () => {
    const debug = vi.spyOn(errorManagerInstance, 'debug').mockImplementation(() => undefined);

    expect(SensorMath.getSunTimes({ satrec: undefined } as never, [sensor])).toBeUndefined();
    expect(debug).toHaveBeenCalledWith('No satellite record');
  });

  it('does not log for a satellite that has a record', () => {
    const debug = vi.spyOn(errorManagerInstance, 'debug').mockImplementation(() => undefined);

    expect(SensorMath.getSunTimes(defaultSat, [sensor])).toBeUndefined();
    expect(debug).not.toHaveBeenCalled();
  });
});
