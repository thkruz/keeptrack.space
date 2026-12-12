/* eslint-disable no-undefined */
import { GROUND_SITE_MAX_ALT_KM, SatMath } from '@app/engine/math/sat-math';
import { Sun } from '@app/engine/rendering/draw-manager/sun';
import { DetailedSensor } from '@app/engine/sensors/DetailedSensor';
import { errorManagerInstance } from '@app/engine/utils/errorManager';
import { lon2yaw } from '@app/engine/utils/transforms';
import { DEG2RAD, Degrees, Kilometers, Sgp4, SunBody, SunStatus, TemeVec3, WGS84_A, WGS84_B } from '@ootk/src/main';
import { defaultSat, defaultSensor } from '@test/environment/apiMocks';

/*
 * Mutation-kill package K1 for src/app/analysis/sat-math.ts lines 1-437. Expected values come from closed forms
 * (J2000 Julian date, IAU GMST at J2000, Lambert-sphere phase law, ellipsoid equation, solar angular radius).
 */

const v = (x: number, y: number, z: number) => ({ x, y, z }) as TemeVec3;

const ISS_L1 = '1 25544U 98067A   21275.61828767  .00000808  00000-0  26368-4 0  9993';
const ISS_L2 = '2 25544  51.6443  82.0195 0002976  83.8537 276.3289 15.48978703297422';

describe('SatMath.altitudeCheck logging (K1)', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('logs and returns 0 when the propagator gives no position', () => {
    const satrec = Sgp4.createSatrec(ISS_L1, ISS_L2);
    const log = vi.spyOn(errorManagerInstance, 'log').mockImplementation(() => undefined);

    vi.spyOn(Sgp4, 'propagate').mockReturnValue({ position: false, velocity: false } as never);
    const when = new Date('2021-10-03T12:00:00.000Z');

    expect(SatMath.altitudeCheck(satrec, when)).toBe(0);
    expect(log).toHaveBeenCalledTimes(1);
    expect(log).toHaveBeenCalledWith(`No ECI position for 25544 at ${when.toISOString()}`);
  });

  it('logs and returns 0 when the state vector has a null position', () => {
    const satrec = Sgp4.createSatrec(ISS_L1, ISS_L2);
    const log = vi.spyOn(errorManagerInstance, 'log').mockImplementation(() => undefined);

    vi.spyOn(Sgp4, 'propagate').mockReturnValue({ position: null, velocity: null } as never);

    expect(SatMath.altitudeCheck(satrec, new Date('2021-10-03T12:00:00.000Z'))).toBe(0);
    expect(log).toHaveBeenCalledTimes(1);
  });

  it('names an invalid time in the log message instead of throwing on toISOString', () => {
    const satrec = Sgp4.createSatrec(ISS_L1, ISS_L2);
    const log = vi.spyOn(errorManagerInstance, 'log').mockImplementation(() => undefined);

    vi.spyOn(Sgp4, 'propagate').mockReturnValue({ position: false, velocity: false } as never);

    expect(SatMath.altitudeCheck(satrec, new Date(Number.NaN))).toBe(0);
    expect(log).toHaveBeenCalledWith('No ECI position for 25544 at invalid time');
  });

  it('logs the propagation error and returns 0 when the propagator throws', () => {
    const satrec = Sgp4.createSatrec(ISS_L1, ISS_L2);
    const log = vi.spyOn(errorManagerInstance, 'log').mockImplementation(() => undefined);
    const when = new Date('2021-10-03T12:00:00.000Z');

    vi.spyOn(Sgp4, 'propagate').mockImplementation(() => {
      throw new Error('boom');
    });

    expect(SatMath.altitudeCheck(satrec, when)).toBe(0);
    expect(log).toHaveBeenCalledTimes(1);
    expect(log).toHaveBeenCalledWith(`Error propagating satrec at ${when}`);
  });

  it('returns a physical ISS altitude (350 to 450 km) for a real propagation and logs nothing', () => {
    const satrec = Sgp4.createSatrec(ISS_L1, ISS_L2);
    const log = vi.spyOn(errorManagerInstance, 'log').mockImplementation(() => undefined);
    const alt = SatMath.altitudeCheck(satrec, new Date('2021-10-03T12:00:00.000Z'));

    expect(alt).toBeGreaterThan(350);
    expect(alt).toBeLessThan(450);
    expect(log).not.toHaveBeenCalled();
  });
});

