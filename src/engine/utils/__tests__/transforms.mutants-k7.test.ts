import { DEG2RAD, Degrees, Kilometers } from '@ootk/src/main';
import { alt2zoom, dateFromJday, dateToLocalInIso, eciToFlatMapX, estimateObjectRadiusKm, jday, lon2yaw, modelAwareStandoffKm, shouldDiscardFlatMapFragment } from '../transforms';

describe('lon2yaw relations', () => {
  const TWO_PI = 2 * Math.PI;
  // Smallest absolute difference between two angles, modulo a full turn.
  const angularGap = (a: number, b: number) => {
    const d = Math.abs(a - b) % TWO_PI;

    return Math.min(d, TWO_PI - d);
  };

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2024-06-15T13:45:30.250Z'));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('shifting the longitude by 180 degrees turns the yaw by half a revolution', () => {
    const selected = new Date('2024-03-01T06:30:20.000Z');

    expect(angularGap(lon2yaw(190 as Degrees, selected), lon2yaw(10 as Degrees, selected))).toBeCloseTo(Math.PI, 9);
  });

  it('is periodic in longitude: adding 360 degrees gives the same yaw', () => {
    const selected = new Date('2024-03-01T06:30:20.000Z');

    expect(angularGap(lon2yaw(370 as Degrees, selected), lon2yaw(10 as Degrees, selected))).toBeCloseTo(0, 9);
  });

  it('an hour later in the selected time of day turns the yaw by 15 degrees', () => {
    const early = lon2yaw(0 as Degrees, new Date('2024-03-01T05:00:00.000Z'));
    const late = lon2yaw(0 as Degrees, new Date('2024-03-01T06:00:00.000Z'));

    expect(angularGap(late, early)).toBeCloseTo(15 * DEG2RAD, 9);
  });

  it('the result is always a normalised angle in [-pi, pi]', () => {
    for (const lon of [-720, -181, 0, 179, 540]) {
      const yaw = lon2yaw(lon as Degrees, new Date('2024-09-01T12:00:00.000Z'));

      expect(yaw).toBeGreaterThanOrEqual(-Math.PI);
      expect(yaw).toBeLessThanOrEqual(Math.PI);
    }
  });
});

describe('alt2zoom bounds', () => {
  it('rejects minZoomDistance greater than maxZoomDistance with a descriptive message', () => {
    expect(() => alt2zoom(100 as Kilometers, 20000 as Kilometers, 10000 as Kilometers, 0 as Kilometers)).toThrow('minZoomDistance must be less than maxZoomDistance');
  });

  it('accepts equal limits (only a strictly greater minimum is an error)', () => {
    // 0 / 0 below the limit is NaN today (pinned); above it the ratio is Infinity, clamped to 1.
    expect(alt2zoom(100 as Kilometers, 10000 as Kilometers, 10000 as Kilometers, 0 as Kilometers)).toBeNaN();
    expect(alt2zoom(5000 as Kilometers, 10000 as Kilometers, 10000 as Kilometers, 0 as Kilometers)).toBe(1);
  });
});

describe('estimateObjectRadiusKm input filtering', () => {
  it('ignores a non-positive dimension string and falls through to the object-type default', () => {
    expect(estimateObjectRadiusKm({ span: '-5', length: '0', diameter: '' })).toBeCloseTo(0.0003, 12);
  });

  it('ignores an infinite dimension', () => {
    expect(estimateObjectRadiusKm({ span: 'Infinity' })).toBeCloseTo(0.0003, 12);
  });

  it('uses the largest valid dimension even when other entries are invalid', () => {
    // 2 m, 8 m valid; -50 invalid. Radius = 8 / 2 = 4 m.
    expect(estimateObjectRadiusKm({ span: '2', length: '-50', diameter: '8' })).toBeCloseTo(0.004, 12);
  });

  it('ignores zero and negative RCS and falls through to the type default', () => {
    expect(estimateObjectRadiusKm({ rcs: 0, isPayload: true })).toBeCloseTo(0.002, 12);
    expect(estimateObjectRadiusKm({ rcs: -4, isRocketBody: true })).toBeCloseTo(0.005, 12);
  });

  it('derives the equivalent-area radius from a positive RCS (r = sqrt(rcs / pi))', () => {
    // rcs = pi m^2 -> r = 1 m
    expect(estimateObjectRadiusKm({ rcs: Math.PI })).toBeCloseTo(0.001, 12);
  });
});

