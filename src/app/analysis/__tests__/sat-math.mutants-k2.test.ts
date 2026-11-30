import { SatMath } from '@app/app/analysis/sat-math';
import { DetailedSensor } from '@app/app/sensors/DetailedSensor';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { Degrees, GreenwichMeanSiderealTime, Kilometers, Satellite, TemeVec3 } from '@ootk/src/main';
import { vi } from 'vitest';

/*
 * Mutation-kill tests for SatMath: secondary-face sector box, findClosestApproachTime, getAlt,
 * getPositionFromCenterBody, estimateRcsUsingHistoricalData and the identical-position guard of
 * getAngleBetweenTwoSatellites. Expected values come from hand calculation, closed forms or WGS84 constants.
 */

describe('SatMath.checkIsInView secondary face (non-wrapping azimuth)', () => {
  // Primary face is far away from every probe below, so only the secondary face can accept.
  const sensor = {
    minAz: 0,
    maxAz: 10,
    minEl: 0,
    maxEl: 10,
    minRng: 100,
    maxRng: 200,
    minAz2: 100,
    maxAz2: 200,
    minEl2: 20,
    maxEl2: 40,
    minRng2: 1000,
    maxRng2: 2000,
  } as DetailedSensor;

  const mid = { az: 150, el: 30, rng: 1500 };
  const check = (o: Partial<typeof mid>) => {
    const p = { ...mid, ...o };

    return SatMath.checkIsInView(sensor, { az: p.az as Degrees, el: p.el as Degrees, rng: p.rng as Kilometers });
  };

  it('accepts a point in the middle of the secondary face', () => {
    expect(check({})).toBe(true);
  });

  it.each([
    ['minAz2', { az: 100 }, { az: 99.9 }],
    ['maxAz2', { az: 200 }, { az: 200.1 }],
    ['minEl2', { el: 20 }, { el: 19.9 }],
    ['maxEl2', { el: 40 }, { el: 40.1 }],
    ['minRng2', { rng: 1000 }, { rng: 999.9 }],
    ['maxRng2', { rng: 2000 }, { rng: 2000.1 }],
  ])('%s edge is inclusive and one step outside is rejected', (_name, onEdge, outside) => {
    expect(check(onEdge)).toBe(true);
    expect(check(outside)).toBe(false);
  });

  it('rejects a point that matches the primary bounds on az only', () => {
    expect(check({ az: 5 })).toBe(false);
  });
});

describe('SatMath.findClosestApproachTime', () => {
  const makeSat1 = () => ({
    findClosestApproach: vi.fn(() => ({
      offset: 1234,
      distance: 5.5,
      ric: { position: { x: 1, y: 2, z: 3 }, velocity: { x: 4, y: 5, z: 6 } },
    })),
  });

  it('adapts the ootk result to the legacy shape (arrays in x, y, z order)', () => {
    const sat1 = makeSat1();
    const result = SatMath.findClosestApproachTime(sat1 as unknown as Satellite, {} as Satellite);

    expect(result).toEqual({ offset: 1234, dist: 5.5, ric: { position: [1, 2, 3], velocity: [4, 5, 6] } });
  });

  it('defaults to a 1 day window (86400 s) with a 1 s step starting now', () => {
    const sat1 = makeSat1();
    const sat2 = {} as Satellite;
    const before = Date.now();

    SatMath.findClosestApproachTime(sat1 as unknown as Satellite, sat2);

    const [target, start, length, step] = sat1.findClosestApproach.mock.calls[0] as unknown as [Satellite, Date, number, number];

    expect(target).toBe(sat2);
    expect(start).toBeInstanceOf(Date);
    expect(start.getTime()).toBeGreaterThanOrEqual(before);
    expect(start.getTime()).toBeLessThanOrEqual(Date.now());
    expect(length).toBe(86400);
    expect(step).toBe(1);
  });

  it('passes an explicit propagation length through unchanged', () => {
    const sat1 = makeSat1();

    SatMath.findClosestApproachTime(sat1 as unknown as Satellite, {} as Satellite, 600);

    expect((sat1.findClosestApproach.mock.calls[0] as unknown as unknown[])[2]).toBe(600);
  });
});