describe('SatMath.calculateIsInSun input handling (K1)', () => {
  const sun = v(1.5e8, 0, 0);

  it('returns UNKNOWN for a missing object, missing position or missing sun vector', () => {
    expect(SatMath.calculateIsInSun(null as never, sun)).toBe(SunStatus.UNKNOWN);
    expect(SatMath.calculateIsInSun({} as never, sun)).toBe(SunStatus.UNKNOWN);
    expect(SatMath.calculateIsInSun({ position: v(7000, 0, 0) } as never, null as never)).toBe(SunStatus.UNKNOWN);
  });

  it('returns UNKNOWN for a zero or non-finite position', () => {
    expect(SatMath.calculateIsInSun({ position: v(0, 0, 0) } as never, sun)).toBe(SunStatus.UNKNOWN);
    expect(SatMath.calculateIsInSun({ position: v(Number.NaN, 0, 0) } as never, sun)).toBe(SunStatus.UNKNOWN);
    expect(SatMath.calculateIsInSun({ position: v(Number.POSITIVE_INFINITY, 0, 0) } as never, sun)).toBe(SunStatus.UNKNOWN);
  });

  it('ignores a boolean position flag (a state vector can carry position: false)', () => {
    expect(SatMath.calculateIsInSun({ position: false } as never, sun)).toBe(SunStatus.UNKNOWN);
    expect(SatMath.calculateIsInSun({ position: true } as never, sun)).toBe(SunStatus.UNKNOWN);
  });

  it('judges a satellite by the shadow cone: lit on the Sun side, umbral behind the Earth', () => {
    expect(SatMath.calculateIsInSun({ position: v(7000, 0, 0) } as never, sun)).toBe(SunStatus.SUN);
    expect(SatMath.calculateIsInSun({ position: v(-7000, 0, 0) } as never, sun)).toBe(SunStatus.UMBRAL);
  });

  it('judges a point in the ground-site band by the Sun elevation, not the shadow cone', () => {
    expect(SatMath.calculateIsInSun({ position: v(-WGS84_A, 0, 0) } as never, sun)).toBe(SunStatus.UMBRAL);
    expect(SatMath.calculateIsInSun({ position: v(WGS84_A, 0, 0) } as never, sun)).toBe(SunStatus.SUN);
  });

  it('maps a lighting ratio of NaN to UNKNOWN, 0 to umbra, (0,1) to penumbra and 1 to sun', () => {
    const map = (r: number) => (SatMath as unknown as { lightingRatioToSunStatus_: (x: number) => SunStatus }).lightingRatioToSunStatus_(r);

    expect(map(Number.NaN)).toBe(SunStatus.UNKNOWN);
    expect(map(0)).toBe(SunStatus.UMBRAL);
    expect(map(0.5)).toBe(SunStatus.PENUMBRAL);
    expect(map(1)).toBe(SunStatus.SUN);
  });

  it('takes the position from a state vector, and none from objects without a usable one', () => {
    const pos = (o: unknown) => (SatMath as unknown as { sunStatusPosition_: (x: unknown) => unknown }).sunStatusPosition_(o);
    const p = v(1, 2, 3);

    expect(pos({ position: p })).toBe(p);
    expect(pos({ position: false })).toBeNull();
    expect(pos({ position: true })).toBeNull();
    expect(pos({ position: undefined })).toBeNull();
    expect(pos({})).toBeNull();
    expect(pos(null)).toBeNull();
  });
});

