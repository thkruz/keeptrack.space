import { computeHorizonMask, EARTH_RADIUS_M, type ElevationProvider, elevationAngleRad, interpolateMaskEl, K_OPTICAL, K_RADAR, reduceHorizonMask } from '../terrain-horizon';

const DEG = Math.PI / 180;

interface Recorded {
  calls: number;
  counts: number[];
  lats: number[][];
  lons: number[][];
}

/** Provider that records what the scan asks for and answers with `height(lat, lon)`. */
const recordingProvider = (height: (lat: number, lon: number) => number = () => 0, resolutionM = 20): { provider: ElevationProvider; rec: Recorded } => {
  const rec: Recorded = { calls: 0, counts: [], lats: [], lons: [] };
  const provider: ElevationProvider = {
    metadata: { name: 'synthetic', verticalDatum: 'synthetic', resolutionM, attribution: 'none' },
    heightAt: (lat, lon) => height(lat, lon),
    heightsAt: (lats, lons, out, count) => {
      rec.calls++;
      rec.counts.push(count);
      rec.lats.push(Array.from(lats.subarray(0, count)));
      rec.lons.push(Array.from(lons.subarray(0, count)));
      for (let i = 0; i < count; i++) {
        out[i] = height(lats[i], lons[i]);
      }
    },
  };

  return { provider, rec };
};

describe('elevationAngleRad', () => {
  // Independent form: vector from the antenna (on the axis at radius Re + h0) to the point (radius Re + h at
  // angle theta); elevation is asin of the vertical component over the chord length.
  const viaChord = (s: number, h: number, h0: number, re: number): number => {
    const theta = s / re;
    const dy = (re + h) * Math.cos(theta) - (re + h0);
    const dx = (re + h) * Math.sin(theta);

    return Math.asin(dy / Math.hypot(dx, dy));
  };

  it('is minus half the central angle for sea-level points seen from sea level', () => {
    const s = 100_000;

    expect(elevationAngleRad(s, 0, 0, EARTH_RADIUS_M)).toBeCloseTo(-s / EARTH_RADIUS_M / 2, 9);
  });

  it('matches the chord form for a raised target (the horizontal term uses the target radius)', () => {
    const cases: [number, number, number, number][] = [
      [20_000, 3000, 10, EARTH_RADIUS_M],
      [50_000, 8000, 1500, K_RADAR * EARTH_RADIUS_M],
      [5_000, 2_000_000, 0, K_OPTICAL * EARTH_RADIUS_M],
    ];

    for (const [s, h, h0, re] of cases) {
      expect(elevationAngleRad(s, h, h0, re)).toBeCloseTo(viaChord(s, h, h0, re), 10);
    }
  });

  it('is 45 degrees for a point whose height difference equals its distance on a huge sphere', () => {
    expect(elevationAngleRad(1000, 1000, 0, 1e12)).toBeCloseTo(Math.PI / 4, 6);
  });
});

