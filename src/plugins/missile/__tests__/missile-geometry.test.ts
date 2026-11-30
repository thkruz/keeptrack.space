import { greatCircleCoordinates, wrapLambda12 } from '@app/plugins/missile/missile-geometry';

describe('wrapLambda12', () => {
  it('passes a delta inside the limit through unchanged', () => {
    expect(wrapLambda12(1, Math.PI)).toBe(1);
    expect(wrapLambda12(-Math.PI, Math.PI)).toBe(-Math.PI);
  });

  it('wraps a delta past the limit by a full turn', () => {
    expect(wrapLambda12(4, Math.PI)).toBeCloseTo(4 - 2 * Math.PI, 12);
    expect(wrapLambda12(-4, Math.PI)).toBeCloseTo(-4 + 2 * Math.PI, 12);
  });

  it('keeps the limit as a parameter: 180 never wraps a radian delta', () => {
    expect(wrapLambda12(4, 180)).toBe(4);
  });

  it('returns NaN for NaN input', () => {
    expect(wrapLambda12(Number.NaN, Math.PI)).toBeNaN();
  });
});

describe('greatCircleCoordinates', () => {
  const R = 6_371_000;

  it('samples 2401 points and reports arc length, bearing and the goal distance seed overwrite', () => {
    const [lat, lon, bearing, arc, dist, goal] = greatCircleCoordinates(0, 0, 0, 90, R, Math.PI, 0);

    expect(lat).toHaveLength(2401);
    expect(lon).toHaveLength(2401);
    expect(dist).toHaveLength(2401);
    expect(arc).toBeCloseTo((Math.PI / 2) * R, 0);
    expect(bearing).toBeCloseTo(90, 6);
    expect(goal).toBeCloseTo(arc, 0);
    expect(dist[0]).toBe(0);
    expect(lat[0]).toBeCloseTo(0, 9);
    expect(lon[0]).toBeCloseTo(0, 9);
    expect(lon[2000]).toBeCloseTo(90, 6);
  });

  it('files samples past +180 into the west-wrapped bucket, which is emitted last', () => {
    const [, lon] = greatCircleCoordinates(0, 170, 0, -170, R, Math.PI, 0);

    // Path runs east through the antimeridian: samples beyond 180 are wrapped to -180.. and come
    // out after the in-range ones. The 2401 samples overshoot the target by 1.2x (20 deg -> 24 deg).
    expect(lon[0]).toBeCloseTo(170, 6);
    expect(lon[lon.length - 1]).toBeCloseTo(-166, 6);
    expect(lon.every((v) => v >= -180 && v <= 180)).toBe(true);
  });

  it('uses the supplied radius and the wrap limit as given', () => {
    const small = greatCircleCoordinates(0, 0, 0, 90, 1000, Math.PI, 0);

    expect(small[3]).toBeCloseTo((Math.PI / 2) * 1000, 6);
    // The trig is periodic, so the two historical limits (Math.PI vs 180) give the same path;
    // only the unset GoalDistance seed differs, and the i === 2000 sample overwrites it.
    const wrapped = greatCircleCoordinates(0, 0, 10, 270, R, Math.PI, 0);
    const unwrapped = greatCircleCoordinates(0, 0, 10, 270, R, 180, undefined);

    expect(unwrapped[2]).toBeCloseTo(wrapped[2], 9);
    expect(unwrapped[3]).toBeCloseTo(wrapped[3], 6);
    expect(unwrapped[5]).toBeCloseTo(wrapped[5], 6);
  });
});
