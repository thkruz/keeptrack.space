import { computeHorizonMask, EARTH_RADIUS_M, type ElevationProvider, K_RADAR, reduceHorizonMask } from '../terrain-horizon';

/*
 * Pins the exact output of reduceHorizonMask on fixed profiles (vertex lists are rounded to 0.001 degrees
 * by the function itself) and the option defaults of computeHorizonMask, so that internal restructuring
 * of either function is caught.
 */

const N = 180;
const az = Float64Array.from({ length: N }, (_, i) => i * 2);
const smooth = Float64Array.from(az, (a) => 5 + 4 * Math.sin((a * Math.PI) / 90));
const jag = Float64Array.from(az, (_, i) => ((i * 37) % 11) * 1.3 - 2);
const spike = Float64Array.from(az, (_, i) => (i === 100 ? 60 : 1));
const valley = Float64Array.from(az, (_, i) => (i > 60 && i < 70 ? 0.5 : 12));

const CASES: Record<string, { y: Float64Array; options: object }> = {
  smooth: { y: smooth, options: {} },
  smoothSmallBudget: { y: smooth, options: { maxVertices: 5 } },
  jag: { y: jag, options: {} },
  jagBudget: { y: jag, options: { maxVertices: 6, maxUnderDeg: 0.05 } },
  spike: { y: spike, options: { maxVertices: 4 } },
  valley: { y: valley, options: { maxVertices: 8, targetOverDeg: 0.01 } },
  tight: { y: smooth, options: { maxVertices: 3, maxUnderDeg: 0.01 } },
};

const EXPECTED: Record<string, { v: number[][]; u: number; o: number; r: number }> = {
  smooth: {
    v: [
      [0, 5],
      [14, 6.878],
      [24, 7.973],
      [34, 8.709],
      [44, 8.998],
      [56, 8.709],
      [68, 7.779],
      [78, 6.627],
      [98, 3.898],
      [106, 2.881],
      [114, 2.028],
      [120, 1.536],
      [128, 1.119],
      [136, 1.003],
      [144, 1.196],
      [152, 1.684],
      [158, 2.222],
      [166, 3.123],
      [198, 7.352],
      [212, 8.596],
      [220, 8.94],
      [226, 8.998],
      [232, 8.882],
      [240, 8.465],
      [250, 7.572],
      [260, 6.369],
      [282, 3.374],
      [290, 2.429],
      [300, 1.536],
      [306, 1.196],
      [310, 1.061],
      [316, 1.003],
      [320, 1.061],
      [326, 1.292],
      [332, 1.684],
      [338, 2.222],
      [344, 2.881],
    ],
    u: 0.08918587156974311,
    o: 0.04524301442688805,
    r: 0.03159072005569285,
  },
  smoothSmallBudget: {
    v: [
      [0, 5.693],
      [44, 10.261],
      [120, 2.107],
      [212, 8.964],
      [240, 8.833],
    ],
    u: 0.09967675453563185,
    o: 5.940564345382166,
    r: 2.5771911039483837,
  },
  jag: {
    v: [
      [0, 0],
      [4, 8.4],
      [10, 9.701],
      [12, 0.601],
      [16, 11],
      [20, 7.1],
      [22, 0],
      [26, 8.4],
      [32, 9.701],
      [34, 0.601],
      [38, 11],
      [42, 7.1],
      [44, 0],
      [48, 8.4],
      [54, 9.701],
      [56, 0.601],
      [60, 11],
      [64, 7.1],
      [66, 0],
      [70, 8.4],
      [76, 9.701],
      [78, 0.601],
      [82, 11],
      [86, 7.1],
      [88, 0],
      [92, 8.4],
      [104, 11],
      [108, 7.1],
      [110, 0],
      [114, 8.4],
      [120, 9.701],
      [122, 0.601],
      [126, 11],
      [130, 7.1],
      [132, 0],
      [136, 8.4],
      [148, 11],
      [152, 7.1],
      [154, 0],
      [158, 8.4],
      [170, 11],
      [174, 7.1],
      [176, 0],
      [180, 8.4],
      [192, 11],
      [196, 7.1],
      [198, 0],
      [202, 8.4],
      [214, 11],
      [218, 7.1],
      [220, 0],
      [224, 8.4],
      [236, 11],
      [240, 7.1],
      [258, 11],
      [262, 7.1],
      [264, 0],
      [268, 8.4],
      [280, 11],
      [284, 7.1],
      [286, 0],
      [290, 8.4],
      [302, 11],
      [306, 7.1],
      [308, 0],
      [312, 8.4],
      [324, 11],
      [328, 7.1],
      [330, 0],
      [334, 8.4],
      [346, 11],
      [356, 8.4],
    ],
    u: 1.7763568394002505e-15,
    o: 9.533333333333333,
    r: 4.68109809755358,
  },
  jagBudget: {
    v: [
      [0, 5.181],
      [4, 8.4],
      [16, 12.05],
      [120, 14.479],
      [240, 10.921],
      [346, 16.274],
    ],
    u: 0.04957142857142749,
    o: 15.769000000000002,
    r: 9.126596163550394,
  },
  spike: {
    v: [
      [0, 1],
      [120, 1],
      [200, 60],
      [240, 1],
    ],
    u: 0,
    o: 57.525,
    r: 19.175,
  },
  valley: {
    v: [
      [0, 12],
      [120, 12],
      [122, 0.5],
      [138, 0.5],
      [140, 12],
      [240, 12],
    ],
    u: 0,
    o: 0,
    r: 0,
  },
  tight: {
    v: [
      [0, 10.373],
      [120, 7.646],
      [240, 9.202],
    ],
    u: 0.009487581473093698,
    o: 8.941237581473093,
    r: 4.960252954950977,
  },
};