describe('modelAwareStandoffKm input filtering', () => {
  it('ignores a non-finite model radius', () => {
    expect(modelAwareStandoffKm(null, Number.POSITIVE_INFINITY)).toBeNull();
    // catalog radius 0.01 km: standoff max(3 * 0.01, 0.002) = 0.03; framing max(6 * 0.01, 0.03) = 0.06
    const r = modelAwareStandoffKm(0.01 as Kilometers, Number.POSITIVE_INFINITY);

    expect(r?.minStandoff).toBeCloseTo(0.03, 12);
    expect(r?.framing).toBeCloseTo(0.06, 12);
  });

  it('applies no field-of-view fit for a zero or negative field of view', () => {
    const base = modelAwareStandoffKm(null, 0.1);

    for (const fovRad of [0, -0.5]) {
      const r = modelAwareStandoffKm(null, 0.1, { fovRad, aspect: 1 });

      expect(r).toEqual(base);
      expect(Number.isFinite(r?.minStandoff)).toBe(true);
    }
  });

  it('applies no field-of-view fit for a zero or negative aspect ratio', () => {
    const base = modelAwareStandoffKm(null, 0.1);

    for (const aspect of [0, -2]) {
      expect(modelAwareStandoffKm(null, 0.1, { fovRad: 0.5, aspect })).toEqual(base);
    }
  });

  it('fits the bounding sphere (margin 1.1) inside a narrow field of view', () => {
    // radius 1 km, fov 0.2 rad, aspect 1: half angle 0.1, fit = 1.1 / sin(0.1) = 11.02 km > 3 km floor
    const r = modelAwareStandoffKm(null, 1, { fovRad: 0.2, aspect: 1 });

    expect(r?.minStandoff).toBeCloseTo(1.1 / Math.sin(0.1), 9);
    expect(r?.framing).toBeCloseTo(1.5 * (1.1 / Math.sin(0.1)), 9);
  });
});

describe('jday validation', () => {
  it('accepts year 0 and day 0 boundary values', () => {
    expect(jday(0, 1, 0, 0, 0, 0)).toBe(1721043.5);
  });

  it('computes J2000 and fractional days', () => {
    // J2000.0 = 2000-01-01 12:00 UTC = JD 2451545.0 (published)
    expect(jday(2000, 1, 1, 12, 0, 0)).toBeCloseTo(2451545.0, 9);
    // 18:30:36 -> (18 + 30/60 + 36/3600) / 24 of a day after 0h (JD 2451544.5)
    expect(jday(2000, 1, 1, 18, 30, 36)).toBeCloseTo(2451544.5 + (18 + 30 / 60 + 36 / 3600) / 24, 9);
  });

  it('rejects each negative component with the negative-value message', () => {
    expect(() => jday(-1, 1, 1, 0, 0, 0)).toThrow('Invalid negative value');
    expect(() => jday(2000, 0, 1, 0, 0, 0)).toThrow('Invalid negative value');
    expect(() => jday(2000, 1, -1, 0, 0, 0)).toThrow('Invalid negative value');
    expect(() => jday(2000, 1, 1, -1, 0, 0)).toThrow('Invalid negative value');
    expect(() => jday(2000, 1, 1, 0, -1, 0)).toThrow('Invalid negative value');
    expect(() => jday(2000, 1, 1, 0, 0, -1)).toThrow('Invalid negative value');
  });

  it('rejects out-of-range upper values with a message naming the field', () => {
    expect(() => jday(2000, 13, 1, 0, 0, 0)).toThrow('Invalid month value');
    expect(() => jday(2000, 1, 32, 0, 0, 0)).toThrow('Invalid day value');
    expect(() => jday(2000, 1, 1, 24, 0, 0)).toThrow('Invalid hour value');
    expect(() => jday(2000, 1, 1, 0, 60, 0)).toThrow('Invalid minute value');
    expect(() => jday(2000, 1, 1, 0, 0, 61)).toThrow('Invalid second value');
  });

  it('accepts the largest valid values (day 31, hour 23, minute 59, leap second 60)', () => {
    expect(jday(2000, 12, 31, 23, 59, 60)).toBe(2451910.5);
  });
});