describe('computeHorizonMask sampling', () => {
  const equator = { latDeg: 0, lonDeg: 0, mountHeightM: 0, groundHeightM: 0 };

  it('samples from the clear radius to the maximum range at the range step, one provider call per ray', () => {
    const { provider, rec } = recordingProvider();

    const p = computeHorizonMask(provider, equator, { maxRangeM: 1000, clearRadiusM: 250, rangeStepM: 100, azimuthStepDeg: 90 });

    // Distances 250, 350, ..., 950: floor((1000 - 250) / 100) + 1 = 8 samples.
    expect(rec.calls).toBe(4);
    expect(rec.counts).toEqual([8, 8, 8, 8]);
    // Ray 0 points north from the equator, so latitude is distance / R.
    const dist = rec.lats[0].map((lat) => lat * DEG * EARTH_RADIUS_M);

    for (let i = 0; i < 8; i++) {
      expect(dist[i]).toBeCloseTo(250 + 100 * i, 3);
    }

    expect(Array.from(p.azimuthsDeg)).toEqual([0, 90, 180, 270]);
  });

  it('starts at the range step when the clear radius is smaller than it', () => {
    const { provider, rec } = recordingProvider();

    computeHorizonMask(provider, equator, { maxRangeM: 1000, clearRadiusM: 10, rangeStepM: 100, azimuthStepDeg: 180 });

    expect(rec.counts).toEqual([10, 10]);
    expect(rec.lats[0][0] * DEG * EARTH_RADIUS_M).toBeCloseTo(100, 3);
    expect(rec.lats[0][9] * DEG * EARTH_RADIUS_M).toBeCloseTo(1000, 3);
  });

  it('turns the azimuth of ray r into r times the step and heads east for 90 degrees', () => {
    const { provider, rec } = recordingProvider();
    const p = computeHorizonMask(provider, equator, { maxRangeM: 2000, clearRadiusM: 1000, rangeStepM: 1000, azimuthStepDeg: 45 });

    expect(Array.from(p.azimuthsDeg)).toEqual([0, 45, 90, 135, 180, 225, 270, 315]);
    // Ray 2 (due east along the equator): latitude stays 0, longitude is distance / R.
    expect(rec.lats[2][0]).toBeCloseTo(0, 9);
    expect(rec.lons[2][0] * DEG * EARTH_RADIUS_M).toBeCloseTo(1000, 3);
    // Ray 6 (due west).
    expect(rec.lons[6][1] * DEG * EARTH_RADIUS_M).toBeCloseTo(-2000, 3);
    // Ray 4 (due south).
    expect(rec.lats[4][0] * DEG * EARTH_RADIUS_M).toBeCloseTo(-1000, 3);
  });

  it('reports the nearest sample when several samples have the same elevation', () => {
    const { provider } = recordingProvider(() => Infinity);
    const p = computeHorizonMask(provider, equator, { maxRangeM: 500, clearRadiusM: 100, rangeStepM: 100, azimuthStepDeg: 180 });

    expect(p.limitingDistanceM[0]).toBe(100);
    expect(p.limitingDistanceM[1]).toBe(100);
    expect(p.elevationDeg[0]).toBeCloseTo(45, 9);
  });
});

describe('computeHorizonMask longitude normalisation', () => {
  const step = 500_000;
  const options = { maxRangeM: 3 * step, clearRadiusM: 0, rangeStepM: step, azimuthStepDeg: 90 };
  const lonAfter = (s: number): number => s / EARTH_RADIUS_M / DEG;

  it('wraps eastward longitudes past 180 to the negative side', () => {
    const { provider, rec } = recordingProvider();

    computeHorizonMask(provider, { latDeg: 0, lonDeg: 170, mountHeightM: 0, groundHeightM: 0 }, options);

    // Ray 1 is due east: 170 + 4.49 = 174.49, 178.99, 183.48 -> -176.52.
    const lons = rec.lons[1];

    expect(lons[0]).toBeCloseTo(170 + lonAfter(step), 6);
    expect(lons[1]).toBeCloseTo(170 + lonAfter(2 * step), 6);
    expect(lons[2]).toBeCloseTo(170 + lonAfter(3 * step) - 360, 6);
  });

  it('wraps westward longitudes past -180 to the positive side', () => {
    const { provider, rec } = recordingProvider();

    computeHorizonMask(provider, { latDeg: 0, lonDeg: -170, mountHeightM: 0, groundHeightM: 0 }, options);

    const lons = rec.lons[3];

    expect(lons[0]).toBeCloseTo(-170 - lonAfter(step), 6);
    expect(lons[2]).toBeCloseTo(-170 - lonAfter(3 * step) + 360, 6);
  });

  it('keeps +180 as +180 and -180 as -180 (the antimeridian keeps the sign of the site)', () => {
    const east = recordingProvider();
    const west = recordingProvider();

    // Due north from the antimeridian: the longitude does not change.
    computeHorizonMask(east.provider, { latDeg: 0, lonDeg: 180, mountHeightM: 0, groundHeightM: 0 }, options);
    computeHorizonMask(west.provider, { latDeg: 0, lonDeg: -180, mountHeightM: 0, groundHeightM: 0 }, options);

    for (const lon of east.rec.lons[0]) {
      expect(lon).toBe(180);
    }

    for (const lon of west.rec.lons[0]) {
      expect(lon).toBe(-180);
    }
  });

  it('leaves longitudes inside the range unchanged', () => {
    const { provider, rec } = recordingProvider();

    computeHorizonMask(provider, { latDeg: 0, lonDeg: 10, mountHeightM: 0, groundHeightM: 0 }, options);

    expect(rec.lons[1][0]).toBeCloseTo(10 + lonAfter(step), 6);
  });
});