describe('SatMath.getAlt', () => {
  const gmst = 0 as GreenwichMeanSiderealTime;

  it('with a radius returns the Euclidean norm minus the radius (3-4-12 triple has norm 13)', () => {
    const pos = { x: 3 as Kilometers, y: 4 as Kilometers, z: 12 as Kilometers };

    expect(SatMath.getAlt(pos, gmst, 1 as Kilometers)).toBeCloseTo(12, 10);
  });

  it('uses every component of the position in the radius path', () => {
    expect(SatMath.getAlt({ x: 0 as Kilometers, y: 6 as Kilometers, z: 8 as Kilometers }, gmst, 4 as Kilometers)).toBeCloseTo(6, 10);
    expect(SatMath.getAlt({ x: 2 as Kilometers, y: 0 as Kilometers, z: 0 as Kilometers }, gmst, 1 as Kilometers)).toBeCloseTo(1, 10);
  });

  it('without a radius a point on the equatorial plane sits at |r| minus the WGS84 equatorial radius', () => {
    const pos = { x: 7000 as Kilometers, y: 0 as Kilometers, z: 0 as Kilometers };

    // WGS84 a = 6378.137 km, so geodetic altitude on the equator is 7000 - 6378.137.
    expect(SatMath.getAlt(pos, gmst)).toBeCloseTo(621.863, 2);
  });

  it('returns 0 when the altitude is NaN', () => {
    const pos = { x: Number.NaN as Kilometers, y: 0 as Kilometers, z: 0 as Kilometers };

    expect(SatMath.getAlt(pos, gmst, 1 as Kilometers)).toBe(0);
  });

  it('returns 0 instead of throwing when the position is unusable', () => {
    expect(SatMath.getAlt(undefined as unknown as TemeVec3, gmst)).toBe(0);
  });
});

describe('SatMath.getPositionFromCenterBody', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('subtracts the given body position component-wise', () => {
    const out = SatMath.getPositionFromCenterBody({ x: 10 as Kilometers, y: 20 as Kilometers, z: 30 as Kilometers }, { position: [1, 2, 3] } as never);

    expect(out).toEqual({ x: 9, y: 18, z: 27 });
  });

  it('looks the body up in the scene by settingsManager.centerBody when none is given', () => {
    const getBodyById = vi.fn(() => ({ position: [100, 200, 300] }));

    vi.spyOn(ServiceLocator, 'getScene').mockReturnValue({ getBodyById } as never);

    const out = SatMath.getPositionFromCenterBody({ x: 101 as Kilometers, y: 202 as Kilometers, z: 303 as Kilometers });

    expect(getBodyById).toHaveBeenCalledWith(settingsManager.centerBody);
    expect(out).toEqual({ x: 1, y: 2, z: 3 });
  });
});