describe('SatMath.isGroundSitePosition boundary (K1)', () => {
  const a = WGS84_A + GROUND_SITE_MAX_ALT_KM;
  const b = WGS84_B + GROUND_SITE_MAX_ALT_KM;

  it('includes points exactly on the (a + 10, b + 10) ellipsoid and excludes points just beyond it', () => {
    expect(SatMath.isGroundSitePosition(a, 0, 0)).toBe(true);
    expect(SatMath.isGroundSitePosition(0, a, 0)).toBe(true);
    expect(SatMath.isGroundSitePosition(0, 0, b)).toBe(true);
    expect(SatMath.isGroundSitePosition(a + 1e-6, 0, 0)).toBe(false);
    expect(SatMath.isGroundSitePosition(0, 0, b + 1e-6)).toBe(false);
  });

  it('weights the polar axis with b and the equatorial plane with a', () => {
    const t = Math.PI / 4;

    expect(SatMath.isGroundSitePosition(a * Math.cos(t) * 0.999, 0, b * Math.sin(t) * 0.999)).toBe(true);
    expect(SatMath.isGroundSitePosition(a * Math.cos(t) * 1.001, 0, b * Math.sin(t) * 1.001)).toBe(false);
    expect(SatMath.isGroundSitePosition(0, 0, (a + b) / 2)).toBe(false);
    expect(SatMath.isGroundSitePosition((a + b) / 2, 0, 0)).toBe(true);
  });
});

describe('SatMath.calculateGroundSiteSunStatus geometry (K1)', () => {
  const D = 1.5e8;
  const site = v(WGS84_A, 0, 0); // geodetic up is +x
  const sunRadiusRad = Math.asin(SunBody.RADIUS / D);
  /** Sun at elevation `el` (rad) above the site's horizon, azimuth along +y, range D from the site. */
  const sunAt = (el: number) => v(site.x + D * Math.sin(el), D * Math.cos(el), 0);
  const margin = 0.002 * DEG2RAD;

  it('returns UNKNOWN when either vector is missing', () => {
    expect(SatMath.calculateGroundSiteSunStatus(null as never, sunAt(0))).toBe(SunStatus.UNKNOWN);
    expect(SatMath.calculateGroundSiteSunStatus(site, null as never)).toBe(SunStatus.UNKNOWN);
    expect(SatMath.calculateGroundSiteSunStatus(null as never, null as never)).toBe(SunStatus.UNKNOWN);
  });

  it('returns UNKNOWN for a degenerate site (zero or non-finite) or a Sun at the site', () => {
    expect(SatMath.calculateGroundSiteSunStatus(v(0, 0, 0), sunAt(0))).toBe(SunStatus.UNKNOWN);
    expect(SatMath.calculateGroundSiteSunStatus(v(Number.NaN, 0, 0), sunAt(0))).toBe(SunStatus.UNKNOWN);
    expect(SatMath.calculateGroundSiteSunStatus(v(Number.POSITIVE_INFINITY, 0, 0), sunAt(0))).toBe(SunStatus.UNKNOWN);
    expect(SatMath.calculateGroundSiteSunStatus(site, site)).toBe(SunStatus.UNKNOWN);
    expect(SatMath.calculateGroundSiteSunStatus(site, v(Number.NaN, 0, 0))).toBe(SunStatus.UNKNOWN);
    expect(SatMath.calculateGroundSiteSunStatus(site, v(Number.POSITIVE_INFINITY, 0, 0))).toBe(SunStatus.UNKNOWN);
  });

  it('is SUN when the whole disk is above the horizon, UMBRAL when wholly below, PENUMBRAL between', () => {
    expect(SatMath.calculateGroundSiteSunStatus(site, sunAt(sunRadiusRad + margin))).toBe(SunStatus.SUN);
    expect(SatMath.calculateGroundSiteSunStatus(site, sunAt(-sunRadiusRad - margin))).toBe(SunStatus.UMBRAL);
    expect(SatMath.calculateGroundSiteSunStatus(site, sunAt(0))).toBe(SunStatus.PENUMBRAL);
    expect(SatMath.calculateGroundSiteSunStatus(site, sunAt(sunRadiusRad - margin))).toBe(SunStatus.PENUMBRAL);
    expect(SatMath.calculateGroundSiteSunStatus(site, sunAt(-sunRadiusRad + margin))).toBe(SunStatus.PENUMBRAL);
  });

  it('measures the Sun direction from the site (Sun minus site) in x, y and z', () => {
    // Doubling the site offset moves the Sun by 2 * 6378 / 1.5e8 rad = 0.0049 deg, more than the 0.002 deg margin.
    const el = -sunRadiusRad - margin;
    const siteY = v(0, WGS84_A, 0); // up is +y
    const sunY = v(D * Math.cos(el), WGS84_A + D * Math.sin(el), 0);
    const siteZ = v(0, 0, WGS84_B); // up is +z
    const sunZ = v(D * Math.cos(el), 0, WGS84_B + D * Math.sin(el));

    expect(SatMath.calculateGroundSiteSunStatus(siteY, sunY)).toBe(SunStatus.UMBRAL);
    expect(SatMath.calculateGroundSiteSunStatus(siteZ, sunZ)).toBe(SunStatus.UMBRAL);
    expect(SatMath.calculateGroundSiteSunStatus(site, sunAt(el))).toBe(SunStatus.UMBRAL);
  });

  it('treats the disk edge exactly on the horizon as penumbral (boundaries are strict)', () => {
    // Integer coordinates keep the arithmetic exact: up = +x, toSun = (+/-RADIUS, 1.4e8, 0), sin(el) = +/-RADIUS / dist.
    const s = v(8192, 0, 0);

    expect(SatMath.calculateGroundSiteSunStatus(s, v(8192 - SunBody.RADIUS, 1.4e8, 0))).toBe(SunStatus.PENUMBRAL);
    expect(SatMath.calculateGroundSiteSunStatus(s, v(8192 + SunBody.RADIUS, 1.4e8, 0))).toBe(SunStatus.PENUMBRAL);
  });
});