describe('computeHorizonMask options', () => {
  const site = { latDeg: 0, lonDeg: 0, mountHeightM: 0, groundHeightM: 0 };
  const big = { maxRangeM: 100_000, clearRadiusM: 100, azimuthStepDeg: 180 };

  it('defaults the range step to half the data resolution, at least 5 m', () => {
    expect(computeHorizonMask(recordingProvider(() => 0, 30_000).provider, site, big).options.rangeStepM).toBe(15_000);
    expect(computeHorizonMask(recordingProvider(() => 0, 4000).provider, site, big).options.rangeStepM).toBe(2000);
    expect(computeHorizonMask(recordingProvider(() => 0, 4).provider, { ...site }, { ...big, maxRangeM: 100 }).options.rangeStepM).toBe(5);
  });

  it('keeps an explicit range step whatever the resolution', () => {
    expect(computeHorizonMask(recordingProvider(() => 0, 20).provider, site, { ...big, rangeStepM: 30_000 }).options.rangeStepM).toBe(30_000);
  });

  it('fills the other defaults', () => {
    const p = computeHorizonMask(recordingProvider(() => 0, 100_000).provider, site, {});

    expect(p.options.maxRangeM).toBe(150_000);
    expect(p.options.azimuthStepDeg).toBe(0.5);
    expect(p.options.refractionK).toBe(K_RADAR);
    expect(p.options.clearRadiusM).toBe(100);
    expect(p.options.earthRadiusM).toBe(EARTH_RADIUS_M);
    expect(p.azimuthsDeg.length).toBe(720);
  });

  it('rejects each non-positive or non-numeric option with the same message', () => {
    const provider = recordingProvider().provider;
    const message = 'computeHorizonMask: azimuthStepDeg, rangeStepM, maxRangeM and refractionK must be positive';
    const bad = [0, -1, Number.NaN];
    const names = ['azimuthStepDeg', 'rangeStepM', 'maxRangeM', 'refractionK'] as const;

    for (const name of names) {
      for (const value of bad) {
        expect(() => computeHorizonMask(provider, site, { maxRangeM: 1000, rangeStepM: 100, azimuthStepDeg: 180, [name]: value })).toThrow(message);
      }
    }
  });

  it('accepts the smallest positive value of each option', () => {
    const { provider, rec } = recordingProvider();

    const p = computeHorizonMask(provider, site, { maxRangeM: 100, rangeStepM: 100, azimuthStepDeg: 180, refractionK: 1e-6 });

    expect(Array.from(p.azimuthsDeg)).toEqual([0, 180]);
    expect(rec.calls).toBe(2);
    expect(rec.counts).toEqual([1, 1]);
  });
});