describe('reduceHorizonMask pinned outputs', () => {
  it.each(Object.keys(CASES))('reduces the %s profile to the recorded vertices and error figures', (name) => {
    const { y, options } = CASES[name];
    const result = reduceHorizonMask(az, y, options);
    const want = EXPECTED[name];

    expect(result.vertices.map((p) => [p.startAz, p.minEl])).toEqual(want.v);
    expect(result.vertices.every((p) => p.stopAz === p.startAz)).toBe(true);
    expect(result.maxUnderDeg).toBeCloseTo(want.u, 9);
    expect(result.maxOverDeg).toBeCloseTo(want.o, 9);
    expect(result.rmsDeg).toBeCloseTo(want.r, 9);
  });

  it('rejects fewer than three rays and mismatched arrays', () => {
    expect(() => reduceHorizonMask([0, 1], [1, 2])).toThrow('need at least 3 rays');
    expect(() => reduceHorizonMask([0, 1, 2], [1, 2])).toThrow('matching arrays');
  });

  it('never returns fewer than three vertices, even when asked for fewer', () => {
    expect(reduceHorizonMask(az, smooth, { maxVertices: 1 }).vertices.length).toBe(3);
  });

  it('handles the minimum of three rays', () => {
    const r = reduceHorizonMask([0, 120, 240], [1, 2, 3]);

    expect(r.vertices.map((p) => [p.startAz, p.minEl])).toEqual([
      [0, 1],
      [120, 2],
      [240, 3],
    ]);
  });
});

describe('computeHorizonMask option defaults', () => {
  const flat = (resolutionM: number): ElevationProvider => ({
    metadata: { name: 'flat', verticalDatum: 'synthetic', resolutionM, attribution: 'none' },
    heightAt: () => 100,
    heightsAt: (_lats, _lons, out, count) => {
      for (let i = 0; i < count; i++) {
        out[i] = 0;
      }
    },
  });
  const site = { latDeg: 10, lonDeg: 20, mountHeightM: 5 };

  it('fills every option from the documented defaults and derives the range step from the resolution', () => {
    const p = computeHorizonMask(flat(40), site, { azimuthStepDeg: 180 });

    expect(p.options).toEqual({
      maxRangeM: 150_000,
      azimuthStepDeg: 180,
      refractionK: K_RADAR,
      clearRadiusM: 100,
      rangeStepM: 20,
      earthRadiusM: EARTH_RADIUS_M,
    });
    expect(p.azimuthsDeg.length).toBe(2);
    // The site ground comes from heightAt, and the antenna sits mountHeightM above it.
    expect(p.groundHeightM).toBe(100);
    expect(p.antennaHeightM).toBe(105);
  });

  it('never uses a range step below 5 m', () => {
    const p = computeHorizonMask(flat(2), site, { azimuthStepDeg: 180, maxRangeM: 1000 });

    expect(p.options.rangeStepM).toBe(5);
  });

  it('honours every explicit option and a supplied ground height', () => {
    const p = computeHorizonMask(
      flat(40),
      { ...site, groundHeightM: 7 },
      { maxRangeM: 2000, azimuthStepDeg: 90, refractionK: 1, clearRadiusM: 30, rangeStepM: 25, earthRadiusM: 6_000_000 }
    );

    expect(p.options).toEqual({ maxRangeM: 2000, azimuthStepDeg: 90, refractionK: 1, clearRadiusM: 30, rangeStepM: 25, earthRadiusM: 6_000_000 });
    expect(p.groundHeightM).toBe(7);
    expect(p.antennaHeightM).toBe(12);
    expect(Array.from(p.azimuthsDeg)).toEqual([0, 90, 180, 270]);
  });

  it.each([
    ['azimuthStepDeg', { azimuthStepDeg: 0 }],
    ['rangeStepM', { rangeStepM: -1 }],
    ['maxRangeM', { maxRangeM: 0 }],
    ['refractionK', { refractionK: Number.NaN }],
  ])('rejects a non-positive %s', (_name, options) => {
    expect(() => computeHorizonMask(flat(40), site, options)).toThrow('must be positive');
  });

  it('scans from the larger of the clear radius and the range step', () => {
    const wall: ElevationProvider = {
      ...flat(40),
      heightsAt: (_lats, _lons, out, count) => {
        for (let i = 0; i < count; i++) {
          out[i] = 500;
        }
      },
    };
    const p = computeHorizonMask(wall, { ...site, groundHeightM: 0 }, { azimuthStepDeg: 180, maxRangeM: 1000, clearRadiusM: 50, rangeStepM: 200, refractionK: 1 });

    // First sample is at 200 m (the step beats the 50 m clear radius); a flat 500 m wall rises most steeply there.
    expect(p.limitingDistanceM[0]).toBe(200);
    expect(p.elevationDeg[0]).toBeGreaterThan(60);
  });
});