describe('SatMath.estimateRcsUsingHistoricalData', () => {
  type Fake = { isSatellite: () => boolean; bus?: string; rcs?: number; name?: unknown } | null | undefined;
  const sat = (name: unknown, bus: string, rcs: number | undefined, isSat = true): Fake => ({ isSatellite: () => isSat, bus, rcs, name });
  const run = (input: { name: string; bus: string }, cache: Fake[]) => {
    vi.spyOn(ServiceLocator, 'getCatalogManager').mockReturnValue({ objectCache: cache } as never);

    return SatMath.estimateRcsUsingHistoricalData(input as unknown as Satellite);
  };

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('returns null when nothing matches', () => {
    expect(run({ name: 'ALPHA', bus: 'B1' }, [])).toBeNull();
    expect(run({ name: 'ALPHA', bus: 'B1' }, [sat('ZZZZZ', 'B2', 5)])).toBeNull();
  });

  it('averages the RCS of same-bus satellites (1, 2 and 6 average to 3)', () => {
    const cache = [sat('QQQQ 1', 'B1', 1), sat('WWWW 1', 'B1', 2), sat('EEEE 1', 'B1', 6)];

    expect(run({ name: 'ZZZZ', bus: 'B1' }, cache)).toBeCloseTo(3, 12);
  });

  it('skips null entries and non-satellites even when bus and name would match', () => {
    const cache = [null, undefined, sat('ALPHA', 'B1', 100, false), sat('OTHER', 'B1', 4)];

    expect(run({ name: 'ALPHA', bus: 'B1' }, cache)).toBe(4);
  });

  it('counts a satellite once when both its bus and its name match', () => {
    const cache = [sat('ALPHA', 'B1', 10), sat('QQQQQ', 'B1', 2)];

    // 10 and 2 once each; double counting 10 would give 22 / 3.
    expect(run({ name: 'ALPHA', bus: 'B1' }, cache)).toBe(6);
  });

  it('ignores the bus when it is Unknown on both sides', () => {
    expect(run({ name: 'ALPHA', bus: 'Unknown' }, [sat('ZZZZZ', 'Unknown', 5)])).toBeNull();
  });

  it('ignores a same-bus satellite whose RCS is zero, missing or negative', () => {
    const cache = [sat('QQQQ', 'B1', 0), sat('WWWW', 'B1', undefined), sat('EEEE', 'B1', -5), sat('RRRR', 'B1', 8)];

    expect(run({ name: 'ZZZZ', bus: 'B1' }, cache)).toBe(8);
  });

  it('ignores a satellite on another bus when its name does not match', () => {
    expect(run({ name: 'ALPHA', bus: 'B1' }, [sat('ZZZZZ', 'B2', 5), sat('QQQQQ', 'Unknown', 6)])).toBeNull();
  });

  it('skips a satellite whose name is not a string instead of throwing', () => {
    expect(run({ name: 'ALPHA', bus: 'B1' }, [sat(undefined, 'B2', 5), sat(42, 'B2', 5), sat('ALPHA', 'B2', 7)])).toBe(7);
  });

  it('matches names case-insensitively on the first word only', () => {
    expect(run({ name: 'Starlink-1234 extra words', bus: 'B1' }, [sat('STARLINK-1234 DEB', 'B2', 9)])).toBe(9);
    expect(run({ name: 'Starlink-1234', bus: 'B1' }, [sat('STARLINK-1234', 'B2', 9)])).toBe(9);
    expect(run({ name: 'STARLINK-1234', bus: 'B1' }, [sat('Starlink-1234', 'B2', 9)])).toBe(9);
    // Same first word, completely different second word: still a match.
    expect(run({ name: 'ABCDEF XXXXXXXX', bus: 'B1' }, [sat('ABCDEF YYYYYYYY', 'B2', 3)])).toBe(3);
    // Different first word but same second word: no match.
    expect(run({ name: 'AAAAAA SAME', bus: 'B1' }, [sat('ZZZZZZ SAME', 'B2', 3)])).toBeNull();
  });

  it('requires the share of matching letters to exceed 0.85, measured against the longer name', () => {
    const base = 'a'.repeat(20);
    const with17 = `${'a'.repeat(17)}bbb`; // 17 / 20 = 0.85 exactly: rejected
    const with18 = `${'a'.repeat(18)}bb`; // 18 / 20 = 0.90: accepted

    expect(run({ name: base, bus: 'B1' }, [sat(with17, 'B2', 5)])).toBeNull();
    expect(run({ name: base, bus: 'B1' }, [sat(with18, 'B2', 5)])).toBe(5);
  });

  it('does not count a position past the end of two equal-length names as a match', () => {
    // 17 matching letters out of 20; an off-by-one loop would add a bogus 18th "match" (undefined === undefined).
    const a = `${'a'.repeat(17)}xyz`;
    const b = `${'a'.repeat(17)}uvw`;

    expect(run({ name: a, bus: 'B1' }, [sat(b, 'B2', 5)])).toBeNull();
  });

  it('divides by the longer name when lengths differ', () => {
    // 8 shared letters: 8 / 16 = 0.5 rejected, whereas dividing by the shorter length would give 1.
    expect(run({ name: 'abcdefgh', bus: 'B1' }, [sat('abcdefghijklmnop', 'B2', 5)])).toBeNull();
    // 8 / 9 = 0.889 accepted.
    expect(run({ name: 'abcdefgh', bus: 'B1' }, [sat('abcdefghi', 'B2', 5)])).toBe(5);
  });

  it('ignores name matches without a positive RCS', () => {
    const cache = [sat('ALPHA', 'B2', 0), sat('ALPHA', 'B2', undefined), sat('ALPHA', 'B2', -3)];

    expect(run({ name: 'ALPHA', bus: 'B1' }, cache)).toBeNull();
  });
});