describe('interpolateMaskEl', () => {
  const v3 = [
    { startAz: 10, stopAz: 10, minEl: 2 },
    { startAz: 130, stopAz: 130, minEl: 8 },
    { startAz: 250, stopAz: 250, minEl: 5 },
  ];

  it('interpolates linearly between two vertices', () => {
    expect(interpolateMaskEl(v3, 70)).toBeCloseTo(5, 12);
    expect(interpolateMaskEl(v3, 190)).toBeCloseTo(6.5, 12);
  });

  it('returns the vertex value exactly at a vertex azimuth', () => {
    const v = [
      { startAz: 10, stopAz: 10, minEl: 0.7 },
      { startAz: 130, stopAz: 130, minEl: 0.1 },
      { startAz: 250, stopAz: 250, minEl: 0.4 },
    ];

    expect(interpolateMaskEl(v, 130)).toBe(0.1);
    expect(interpolateMaskEl(v, 10)).toBe(0.7);
  });

  it('wraps from the last vertex to the first, after the last vertex', () => {
    // 250 -> 370 (= 10): from 5 to 2 over 120 degrees; at 300 that is 50 / 120 of the way.
    expect(interpolateMaskEl(v3, 300)).toBeCloseTo(5 + ((2 - 5) * 50) / 120, 12);
  });

  it('wraps from the last vertex to the first, before the first vertex', () => {
    // az 5 is 115 degrees after the last vertex at 250 - 360 = -110.
    expect(interpolateMaskEl(v3, 5)).toBeCloseTo(5 + ((2 - 5) * 115) / 120, 12);
  });

  it('returns the only vertex value for a one-vertex mask', () => {
    expect(interpolateMaskEl([{ startAz: 10, stopAz: 10, minEl: 3 }], 50)).toBe(3);
  });
});

describe('reduceHorizonMask input checks', () => {
  const message = 'reduceHorizonMask: need at least 3 rays and matching arrays';

  it('rejects fewer than three rays', () => {
    expect(() => reduceHorizonMask([0, 120], [1, 2])).toThrow(message);
    expect(() => reduceHorizonMask([], [])).toThrow(message);
  });

  it('rejects arrays of different length', () => {
    expect(() => reduceHorizonMask([0, 90, 180, 270], [1, 2, 3])).toThrow(message);
    expect(() => reduceHorizonMask([0, 90, 180], [1, 2, 3, 4])).toThrow(message);
  });

  it('accepts exactly three rays', () => {
    const r = reduceHorizonMask([0, 120, 240], [1, 2, 3]);

    expect(r.vertices.map((v) => v.startAz)).toEqual([0, 120, 240]);
    expect(r.vertices.map((v) => v.minEl)).toEqual([1, 2, 3]);
    expect(r.maxUnderDeg).toBe(0);
    expect(r.maxOverDeg).toBe(0);
    expect(r.rmsDeg).toBe(0);
  });
});