describe('dateFromJday validation and leap years', () => {
  it('rejects a negative year and out-of-range days with their messages', () => {
    expect(() => dateFromJday(-1, 1)).toThrow('Invalid negative value');
    expect(() => dateFromJday(2023, 0)).toThrow('Invalid day value');
    expect(() => dateFromJday(2024, 367)).toThrow('Invalid day value');
    expect(() => dateFromJday(2023, 367)).toThrow('Invalid day value');
  });

  it('allows day 366 in a leap year (divisible by 4, e.g. 2024) and returns 31 December', () => {
    expect(dateFromJday(2024, 366).toISOString()).toBe('2024-12-31T00:00:00.000Z');
  });

  it('allows day 366 in a year divisible by 400 (2000)', () => {
    expect(dateFromJday(2000, 366).toISOString()).toBe('2000-12-31T00:00:00.000Z');
  });

  it('rejects day 366 in a century year not divisible by 400 (1900, 2100)', () => {
    expect(() => dateFromJday(1900, 366)).toThrow('Invalid day value');
    expect(() => dateFromJday(2100, 366)).toThrow('Invalid day value');
  });

  it('rejects day 366 in an ordinary non-leap year (2023) and accepts day 365', () => {
    expect(() => dateFromJday(2023, 366)).toThrow('Invalid day value');
    expect(dateFromJday(2023, 365).toISOString()).toBe('2023-12-31T00:00:00.000Z');
  });
});

describe('flat map helpers', () => {
  const R = 1000;
  const mapW = 2 * Math.PI * R;

  it('picks the map copy nearest the camera pan centre', () => {
    // lon 0.5 rad -> rawX 500; copies at 500 + k * mapW; centre 7000 -> nearest is k = 1
    const x = eciToFlatMapX(Math.cos(0.5), Math.sin(0.5), 0, R, 7000);

    expect(x).toBeCloseTo(500 + mapW, 6);
    expect(Math.abs(x - 7000)).toBeLessThanOrEqual(mapW / 2);
  });

  it('picks the copy left of a negative pan centre', () => {
    const x = eciToFlatMapX(Math.cos(0.5), Math.sin(0.5), 0, R, -6000);

    expect(x).toBeCloseTo(500 - mapW, 6);
  });

  it('does not discard a fragment whose interpolated X differs by well under 2 percent of the map width', () => {
    const recomputed = eciToFlatMapX(1, 0.5, 0, R, 0);

    expect(shouldDiscardFlatMapFragment(recomputed + 0.015 * mapW, [1, 0.5], 0, R, 0)).toBe(false);
    expect(shouldDiscardFlatMapFragment(recomputed - 0.015 * mapW, [1, 0.5], 0, R, 0)).toBe(false);
  });

  it('discards a fragment whose interpolated X differs by more than 2 percent of the map width', () => {
    const recomputed = eciToFlatMapX(1, 0.5, 0, R, 0);

    expect(shouldDiscardFlatMapFragment(recomputed + 0.025 * mapW, [1, 0.5], 0, R, 0)).toBe(true);
  });

  it('does not discard when the divergence is exactly the 2 percent threshold', () => {
    const recomputed = eciToFlatMapX(1, 0, 0, R, 0);
    const interpolated = recomputed + mapW * 0.02;

    expect(Math.abs(interpolated - recomputed)).toBe(mapW * 0.02);
    expect(shouldDiscardFlatMapFragment(interpolated, [1, 0], 0, R, 0)).toBe(false);
  });
});

describe('dateToLocalInIso', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('shifts the wall-clock time by the local UTC offset (UTC-5 shows 07:00 for 12:00Z)', () => {
    vi.spyOn(Date.prototype, 'getTimezoneOffset').mockReturnValue(300);

    expect(dateToLocalInIso(new Date('2024-01-15T12:00:00.000Z')).startsWith('2024-01-15 07:00:00')).toBe(true);
  });

  it('shifts forward for zones east of UTC (UTC+5:30 shows 17:30 for 12:00Z)', () => {
    vi.spyOn(Date.prototype, 'getTimezoneOffset').mockReturnValue(-330);

    expect(dateToLocalInIso(new Date('2024-01-15T12:00:00.000Z')).startsWith('2024-01-15 17:30:00')).toBe(true);
  });
});