describe('SatMath.getAngleBetweenTwoSatellites identical-position guard', () => {
  const mk = (p: [number, number, number], v: [number, number, number]) =>
    ({ position: { x: p[0], y: p[1], z: p[2] }, velocity: { x: v[0], y: v[1], z: v[2] } }) as unknown as Satellite;

  it('returns 0/0 when both positions are identical', () => {
    expect(SatMath.getAngleBetweenTwoSatellites(mk([1, 2, 3], [1, 0, 0]), mk([1, 2, 3], [0, 1, 0]))).toEqual({ az: 0, el: 0 });
  });

  // r = pos1 - pos2, v = vel1 - vel2, h = r x v, az = atan2(hy, hx), el = asin(hz / |h|).
  it('differs only in z: r = (0,0,1), v = (1,0,0), h = (0,1,0) -> az 90, el 0', () => {
    const out = SatMath.getAngleBetweenTwoSatellites(mk([5, 5, 6], [1, 0, 0]), mk([5, 5, 5], [0, 0, 0]));

    expect(out.az).toBeCloseTo(90, 9);
    expect(out.el).toBeCloseTo(0, 9);
  });

  it('differs only in y: r = (0,1,0), v = (1,0,0), h = (0,0,-1) -> el -90', () => {
    const out = SatMath.getAngleBetweenTwoSatellites(mk([5, 6, 5], [1, 0, 0]), mk([5, 5, 5], [0, 0, 0]));

    expect(out.el).toBeCloseTo(-90, 9);
  });

  it('differs only in x: r = (1,0,0), v = (0,1,0), h = (0,0,1) -> el +90', () => {
    const out = SatMath.getAngleBetweenTwoSatellites(mk([6, 5, 5], [0, 1, 0]), mk([5, 5, 5], [0, 0, 0]));

    expect(out.el).toBeCloseTo(90, 9);
  });

  it('x equal, y and z differ: r = (0,1,1), v = (1,0,0), h = (0,1,-1) -> az 90, el -45', () => {
    const out = SatMath.getAngleBetweenTwoSatellites(mk([5, 6, 6], [1, 0, 0]), mk([5, 5, 5], [0, 0, 0]));

    expect(out.az).toBeCloseTo(90, 9);
    expect(out.el).toBeCloseTo(-45, 9);
  });

  it('y equal, x and z differ: r = (1,0,1), v = (0,1,0), h = (-1,0,1) -> az 180, el 45', () => {
    const out = SatMath.getAngleBetweenTwoSatellites(mk([6, 5, 6], [0, 1, 0]), mk([5, 5, 5], [0, 0, 0]));

    expect(out.az).toBeCloseTo(180, 9);
    expect(out.el).toBeCloseTo(45, 9);
  });

  it('z equal, x and y differ: r = (1,1,0), v = (0,0,1), h = (1,-1,0) -> az -45, el 0', () => {
    const out = SatMath.getAngleBetweenTwoSatellites(mk([6, 6, 5], [0, 0, 1]), mk([5, 5, 5], [0, 0, 0]));

    expect(out.az).toBeCloseTo(-45, 9);
    expect(out.el).toBeCloseTo(0, 9);
  });
});