describe('reduceHorizonMask vertex selection', () => {
  const az12 = Array.from({ length: 12 }, (_, i) => i * 10);
  const zeros = () => new Array<number>(12).fill(0);
  const starts = (r: { vertices: { startAz: number }[] }) => r.vertices.map((v) => v.startAz);

  it('seeds the highest ray as a vertex and returns vertices sorted by azimuth', () => {
    // Seeds are rays 0, 4, 8 (y 20, 20, 0). Ray 2 is the highest (21); the worst gap below the profile would
    // be ray 6 (15 against a chord of 10). With room for one more vertex the peak must be the one chosen.
    const y = zeros();

    y[0] = 20;
    y[2] = 21;
    y[4] = 20;
    y[6] = 15;

    const r = reduceHorizonMask(az12, y, { maxVertices: 4 });

    expect(starts(r)).toEqual([0, 20, 40, 80]);
  });

  it('does not add the peak when the vertex budget is already used by the three seeds', () => {
    const y = zeros();

    y[2] = 21;

    const r = reduceHorizonMask(az12, y, { maxVertices: 3 });

    expect(starts(r)).toEqual([0, 40, 80]);
  });

  it('takes the first ray as the peak when two rays are equally high', () => {
    const y = zeros();

    y[1] = 30;
    y[10] = 30;

    const r = reduceHorizonMask(az12, y, { maxVertices: 4 });

    expect(starts(r)).toEqual([0, 10, 40, 80]);
  });

  it('adds vertices at the peak and in the valleys beside it until the profile is matched', () => {
    const y = zeros();

    y[6] = 10;

    const r = reduceHorizonMask(az12, y);

    expect(starts(r)).toEqual([0, 40, 50, 60, 70, 80]);
    expect(r.vertices.map((v) => v.minEl)).toEqual([0, 0, 0, 10, 0, 0]);
    expect(r.maxUnderDeg).toBe(0);
    expect(r.maxOverDeg).toBe(0);
    expect(r.rmsDeg).toBe(0);
  });

  it('stops adding valley vertices once the over-error is within the target', () => {
    const y = zeros();

    y[6] = 10;

    const r = reduceHorizonMask(az12, y, { targetOverDeg: 20 });

    expect(starts(r)).toEqual([0, 40, 60, 80]);
    expect(r.maxOverDeg).toBeCloseTo(5, 12);
  });

  it('treats an over-error exactly equal to the target as acceptable', () => {
    const y = zeros();

    y[6] = 10;

    const r = reduceHorizonMask(az12, y, { targetOverDeg: 5 });

    expect(starts(r)).toEqual([0, 40, 60, 80]);
  });

  it('fixes an under-error before an over-error, and the first of two equal under-errors', () => {
    // Seeds 0, 4, 8, peak 10 (9). Rays 5 and 7 stand 3 above the chord of zero; with maxUnder 1 the first (5) is added.
    const y = zeros();

    y[5] = 3;
    y[7] = 3;
    y[10] = 9;

    const r = reduceHorizonMask(az12, y, { maxVertices: 5, maxUnderDeg: 1 });

    expect(starts(r)).toEqual([0, 40, 50, 80, 100]);
  });

  it('adds the first of two equal over-errors', () => {
    // Seeds 0, 4, 8 and peak 10 (9). Rays 9 and 11 sit 4.5 below the chords to the peak; the first (9) is added.
    const y = zeros();

    y[10] = 9;

    const r = reduceHorizonMask(az12, y, { maxVertices: 5 });

    expect(starts(r)).toEqual([0, 40, 80, 90, 100]);
  });

  it('does not treat an under-error equal to the limit as a violation', () => {
    const y = zeros();

    y[2] = 10;
    y[6] = 5;

    const r = reduceHorizonMask(az12, y, { maxVertices: 5, maxUnderDeg: 5 });

    // Ray 6 is exactly 5 above its chord (0), which is allowed; the over-error beside the peak (ray 1) is fixed instead.
    expect(starts(r)).toEqual([0, 10, 20, 40, 80]);
    expect(r.vertices.map((v) => v.minEl)).toEqual([0, 0, 10, 0, 0]);
  });

  it('adds nothing when the profile is already matched, even for a negative tolerance', () => {
    const flat = zeros();

    expect(starts(reduceHorizonMask(az12, flat, { maxUnderDeg: -1 }))).toEqual([0, 40, 80]);
    expect(starts(reduceHorizonMask(az12, flat, { targetOverDeg: -1 }))).toEqual([0, 40, 80]);
  });

  it('interpolates across the wrap from the last vertex to ray 0 when it measures the error', () => {
    // Seeds 0, 4, 8 and peak 10 (y 9). The wrapped chord from ray 10 (9) to ray 0 (0) is 4.5 at ray 11, so ray 11 needs no vertex.
    const y = zeros();

    y[10] = 9;
    y[11] = 4.5;

    const r = reduceHorizonMask(az12, y);

    expect(starts(r)).toContain(90);
    expect(starts(r)).not.toContain(110);
    expect(r.maxUnderDeg).toBeCloseTo(0, 9);
  });
});

