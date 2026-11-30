/* eslint-disable no-undefined */
import { SatMath } from '@app/app/analysis/sat-math';
import { DetailedSensor } from '@app/app/sensors/DetailedSensor';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { DISTANCE_TO_SUN } from '@app/engine/utils/constants';
import { errorManagerInstance } from '@app/engine/utils/errorManager';
import { Kilometers, Sgp4, SpaceObjectType, TemeVec3 } from '@ootk/src/main';
import { defaultSat } from '@test/environment/apiMocks';

const DEG = Math.PI / 180;

type Vec = { x: number; y: number; z: number };
const asSat = (position: Vec | undefined, velocity?: Vec | undefined, extra: object = {}) => ({ position, velocity, ...extra }) as never;

describe('SatMath.getAngleBetweenTwoSatellites', () => {
  it('returns az 0 / el 0 for identical positions', () => {
    const p = { x: 7000, y: 100, z: 5 };

    expect(SatMath.getAngleBetweenTwoSatellites(asSat(p, { x: 1, y: 2, z: 3 }), asSat({ ...p }, { x: 3, y: 2, z: 1 }))).toEqual({ az: 0, el: 0 });
  });

  it('computes the direction of r x v for distinct positions', () => {
    // r = (1,0,0), v = (0,1,0) -> r x v = (0,0,1): az = atan2(0,0) = 0, el = 90
    const out = SatMath.getAngleBetweenTwoSatellites(asSat({ x: 1, y: 0, z: 0 }, { x: 0, y: 1, z: 0 }), asSat({ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 0 }));

    expect(out.az).toBeCloseTo(0, 9);
    expect(out.el).toBeCloseTo(90, 9);
  });

  it('treats positions that differ in only one axis as distinct (x, y, z each)', () => {
    const v1 = { x: 0, y: 1, z: 2 };
    const v2 = { x: 1, y: 0, z: 0 };
    const base = { x: 5, y: 6, z: 7 };

    for (const axis of ['x', 'y', 'z'] as const) {
      const other = { ...base, [axis]: base[axis] + 1 };
      const out = SatMath.getAngleBetweenTwoSatellites(asSat(base, v1), asSat(other, v2));

      expect(out).not.toEqual({ az: 0, el: 0 });
    }
  });

  it('a missing position throws before the identical-position check (messages asserted in sat-math.bugs-f1.test.ts)', () => {
    const ok = { x: 1, y: 0, z: 0 };
    const v = { x: 0, y: 0, z: 1 };

    expect(() => SatMath.getAngleBetweenTwoSatellites(asSat(undefined, v), asSat(ok, v))).toThrow('position is undefined');
    expect(() => SatMath.getAngleBetweenTwoSatellites(asSat(ok, v), asSat(undefined, v))).toThrow('position is undefined');
  });

  it('throws for a missing sat1 velocity and a missing sat2 velocity', () => {
    const p1 = { x: 1, y: 0, z: 0 };
    const p2 = { x: 0, y: 1, z: 0 };
    const v = { x: 0, y: 0, z: 1 };

    expect(() => SatMath.getAngleBetweenTwoSatellites(asSat(p1, undefined), asSat(p2, v))).toThrow('Sat1 velocity is undefined');
    expect(() => SatMath.getAngleBetweenTwoSatellites(asSat(p1, v), asSat(p2, undefined))).toThrow('Sat2 velocity is undefined');
  });
});

