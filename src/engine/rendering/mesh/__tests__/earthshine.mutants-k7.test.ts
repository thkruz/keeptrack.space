import {
  computeEarthshine,
  EARTH_ALBEDO,
  EARTH_RADIUS_KM,
  EARTHSHINE_ARTISTIC_GAIN,
  EARTHSHINE_COLOR_DAY,
  EARTHSHINE_COLOR_TERMINATOR,
  NADIR_COS_FULL,
  NADIR_COS_OFF,
} from '../earthshine';

// Independent smoothstep: 3t^2 - 2t^3 on the clamped linear ramp.
const smooth = (e0: number, e1: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)));

  return 3 * t * t - 2 * t * t * t;
};

// Satellite at (2000, 3000, 6000) km: |r| = 7000 km exactly, nadir = -(2, 3, 6) / 7.
const POS = [2000, 3000, 6000];
const U = [2 / 7, 3 / 7, 6 / 7];

// A unit Sun direction with u . sun = c, built from u and a unit vector w perpendicular to u.
const sunWithCos = (c: number): number[] => {
  const w = [3 / Math.sqrt(13), -2 / Math.sqrt(13), 0]; // w . u = (6 - 6) / (7 sqrt 13) = 0

  return U.map((ui, i) => c * ui + Math.sqrt(1 - c * c) * w[i]);
};

describe('computeEarthshine', () => {
  it('returns the unit nadir direction, strength and colour for a mid-terminator sun angle (cos 0.3)', () => {
    const res = computeEarthshine(POS, sunWithCos(0.3), 2);
    const lit = smooth(NADIR_COS_OFF, NADIR_COS_FULL, 0.3); // t = 2/3 -> 20/27
    const warm = 1 - smooth(0.05, NADIR_COS_FULL, 0.3); // t = 5/9 -> 1 - 425/729
    const view = (EARTH_RADIUS_KM / 7000) ** 2;

    expect(lit).toBeCloseTo(20 / 27, 12);
    expect(warm).toBeCloseTo(1 - 425 / 729, 12);
    expect(res.direction[0]).toBeCloseTo(-2 / 7, 12);
    expect(res.direction[1]).toBeCloseTo(-3 / 7, 12);
    expect(res.direction[2]).toBeCloseTo(-6 / 7, 12);
    expect(res.strength).toBeCloseTo(EARTH_ALBEDO * view * lit * EARTHSHINE_ARTISTIC_GAIN * 2, 12);
    for (let i = 0; i < 3; i++) {
      expect(res.color[i]).toBeCloseTo(EARTHSHINE_COLOR_DAY[i] + (EARTHSHINE_COLOR_TERMINATOR[i] - EARTHSHINE_COLOR_DAY[i]) * warm, 12);
    }
  });

  it('uses the full terminator colour when the sub-satellite sun cosine is at or below 0.05', () => {
    const res = computeEarthshine(POS, sunWithCos(0.0), 1);

    expect(res.color[0]).toBeCloseTo(EARTHSHINE_COLOR_DAY[2], 12);
    expect(res.color[1]).toBeCloseTo(EARTHSHINE_COLOR_TERMINATOR[1], 12);
    expect(res.color[2]).toBeCloseTo(EARTHSHINE_COLOR_TERMINATOR[2], 12);
    // lit = smoothstep(-0.1, 0.5, 0): t = 1/6 -> 3/36 - 2/216
    expect(res.strength).toBeCloseTo(EARTH_ALBEDO * (EARTH_RADIUS_KM / 7000) ** 2 * (3 / 36 - 2 / 216) * EARTHSHINE_ARTISTIC_GAIN, 12);
  });

  it('uses the full day colour and full brightness when the sun cosine is at or above 0.5', () => {
    const res = computeEarthshine(POS, sunWithCos(0.8), 1);

    expect(res.color[0]).toBeCloseTo(EARTHSHINE_COLOR_DAY[0], 12);
    expect(res.color[1]).toBeCloseTo(EARTHSHINE_COLOR_DAY[1], 12);
    expect(res.color[2]).toBeCloseTo(EARTHSHINE_COLOR_DAY[2], 12);
    expect(res.strength).toBeCloseTo(EARTH_ALBEDO * (EARTH_RADIUS_KM / 7000) ** 2 * EARTHSHINE_ARTISTIC_GAIN, 12);
  });

  it('gives no light when the Earth below is dark (cos at or below -0.1)', () => {
    expect(computeEarthshine(POS, sunWithCos(-0.5), 1).strength).toBe(0);
  });

  it('caps the view factor at 1 inside the Earth radius', () => {
    const res = computeEarthshine([0, 0, 5000], [0, 0, 1], 1);

    // nadir = (0, 0, -1), sun straight above the sub-satellite point: cos = 1
    expect(res.strength).toBeCloseTo(EARTH_ALBEDO * EARTHSHINE_ARTISTIC_GAIN, 12);
  });

  it('returns the disabled result for zero or negative gain, with a fresh direction array each time', () => {
    for (const gain of [0, -1]) {
      const res = computeEarthshine(POS, sunWithCos(0.8), gain);

      expect(res.strength).toBe(0);
      expect(res.direction).toEqual([0, 0, -1]);
      expect(res.color).toEqual([...EARTHSHINE_COLOR_DAY]);
    }
    const a = computeEarthshine(POS, sunWithCos(0.8), 0);

    a.direction[0] = 99;
    expect(computeEarthshine(POS, sunWithCos(0.8), 0).direction).toEqual([0, 0, -1]);
  });

  it('returns the disabled result for a zero or non-finite position', () => {
    expect(computeEarthshine([0, 0, 0], [0, 0, 1], 1).direction).toEqual([0, 0, -1]);
    expect(computeEarthshine([Number.POSITIVE_INFINITY, 0, 0], [0, 0, 1], 1).strength).toBe(0);
  });
});