describe('reduceHorizonMask lifting when the vertex budget is too small', () => {
  const az6 = [0, 60, 120, 180, 240, 300];

  it('lifts both ends of the offending segment by the excess over the allowed under-error', () => {
    // Seeds are rays 0, 2, 4 and no more fit. Ray 3 is 10 high against a chord of 0: excess 10 - 0 - 0.5 = 9.5.
    const r = reduceHorizonMask(az6, [0, 0, 0, 10, 0, 0], { maxVertices: 3, maxUnderDeg: 0.5 });

    expect(r.vertices).toEqual([
      { startAz: 0, stopAz: 0, minEl: 0 },
      { startAz: 120, stopAz: 120, minEl: 9.5 },
      { startAz: 240, stopAz: 240, minEl: 9.5 },
    ]);
    expect(r.maxUnderDeg).toBeCloseTo(0.5, 12);
  });

  it('measures the chord between vertices of different height before lifting', () => {
    // Vertices: ray 0 (0), ray 2 (4), ray 4 (0). Ray 3 is 10; the chord from 4 to 0 at its midpoint is 2, so the excess is
    // 10 - 2 - 0.5 = 7.5: vertex 2 becomes 11.5 and vertex 4 becomes 7.5.
    const r = reduceHorizonMask(az6, [0, 0, 4, 10, 0, 0], { maxVertices: 3, maxUnderDeg: 0.5 });

    expect(r.vertices.map((v) => v.startAz)).toEqual([0, 120, 240]);
    expect(r.vertices.map((v) => v.minEl)).toEqual([0, 11.5, 7.5]);
    // Mask at the six rays: 0, 5.75, 11.5, 9.5, 7.5, 3.75 against 0, 0, 4, 10, 0, 0.
    expect(r.maxUnderDeg).toBeCloseTo(0.5, 12);
    expect(r.maxOverDeg).toBeCloseTo(7.5, 12);
    expect(r.rmsDeg).toBeCloseTo(Math.sqrt((0 + 5.75 ** 2 + 7.5 ** 2 + 0.5 ** 2 + 7.5 ** 2 + 3.75 ** 2) / 6), 12);
  });

  it('lifts across the wrap from the last vertex back to ray 0', () => {
    // Ray 5 lies on the segment from vertex ray 4 to vertex ray 0. Chord at ray 5: (y4 + y0) / 2 = 0; excess 10 - 0.5 = 9.5.
    const r = reduceHorizonMask(az6, [0, 0, 0, 0, 0, 10], { maxVertices: 3, maxUnderDeg: 0.5 });

    expect(r.vertices.map((v) => v.minEl)).toEqual([9.5, 0, 9.5]);
  });

  it('caps a lifted vertex at 89 degrees', () => {
    const r = reduceHorizonMask(az6, [0, 0, 80, 89, 80, 0], { maxVertices: 3, maxUnderDeg: 0.5 });

    for (const v of r.vertices) {
      expect(v.minEl).toBeLessThanOrEqual(89);
    }
  });

  it('lifts across the wrap using the heights of both ends of the last segment', () => {
    // Vertices are rays 0 (2), 2 (0) and 4 (6). Ray 5 lies between ray 4 (6) and ray 0 (2): chord 4, excess 10 - 4 - 0.5 = 5.5,
    // so vertex 4 becomes 11.5 and vertex 0 becomes 7.5.
    const r = reduceHorizonMask(az6, [2, 0, 0, 0, 6, 10], { maxVertices: 3, maxUnderDeg: 0.5 });

    expect(r.vertices.map((v) => v.minEl)).toEqual([7.5, 0, 11.5]);
  });

  it('does not lift a vertex that already sits on the profile, even with a zero tolerance', () => {
    const r = reduceHorizonMask(az6, [0.7, 0, 0.1, 0, 0, 0], { maxVertices: 3, maxUnderDeg: 0 });

    expect(r.vertices.map((v) => v.minEl)).toEqual([0.7, 0.1, 0]);
  });

  it('rounds vertex elevations up to 0.001 degree', () => {
    const r = reduceHorizonMask(az6, [0.1234, 0.1234, 0.1234, 0.1234, 0.1234, 0.1234], { maxVertices: 3 });

    expect(r.vertices.map((v) => v.minEl)).toEqual([0.124, 0.124, 0.124]);
  });
});
