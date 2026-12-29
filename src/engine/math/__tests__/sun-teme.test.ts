import { sunTeme } from '@app/engine/math/sun-teme';
import { Sun } from '@ootk/src/main';

const raDec = (v: { x: number; y: number; z: number }): { ra: number; dec: number } => ({
  ra: ((Math.atan2(v.y, v.x) * 180) / Math.PI + 360) % 360,
  dec: (Math.asin(v.z / Math.hypot(v.x, v.y, v.z)) * 180) / Math.PI,
});

const separationDeg = (a: { ra: number; dec: number }, b: { ra: number; dec: number }): number => Math.hypot((a.ra - b.ra) * Math.cos((a.dec * Math.PI) / 180), a.dec - b.dec);

describe('sunTeme', () => {
  // JPL Horizons, geocentric apparent right ascension and declination of date
  it.each([
    ['2027-08-02T10:07:00Z', { ra: 132.362, dec: 17.761 }],
    ['2026-12-28T12:00:00Z', { ra: 277.355, dec: -23.265 }],
  ])('matches JPL of date at %s', (iso, jpl) => {
    const time = new Date(iso);

    expect(separationDeg(raDec(sunTeme(time)), jpl)).toBeLessThan(0.02);
    // The J2000 position is most of a solar diameter away
    expect(separationDeg(raDec(Sun.eci(time)), jpl)).toBeGreaterThan(0.3);
  });

  it('crosses the equator of date at the March 2027 equinox', () => {
    // 2027 March 20, 20:25 UTC
    const equinox = new Date('2027-03-20T20:25:00Z');

    expect(Math.abs(raDec(sunTeme(equinox)).dec)).toBeLessThan(0.005);
    expect(Math.abs(raDec(Sun.eci(equinox)).dec)).toBeGreaterThan(0.1);
  });
});