describe('SatMath.calculateGroundSiteSunElevation (K1)', () => {
  it('is 0 deg for a Sun in the local horizontal plane through the site (site on +y, Sun along +z at the same y)', () => {
    const el = SatMath.calculateGroundSiteSunElevation(v(0, WGS84_A, 0), v(0, WGS84_A, 1e8));

    expect(el as number).toBeCloseTo(0, 6);
  });

  it('is +90 deg for a Sun straight overhead and -90 deg for one straight below', () => {
    expect(SatMath.calculateGroundSiteSunElevation(v(0, WGS84_A, 0), v(0, 1e8, 0)) as number).toBeCloseTo(90, 6);
    expect(SatMath.calculateGroundSiteSunElevation(v(0, WGS84_A, 0), v(0, -1e8, 0)) as number).toBeCloseTo(-90, 6);
  });

  it('returns null for degenerate geometry', () => {
    expect(SatMath.calculateGroundSiteSunElevation(null as never, v(1, 1, 1))).toBeNull();
    expect(SatMath.calculateGroundSiteSunElevation(v(WGS84_A, 0, 0), null as never)).toBeNull();
    expect(SatMath.calculateGroundSiteSunElevation(v(WGS84_A, 0, 0), v(WGS84_A, 0, 0))).toBeNull();
  });
});