describe('SatMath.getAngleBetweenSatellitesAndSun', () => {
  const sun = { x: 1e8, y: 0, z: 0 } as TemeVec3;

  it('is the angle at sat2 between the Sun and sat1 (90 deg for a perpendicular geometry)', () => {
    // sat2 -> sun = (1e8 - 7000, 0, 0); sat2 -> sat1 = (0, 1000, 0): perpendicular
    const angle = SatMath.getAngleBetweenSatellitesAndSun(asSat({ x: 7000, y: 1000, z: 0 }), asSat({ x: 7000, y: 0, z: 0 }), sun);

    expect(angle).toBeCloseTo(Math.PI / 2, 12);
  });

  it('uses every component of the offsets (reference via atan2(|a x b|, a . b))', () => {
    const p1 = { x: 3000, y: -4000, z: 5000 };
    const p2 = { x: -2000, y: 1500, z: 6000 };
    const sunV = { x: 9e7, y: 4e7, z: -3e7 } as TemeVec3;
    const a = [sunV.x - p2.x, sunV.y - p2.y, sunV.z - p2.z];
    const b = [p1.x - p2.x, p1.y - p2.y, p1.z - p2.z];
    const cross = [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
    const expected = Math.atan2(Math.hypot(...cross), a[0] * b[0] + a[1] * b[1] + a[2] * b[2]);

    expect(SatMath.getAngleBetweenSatellitesAndSun(asSat(p1), asSat(p2), sunV)).toBeCloseTo(expected, 10);
  });

  it('returns NaN when both positions coincide', () => {
    const p = { x: 1, y: 2, z: 3 };

    expect(SatMath.getAngleBetweenSatellitesAndSun(asSat(p), asSat({ ...p }), sun)).toBeNaN();
  });

  it('does not return NaN when only one coordinate differs', () => {
    for (const axis of ['x', 'y', 'z'] as const) {
      const p1 = { x: 7000, y: 100, z: 50 };
      const p2 = { ...p1, [axis]: p1[axis] + 500 };

      expect(SatMath.getAngleBetweenSatellitesAndSun(asSat(p1), asSat(p2), sun)).not.toBeNaN();
    }
  });

  it('throws the named error when a position is missing', () => {
    const p = { x: 1, y: 2, z: 3 };

    expect(() => SatMath.getAngleBetweenSatellitesAndSun(asSat(undefined), asSat(p), sun)).toThrow('Sat1 position is undefined');
    expect(() => SatMath.getAngleBetweenSatellitesAndSun(asSat(p), asSat(undefined), sun)).toThrow('Sat2 position is undefined');
    expect(() => SatMath.getAngleBetweenSatellitesAndSun(asSat(undefined), asSat(undefined), sun)).toThrow('Sat1 position is undefined');
  });
});

describe('SatMath.getDirection', () => {
  afterEach(() => vi.restoreAllMocks());

  it('passes the sat result through', () => {
    const sat = { getDirection: vi.fn(() => 'N') };
    const t = new Date(Date.UTC(2024, 0, 1));

    expect(SatMath.getDirection(sat as never, t)).toBe('N');
    expect(sat.getDirection).toHaveBeenCalledWith(t);
  });

  it('logs the failure and returns "Error" when the sat throws', () => {
    const log = vi.spyOn(errorManagerInstance, 'log').mockImplementation(() => undefined);
    const sat = {
      getDirection: () => {
        throw new Error('boom');
      },
    };

    expect(SatMath.getDirection(sat as never, new Date())).toBe('Error');
    expect(log).toHaveBeenCalledWith('Sat Direction Calculation Error: Error: boom');
  });
});

describe('SatMath.getNodalPrecessionRate / sunAngle', () => {
  afterEach(() => vi.restoreAllMocks());

  it('getNodalPrecessionRate returns what the satellite reports', () => {
    expect(SatMath.getNodalPrecessionRate({ getNodalPrecessionRate: () => -0.0421 } as never)).toBe(-0.0421);
  });

  const payload = (position: Vec, type = SpaceObjectType.PAYLOAD) => asSat(position, undefined, { type });

  it('returns the Sun angle in degrees between the Sun and the hover object, seen from the secondary', () => {
    vi.spyOn(ServiceLocator, 'getScene').mockReturnValue({ sun: { eci: { x: 1e8, y: 0, z: 0 } } } as never);

    expect(SatMath.sunAngle(payload({ x: 7000, y: 1000, z: 0 }), payload({ x: 7000, y: 0, z: 0 }))).toBeCloseTo(90, 9);
  });

  it('returns NaN when either object is missing', () => {
    vi.spyOn(ServiceLocator, 'getScene').mockReturnValue({ sun: { eci: { x: 1e8, y: 0, z: 0 } } } as never);
    const ok = payload({ x: 7000, y: 0, z: 0 });

    expect(SatMath.sunAngle(undefined as never, ok as never)).toBeNaN();
    expect(SatMath.sunAngle(ok as never, undefined)).toBeNaN();
  });

  it('returns NaN when either object is a star, and not otherwise', () => {
    vi.spyOn(ServiceLocator, 'getScene').mockReturnValue({ sun: { eci: { x: 1e8, y: 0, z: 0 } } } as never);
    const sat = payload({ x: 7000, y: 1000, z: 0 });
    const sat2 = payload({ x: 7000, y: 0, z: 0 });
    const star = payload({ x: 0, y: 0, z: 1e9 }, SpaceObjectType.STAR);

    expect(SatMath.sunAngle(star as never, sat2 as never)).toBeNaN();
    expect(SatMath.sunAngle(sat as never, star as never)).toBeNaN();
    expect(SatMath.sunAngle(star as never, star as never)).toBeNaN();
    expect(SatMath.sunAngle(sat as never, sat2 as never)).not.toBeNaN();
  });
});

describe('SatMath.sunSatEarthAngle (mutants)', () => {
  const ang = (a: number[], b: number[]) => {
    const cross = [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

    return (Math.atan2(Math.hypot(...cross), a[0] * b[0] + a[1] * b[1] + a[2] * b[2]) * 180) / Math.PI;
  };

  it('matches atan2(|a x b|, a . b) for an asymmetric geometry using every component', () => {
    const sat = { x: 1000, y: 7000, z: -2500 } as TemeVec3<Kilometers>;
    const sunP = { x: 9e7, y: -5e7, z: 3e7 } as TemeVec3<Kilometers>;
    const toSun = [sunP.x - sat.x, sunP.y - sat.y, sunP.z - sat.z];
    const toEarth = [-sat.x, -sat.y, -sat.z];

    expect(SatMath.sunSatEarthAngle(sat, sunP)).toBeCloseTo(ang(toSun, toEarth), 8);
  });

  it('is atan(1e8/7000) degrees for a satellite on +y and the Sun on +x', () => {
    const got = SatMath.sunSatEarthAngle({ x: 0, y: 7000, z: 0 } as TemeVec3<Kilometers>, { x: 1e8, y: 0, z: 0 } as TemeVec3<Kilometers>);

    expect(got).toBeCloseTo((Math.atan2(1e8, 7000) * 180) / Math.PI, 8);
  });

  it('separates y and z contributions (sat on -z, Sun on +y)', () => {
    const got = SatMath.sunSatEarthAngle({ x: 0, y: 0, z: -7000 } as TemeVec3<Kilometers>, { x: 0, y: 1e8, z: 0 } as TemeVec3<Kilometers>);

    // s2sun = (0, 1e8, 7000), s2earth = (0, 0, 7000)
    expect(got).toBeCloseTo((Math.atan2(1e8, 7000) * 180) / Math.PI, 8);
  });

  it('returns NaN when the satellite sits at the Sun position', () => {
    expect(SatMath.sunSatEarthAngle({ x: 5, y: 6, z: 7 } as TemeVec3<Kilometers>, { x: 5, y: 6, z: 7 } as TemeVec3<Kilometers>)).toBeNaN();
  });
});

describe('SatMath.getSunDirection (mutants)', () => {
  afterEach(() => vi.restoreAllMocks());

  // Astronomical Almanac low-precision Sun and the Laskar (1986) obliquity polynomial, t in units of 10 000 Julian years.
  const laskar = [84381.448, -4680.93, -1.55, 1999.25, -51.38, -249.67, -39.05, 7.12, 27.87, 5.79, 2.45];
  const reference = (jd: number): number[] => {
    const n = jd - 2451545;
    const L = (280.46 + 0.9856474 * n) % 360;
    const g = (357.528 + 0.9856003 * n) % 360;
    const lon = (L + 1.915 * Math.sin(g * DEG) + 0.02 * Math.sin(2 * g * DEG)) * DEG;
    const t = n / 3652500;
    const ob = (laskar.reduce((s, c, k) => s + c * t ** k, 0) / 3600) * DEG;

    return [DISTANCE_TO_SUN * Math.cos(lon), DISTANCE_TO_SUN * Math.cos(ob) * Math.sin(lon), DISTANCE_TO_SUN * Math.sin(ob) * Math.sin(lon)];
  };
  const mockSun = (sun: unknown) => vi.spyOn(ServiceLocator, 'getScene').mockReturnValue({ sun } as never);

  it.each([2451545, 2460000.5, 6104045, -1200955, 3277795])('matches the published formulae at JD %d', (jd) => {
    mockSun({ sunDirectionCache: { jd: 0, sunDirection: [0, 0, 0] } });
    const got = SatMath.getSunDirection(jd);
    const ref = reference(jd);

    for (let i = 0; i < 3; i++) {
      expect(Math.abs(got[i] - ref[i]) / DISTANCE_TO_SUN).toBeLessThan(1e-9);
    }
    expect(Math.hypot(got[0], got[1], got[2]) / DISTANCE_TO_SUN).toBeCloseTo(1, 9);
  });

  it('at J2000 the z/y ratio is tan of the mean obliquity 84381.448 arcsec', () => {
    mockSun({ sunDirectionCache: { jd: 0, sunDirection: [0, 0, 0] } });
    const [, y, z] = SatMath.getSunDirection(2451545);

    expect(z / y).toBeCloseTo(Math.tan((84381.448 / 3600) * DEG), 12);
  });

  it('throws when the Julian date is missing', () => {
    expect(() => SatMath.getSunDirection(0)).toThrow('Julian date is required');
    expect(() => SatMath.getSunDirection(null as never)).toThrow('Julian date is required');
  });

  it('returns the cached direction for the cached Julian date and recomputes for another', () => {
    const cached = [1, 2, 3];

    mockSun({ sunDirectionCache: { jd: 2460000.5, sunDirection: cached } });

    expect(SatMath.getSunDirection(2460000.5)).toBe(cached);
    expect(SatMath.getSunDirection(2460001.5)).not.toBe(cached);
  });

  it('stores the computed direction in the cache (and a second call returns it)', () => {
    const sun = { sunDirectionCache: { jd: 0, sunDirection: [0, 0, 0] as number[] } };

    mockSun(sun);
    const first = SatMath.getSunDirection(2460100.5);

    expect(sun.sunDirectionCache.jd).toBe(2460100.5);
    expect(sun.sunDirectionCache.sunDirection).toEqual(first);
    expect(first).toHaveLength(3);
    expect(SatMath.getSunDirection(2460100.5)).toBe(sun.sunDirectionCache.sunDirection);
  });

  it('still computes when the scene has no sun', () => {
    mockSun(undefined);
    const got = SatMath.getSunDirection(2460000.5);
    const ref = reference(2460000.5);

    expect(Math.abs(got[0] - ref[0]) / DISTANCE_TO_SUN).toBeLessThan(1e-9);
  });
});

describe('SatMath.getEci / getRae / orbit points (mutants)', () => {
  afterEach(() => vi.restoreAllMocks());

  const sat = defaultSat.clone();
  const t0 = new Date(Date.UTC(2021, 6, 22, 12, 0, 0));
  const zeroPv = { position: { x: 0, y: 0, z: 0 }, velocity: { x: 0, y: 0, z: 0 } };

  describe('getEci', () => {
    it('returns the zero state when propagation yields no position', () => {
      vi.spyOn(Sgp4, 'propagate').mockReturnValue({ position: false, velocity: { x: 1, y: 2, z: 3 } } as never);

      expect(SatMath.getEci(sat, t0)).toEqual(zeroPv);
    });

    it('returns the zero state when propagation yields no velocity', () => {
      vi.spyOn(Sgp4, 'propagate').mockReturnValue({ position: { x: 1, y: 2, z: 3 }, velocity: false } as never);

      expect(SatMath.getEci(sat, t0)).toEqual(zeroPv);
    });

    it('returns the zero state when propagation throws', () => {
      vi.spyOn(Sgp4, 'propagate').mockImplementation(() => {
        throw new Error('sgp4');
      });

      expect(SatMath.getEci(sat, t0)).toEqual(zeroPv);
    });

    it('returns the propagated state when both vectors exist', () => {
      const sv = { position: { x: 1, y: 2, z: 3 }, velocity: { x: 4, y: 5, z: 6 } };

      vi.spyOn(Sgp4, 'propagate').mockReturnValue(sv as never);

      expect(SatMath.getEci(sat, t0)).toBe(sv);
    });

    it('a real ISS state has a ~7 km/s velocity at LEO radius', () => {
      const { position, velocity } = SatMath.getEci(sat, t0);

      expect(Math.hypot(position.x, position.y, position.z)).toBeGreaterThan(6700);
      expect(Math.hypot(velocity.x, velocity.y, velocity.z)).toBeGreaterThan(7);
    });
  });

  describe('getRae with no ECI position', () => {
    const sensor = { llaRad: () => ({ lat: 0, lon: 0, alt: 0 }) } as unknown as DetailedSensor;

    it('reports an info message by default and returns nulls', () => {
      const info = vi.spyOn(errorManagerInstance, 'info').mockImplementation(() => undefined);

      vi.spyOn(Sgp4, 'propagate').mockReturnValue({ position: false, velocity: false } as never);

      expect(SatMath.getRae(t0, sat.satrec, sensor)).toEqual({ az: null, el: null, rng: null });
      expect(info).toHaveBeenCalledTimes(1);
      expect(info).toHaveBeenCalledWith(`No ECI position for ${sat.satrec.satnum} at ${t0.toISOString()}`);
    });

    it('stays silent when toasts are hidden', () => {
      const info = vi.spyOn(errorManagerInstance, 'info').mockImplementation(() => undefined);

      vi.spyOn(Sgp4, 'propagate').mockReturnValue({ position: false, velocity: false } as never);

      expect(SatMath.getRae(t0, sat.satrec, sensor, true)).toEqual({ az: null, el: null, rng: null });
      expect(info).not.toHaveBeenCalled();
    });

    it('says "invalid time" for an invalid date', () => {
      const info = vi.spyOn(errorManagerInstance, 'info').mockImplementation(() => undefined);

      vi.spyOn(Sgp4, 'propagate').mockReturnValue({ position: false, velocity: false } as never);
      SatMath.getRae(new Date(Number.NaN), sat.satrec, sensor);

      expect(info).toHaveBeenCalledWith(`No ECI position for ${sat.satrec.satnum} at invalid time`);
    });
  });

  describe('orbit sampling', () => {
    const period = sat.period;

    it.each([1, 2, 3])('samples span %d orbit(s): offset of point i is i * period * orbits / points minutes', (orbits) => {
      const offsets: number[] = [];
      const getOffsetTimeObj = (offset: number) => {
        offsets.push(offset);

        return new Date(t0.getTime() + offset);
      };
      const pts = SatMath.getLlaOfCurrentOrbit(sat, 4, getOffsetTimeObj, orbits);

      expect(pts).toHaveLength(4);
      // each point asks for its own offset twice (sampling + transform); take the unique values
      const unique = [...new Set(offsets)];

      expect(unique).toHaveLength(4);
      unique.forEach((o, i) => {
        expect(o).toBeCloseTo(((i * period * orbits) / 4) * 60000, 3);
      });
      pts.forEach((p, i) => {
        expect(p.time).toBe(new Date(t0.getTime() + unique[i]).getTime());
      });
    });

    it('skips a sample whose ECI position is missing and logs why (debug)', () => {
      const debug = vi.spyOn(errorManagerInstance, 'debug').mockImplementation(() => undefined);
      const real = SatMath.getEci.bind(SatMath);
      let call = 0;

      vi.spyOn(SatMath, 'getEci').mockImplementation((s, now) => {
        call++;

        // calls 3 and 4 belong to the second sample (position, velocity)
        return call === 3 || call === 4 ? ({ position: undefined, velocity: undefined } as never) : real(s, now);
      });
      const pts = SatMath.getEciOfCurrentOrbit(sat, 3, (o) => new Date(t0.getTime() + o));

      expect(pts).toHaveLength(2);
      expect(debug).toHaveBeenCalledTimes(1);
      expect(debug).toHaveBeenCalledWith(`No ECI position for ${sat.sccNum} at ${new Date(t0.getTime() + (period / 3) * 60000).toISOString()}`);
    });

    it('logs "invalid time" when the sample time is invalid', () => {
      const debug = vi.spyOn(errorManagerInstance, 'debug').mockImplementation(() => undefined);

      vi.spyOn(SatMath, 'getEci').mockReturnValue({ position: undefined, velocity: undefined } as never);

      expect(SatMath.getEciOfCurrentOrbit(sat, 1, () => new Date(Number.NaN))).toEqual([]);
      expect(debug).toHaveBeenCalledWith(`No ECI position for ${sat.sccNum} at invalid time`);
    });

    it('never asks for a second satellite when none was given', () => {
      const spy = vi.spyOn(SatMath, 'getEci');

      SatMath.getEciOfCurrentOrbit(sat, 3, (o) => new Date(t0.getTime() + o));

      expect(spy).toHaveBeenCalledTimes(6);
      for (const c of spy.mock.calls) {
        expect(c[0]).toBe(sat);
      }
    });

    it('RIC mode skips samples where the reference satellite has no position, and logs it', () => {
      const debug = vi.spyOn(errorManagerInstance, 'debug').mockImplementation(() => undefined);
      const sat2 = defaultSat.clone();
      const real = SatMath.getEci.bind(SatMath);

      vi.spyOn(SatMath, 'getEci').mockImplementation((s, now) => (s === sat2 ? ({ position: undefined, velocity: undefined } as never) : real(s, now)));
      const pts = SatMath.getRicOfCurrentOrbit(sat, sat2, 3, (o) => new Date(t0.getTime() + o));

      expect(pts).toEqual([]);
      expect(debug).toHaveBeenCalledTimes(3);
      expect(debug).toHaveBeenCalledWith(`No ECI position for ${sat2.sccNum} at ${t0.toISOString()}`);
    });

    it('RIC mode with an invalid time reports "invalid time" for the reference satellite', () => {
      const debug = vi.spyOn(errorManagerInstance, 'debug').mockImplementation(() => undefined);
      const sat2 = defaultSat.clone();
      const real = SatMath.getEci.bind(SatMath);

      vi.spyOn(SatMath, 'getEci').mockImplementation((s, now) => (s === sat2 ? ({ position: undefined, velocity: undefined } as never) : real(s, now)));
      SatMath.getRicOfCurrentOrbit(sat, sat2, 1, () => new Date(Number.NaN));

      expect(debug).toHaveBeenCalledWith(`No ECI position for ${sat2.sccNum} at invalid time`);
    });

    it('RIC positions keep the inter-satellite distance (rotation preserves length)', () => {
      const sat2 = defaultSat.clone();

      sat2.satrec = Sgp4.createSatrec(
        '1 25544U 98067A   21203.40407588  .00003453  00000-0  71172-4 0  9991',
        '2 25544  51.6423 170.5744 0001475 184.3976 313.3642 15.48839820294053'
      );
      const timeFn = (o: number) => new Date(t0.getTime() + o);
      const ric = SatMath.getRicOfCurrentOrbit(sat, sat2, 6, timeFn, 1);

      expect(ric).toHaveLength(6);
      ric.forEach((p, i) => {
        const offset = ((i * sat.period) / 6) * 60000;
        const a = SatMath.getEci(sat, timeFn(offset)).position;
        const b = SatMath.getEci(sat2, timeFn(offset)).position;
        const dist = Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);

        expect(Number.isFinite(p.x) && Number.isFinite(p.y) && Number.isFinite(p.z)).toBe(true);
        expect(Math.hypot(p.x, p.y, p.z)).toBeCloseTo(dist, 6);
      });
    });

    it('ECF and ECI samples have equal radius per point', () => {
      const timeFn = (o: number) => new Date(t0.getTime() + o);
      const eci = SatMath.getEciOfCurrentOrbit(sat, 5, timeFn);
      const ecf = SatMath.getEcfOfCurrentOrbit(sat, 5, timeFn);

      expect(ecf).toHaveLength(5);
      eci.forEach((p, i) => {
        expect(Math.hypot(ecf[i].x, ecf[i].y, ecf[i].z)).toBeCloseTo(Math.hypot(p.x, p.y, p.z), 6);
      });
    });
  });
});