describe('SatMath.calculateTimeVariables (K1)', () => {
  it('gives JD 2451545.0 at the J2000 epoch (2000-01-01 12:00:00 UTC), GMST in [0, 2 pi) and no m without a satrec', () => {
    const { j, gmst, m } = SatMath.calculateTimeVariables(new Date('2000-01-01T12:00:00.000Z'));

    expect(j).toBeCloseTo(2451545.0, 9);
    expect(gmst).toBeGreaterThanOrEqual(0);
    expect(gmst).toBeLessThan(2 * Math.PI);
    expect(m).toBeNull();
  });

  it('adds milliseconds as a fraction of a day', () => {
    const base = SatMath.calculateTimeVariables(new Date('2000-01-01T12:00:00.000Z')).j;
    const plus = SatMath.calculateTimeVariables(new Date('2000-01-01T12:00:00.500Z')).j;
    const plusDay = SatMath.calculateTimeVariables(new Date('2000-01-02T12:00:00.000Z')).j;

    expect((plus - base) * 86400).toBeCloseTo(0.5, 4);
    expect(plusDay - base).toBeCloseTo(1, 9);
  });

  it('gives minutes since the TLE epoch as m = (JD - jdsatepoch) * 1440', () => {
    const satrec = { ...Sgp4.createSatrec(ISS_L1, ISS_L2), jdsatepoch: 2451545.0 };
    const epoch = SatMath.calculateTimeVariables(new Date('2000-01-01T12:00:00.000Z'), satrec).m;
    const later = SatMath.calculateTimeVariables(new Date('2000-01-01T13:30:00.000Z'), satrec).m;

    expect(epoch as number).toBeCloseTo(0, 6);
    expect(later as number).toBeCloseTo(90, 5);
  });

  it('gives GMST of 280.4606 deg at the J2000 epoch (IAU 1982: 18h 41m 50.55s)', () => {
    const { gmst } = SatMath.calculateTimeVariables(new Date('2000-01-01T12:00:00.000Z'));

    expect(gmst / DEG2RAD).toBeCloseTo(280.4606, 3);
  });
});

describe('SatMath.calculateNadirYaw (K1)', () => {
  it('is the camera yaw for the sub-satellite longitude plus 180 degrees', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2024-06-15T10:00:00.000Z'));
    try {
      const when = new Date('2024-06-15T10:00:00.000Z');
      const { gmst } = SatMath.calculateTimeVariables(when);
      const r = 7000;
      // ECI longitude angle equal to GMST is the Greenwich meridian.
      const onMeridian = v(r * Math.cos(gmst), r * Math.sin(gmst), 0);
      const east = v(r * Math.cos(gmst + 30 * DEG2RAD), r * Math.sin(gmst + 30 * DEG2RAD), 0);

      expect(SatMath.calculateNadirYaw(onMeridian, when)).toBeCloseTo(lon2yaw(0 as Degrees, when) + Math.PI, 9);
      expect(SatMath.calculateNadirYaw(east, when)).toBeCloseTo(lon2yaw(30 as Degrees, when) + Math.PI, 9);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('SatMath.calculateVisMag (K1)', () => {
  // Satellite at S; observer 5000 km from S along uObs; Sun 1e5 km from S along uSun (near, so S matters in S - Sun).
  const S = v(-1000, 2000, 3000);
  const along = (u: [number, number, number], d: number) => v(S.x + d * u[0], S.y + d * u[1], S.z + d * u[2]);
  const mkSat = (vmag: number | null, pos: TemeVec3 = S) => {
    const s = defaultSat.clone();

    s.position = pos as never;
    s.vmag = vmag as never;

    return s;
  };
  const mkSensor = (obs: TemeVec3) => ({ eci: () => obs }) as unknown as DetailedSensor;
  const mkSun = (e: TemeVec3) => ({ eci: e }) as unknown as Sun;
  const rae5000 = { rng: 5000 as Kilometers, az: 0 as Degrees, el: 0 as Degrees };
  const obsZ = along([0, 0, 1], 5000);
  const sunY = along([0, 1, 0], 1e5); // 90 deg from the observer direction

  afterEach(() => {
    vi.restoreAllMocks();
  });

  /** Lambert-sphere phase law: m = M + 5 log10(d / 1000) - 2.5 log10(sin p + (pi - p) cos p). */
  const lambert = (std: number, dKm: number, phase: number) => std + 5 * Math.log10(dKm / 1000) - 2.5 * Math.log10(Math.sin(phase) + (Math.PI - phase) * Math.cos(phase));

  it('gives M + 5 log10(d/1000) at a 90 degree phase angle, where the phase term is exactly 0', () => {
    vi.spyOn(SatMath, 'getRae').mockReturnValue(rae5000);

    expect(SatMath.calculateVisMag(mkSat(5), mkSensor(obsZ), new Date(), mkSun(sunY))).toBeCloseTo(5 + 5 * Math.log10(5), 6);
  });

  it('applies the Lambert phase law at 60 degrees', () => {
    vi.spyOn(SatMath, 'getRae').mockReturnValue(rae5000);
    const sun60 = along([Math.sin(Math.PI / 3), 0, Math.cos(Math.PI / 3)], 1e5);

    expect(SatMath.calculateVisMag(mkSat(5), mkSensor(obsZ), new Date(), mkSun(sun60))).toBeCloseTo(lambert(5, 5000, Math.PI / 3), 6);
  });

  it('uses the range d in the 5 log10(d/1000) term', () => {
    vi.spyOn(SatMath, 'getRae').mockReturnValue({ ...rae5000, rng: 20000 as Kilometers });

    expect(SatMath.calculateVisMag(mkSat(5), mkSensor(obsZ), new Date(), mkSun(sunY))).toBeCloseTo(5 + 5 * Math.log10(20), 6);
  });

  it('uses the satellite record range when ECI x is 0 or negative, and the position when positive', () => {
    const getRae = vi.spyOn(SatMath, 'getRae').mockReturnValue(rae5000);

    SatMath.calculateVisMag(mkSat(5, v(0, 2000, 3000)), mkSensor(obsZ), new Date(), mkSun(sunY));
    SatMath.calculateVisMag(mkSat(5, v(-1, 2000, 3000)), mkSensor(obsZ), new Date(), mkSun(sunY));
    expect(getRae).toHaveBeenCalledTimes(2);

    getRae.mockClear();
    const when = new Date('2024-06-15T10:00:00.000Z');
    const pos = v(7000, 100, 200);
    const mag = SatMath.calculateVisMag(mkSat(5, pos), defaultSensor, when, mkSun(v(1e8, 1e8, 0)));

    expect(getRae).not.toHaveBeenCalled();
    expect(Number.isFinite(mag)).toBe(true);
  });

  it('throws when the range is null or zero', () => {
    const getRae = vi.spyOn(SatMath, 'getRae').mockReturnValue({ rng: null, az: null, el: null });

    expect(() => SatMath.calculateVisMag(mkSat(5), mkSensor(obsZ), new Date(), mkSun(sunY))).toThrow('Distance to satellite is null');
    getRae.mockReturnValue({ ...rae5000, rng: 0 as Kilometers });
    expect(() => SatMath.calculateVisMag(mkSat(5), mkSensor(obsZ), new Date(), mkSun(sunY))).toThrow('Distance to satellite is null');
  });

  it('uses a numeric override for the standard magnitude, ignores NaN or a non-number, and defaults to 8 without a vmag', () => {
    vi.spyOn(SatMath, 'getRae').mockReturnValue(rae5000);
    const run = (vmag: number | null, override?: unknown) => SatMath.calculateVisMag(mkSat(vmag), mkSensor(obsZ), new Date(), mkSun(sunY), override as number);
    const term = 5 * Math.log10(5);

    expect(run(5, 3)).toBeCloseTo(3 + term, 6);
    expect(run(5, 0)).toBeCloseTo(0 + term, 6);
    expect(run(5, Number.NaN)).toBeCloseTo(5 + term, 6);
    expect(run(5, '3')).toBeCloseTo(5 + term, 6);
    expect(run(5, undefined)).toBeCloseTo(5 + term, 6);
    expect(run(null)).toBeCloseTo(8 + term, 6);
  });

  it('returns the not-visible sentinel 30 for degenerate geometry and caps dim values at 30', () => {
    vi.spyOn(SatMath, 'getRae').mockReturnValue(rae5000);

    // Observer at the satellite: zero-length vector.
    expect(SatMath.calculateVisMag(mkSat(5), mkSensor(S), new Date(), mkSun(sunY))).toBe(30);
    // Sun opposite the observer (phase 180 deg): log10(0).
    expect(SatMath.calculateVisMag(mkSat(5), mkSensor(obsZ), new Date(), mkSun(along([0, 0, -1], 1e5)))).toBe(30);
    // Faint satellite: 29 + 3.5 > 30.
    expect(SatMath.calculateVisMag(mkSat(29), mkSensor(obsZ), new Date(), mkSun(sunY))).toBe(30);
  });
});

describe('SatMath.checkIsInView (K1)', () => {
  type Rae = { rng: Kilometers | null; az: Degrees | null; el: Degrees | null };
  const rae = (az: number | null, el: number | null, rng: number | null) => ({ az, el, rng }) as Rae;
  const mk = (o: Record<string, unknown>) => ({ minAz: 0, maxAz: 0, minEl: 0, maxEl: 0, minRng: 0, maxRng: 0, ...o }) as unknown as DetailedSensor;

  it('returns false for each null component on its own', () => {
    const s = mk({ minAz: 0, maxAz: 360, minEl: -10, maxEl: 90, minRng: 0, maxRng: 5000 });

    expect(SatMath.checkIsInView(s, rae(null, 20, 1000))).toBe(false);
    expect(SatMath.checkIsInView(s, rae(100, null, 1000))).toBe(false);
    expect(SatMath.checkIsInView(s, rae(100, 20, null))).toBe(false);
    expect(SatMath.checkIsInView(s, rae(100, 20, 1000))).toBe(true);
  });

  /*
   * Face 1: az 100..200, el 10..60, rng 300..900. Face 2: az 250..350, el 20..70, rng 1300..1900.
   * Each constraint is probed on and just outside its limit with the others well inside.
   */
  const faces = mk({ minAz: 100, maxAz: 200, minEl: 10, maxEl: 60, minRng: 300, maxRng: 900, minAz2: 250, maxAz2: 350, minEl2: 20, maxEl2: 70, minRng2: 1300, maxRng2: 1900 });

  it.each([
    ['face 1 az at min', rae(100, 30, 600), true],
    ['face 1 az at max', rae(200, 30, 600), true],
    ['face 1 az below min', rae(99.9, 30, 600), false],
    ['face 1 az above max', rae(200.1, 30, 600), false],
    ['face 1 el at min', rae(150, 10, 600), true],
    ['face 1 el at max', rae(150, 60, 600), true],
    ['face 1 el below min', rae(150, 9.9, 600), false],
    ['face 1 el above max', rae(150, 60.1, 600), false],
    ['face 1 rng at min', rae(150, 30, 300), true],
    ['face 1 rng at max', rae(150, 30, 900), true],
    ['face 1 rng below min', rae(150, 30, 299.9), false],
    ['face 1 rng above max', rae(150, 30, 900.1), false],
    ['face 2 az at min', rae(250, 40, 1600), true],
    ['face 2 az at max', rae(350, 40, 1600), true],
    ['face 2 az below min', rae(249.9, 40, 1600), false],
    ['face 2 az above max', rae(350.1, 40, 1600), false],
    ['face 2 el at min', rae(300, 20, 1600), true],
    ['face 2 el at max', rae(300, 70, 1600), true],
    ['face 2 el below min', rae(300, 19.9, 1600), false],
    ['face 2 el above max', rae(300, 70.1, 1600), false],
    ['face 2 rng at min', rae(300, 40, 1300), true],
    ['face 2 rng at max', rae(300, 40, 1900), true],
    ['face 2 rng below min', rae(300, 40, 1299.9), false],
    ['face 2 rng above max', rae(300, 40, 1900.1), false],
    ['face 1 az with face 2 el and rng (mixed)', rae(150, 40, 1600), false],
    ['face 2 az with face 1 el and rng (mixed)', rae(300, 30, 600), false],
  ])('non-wrapping sector: %s', (_name, r, ok) => {
    expect(SatMath.checkIsInView(faces, r)).toBe(ok);
  });

  /*
   * Wrapping sector (minAz > maxAz): face 1 az 300..60 through north, face 2 az 250..20 through north (the code treats
   * a wrapped primary face as having a wrapped secondary face, so that is the form probed here).
   */
  const wrapped = mk({ minAz: 300, maxAz: 60, minEl: 10, maxEl: 60, minRng: 300, maxRng: 900, minAz2: 250, maxAz2: 20, minEl2: 20, maxEl2: 70, minRng2: 1300, maxRng2: 1900 });

  it.each([
    ['face 1 az at min', rae(300, 30, 600), true],
    ['face 1 az at max', rae(60, 30, 600), true],
    ['face 1 az through north', rae(0, 30, 600), true],
    ['face 1 az in the gap', rae(150, 30, 600), false],
    ['face 1 az just below min', rae(299.9, 30, 600), false],
    ['face 1 az just above max', rae(60.1, 30, 600), false],
    ['face 1 el at min', rae(0, 10, 600), true],
    ['face 1 el below min', rae(0, 9.9, 600), false],
    ['face 1 el at max', rae(0, 60, 600), true],
    ['face 1 el above max', rae(0, 60.1, 600), false],
    ['face 1 rng at min', rae(0, 30, 300), true],
    ['face 1 rng below min', rae(0, 30, 299.9), false],
    ['face 1 rng at max', rae(0, 30, 900), true],
    ['face 1 rng above max', rae(0, 30, 900.1), false],
    ['face 2 az at min', rae(250, 40, 1600), true],
    ['face 2 az at max', rae(20, 40, 1600), true],
    ['face 2 az in its gap', rae(150, 40, 1600), false],
    ['face 2 az just below min', rae(249.9, 40, 1600), false],
    ['face 2 az just above max', rae(20.1, 40, 1600), false],
    ['face 2 el at min', rae(300, 20, 1600), true],
    ['face 2 el below min', rae(300, 19.9, 1600), false],
    ['face 2 el at max', rae(300, 70, 1600), true],
    ['face 2 el above max', rae(300, 70.1, 1600), false],
    ['face 2 rng at min', rae(300, 40, 1300), true],
    ['face 2 rng below min', rae(300, 40, 1299.9), false],
    ['face 2 rng at max', rae(300, 40, 1900), true],
    ['face 2 rng above max', rae(300, 40, 1900.1), false],
  ])('wrapping sector: %s', (_name, r, ok) => {
    expect(SatMath.checkIsInView(wrapped, r)).toBe(ok);
  });

  it('treats minAz equal to maxAz as a single bearing, not a wrapped sector', () => {
    const s = mk({ minAz: 90, maxAz: 90, minEl: 0, maxEl: 90, minRng: 0, maxRng: 5000 });

    expect(SatMath.checkIsInView(s, rae(90, 30, 100))).toBe(true);
    expect(SatMath.checkIsInView(s, rae(180, 30, 100))).toBe(false);
    expect(SatMath.checkIsInView(s, rae(0, 30, 100))).toBe(false);
  });

  it('applies the horizon mask: below it is out, on it is in, a null mask means no mask', () => {
    const masked = (maskEl: number | null) => mk({ minAz: 0, maxAz: 360, minEl: -10, maxEl: 90, minRng: 0, maxRng: 5000, getMaskElevationAt: () => maskEl });

    expect(SatMath.checkIsInView(masked(15), rae(45, 14.9, 1000))).toBe(false);
    expect(SatMath.checkIsInView(masked(15), rae(45, 15, 1000))).toBe(true);
    expect(SatMath.checkIsInView(masked(15), rae(45, 15.1, 1000))).toBe(true);
    expect(SatMath.checkIsInView(masked(null), rae(45, -5, 1000))).toBe(true);
  });
});
