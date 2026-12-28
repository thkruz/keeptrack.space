import { MoonShadow } from '@app/engine/rendering/draw-manager/moon-shadow';
import { MOON_RADIUS_KM, sunlightLeft, sunlightLeftAt } from '@app/engine/rendering/three/fx/eclipse/eclipse-math';
import { WGS84_A_KM, WGS84_B_KM } from '@app/engine/utils/constants';
import { Sgp4 } from '@ootk/src/main';
import { describe, expect, it } from 'vitest';

const RAD = Math.PI / 180;
const MS_PER_DAY = 86_400_000;
const E2 = 1 - (WGS84_B_KM / WGS84_A_KM) ** 2;

/** Same angle as the time manager gives the Earth */
const siderealAngle = (time: Date): number => Sgp4.gstime(time.getTime() / MS_PER_DAY + 2_440_587.5);

/** Ground at sea level in scene axes, and the direction up. The vertices of the globe are turned by the same angle. */
const groundAt = (lat: number, lon: number, angle: number) => {
  const turn = lon * RAD + angle;
  const up = [Math.cos(lat * RAD) * Math.cos(turn), Math.cos(lat * RAD) * Math.sin(turn), Math.sin(lat * RAD)];
  const n = WGS84_A_KM / Math.sqrt(1 - E2 * up[2] ** 2);

  return { up, point: [n * up[0], n * up[1], n * (1 - E2) * up[2]] };
};

/** Middle of the darkest ground */
const shadowCenter = (time: Date, angle: number) => {
  const shadow = new MoonShadow();

  shadow.update(time);
  const { sun, moon } = shadow;
  const bodies = { sun, moon, sunRadiusKm: sun[3], moonRadiusKm: moon[3] };
  const lightAt = (lat: number, lon: number): number => {
    const { up, point } = groundAt(lat, lon, angle);

    return up[0] * sun[0] + up[1] * sun[1] + up[2] * sun[2] > 0 ? sunlightLeft(point, bodies) : 1;
  };
  let best = { lat: 0, lon: 0, light: 2 };

  for (let lat = -89; lat < 90; lat++) {
    for (let lon = -180; lon < 180; lon++) {
      const light = lightAt(lat, lon);

      best = light < best.light ? { lat, lon, light } : best;
    }
  }
  const cells: { lat: number; lon: number; light: number }[] = [];

  for (let lat = best.lat - 4; lat <= best.lat + 4; lat += 0.05) {
    for (let lon = best.lon - 5; lon <= best.lon + 5; lon += 0.05) {
      cells.push({ lat, lon, light: lightAt(lat, lon) });
    }
  }
  const least = Math.min(...cells.map(({ light }) => light));
  // In a ring eclipse the light changes a little within the ring zone, with the distance to the Moon.
  const dark = cells.filter(({ light }) => light <= least + 0.002);
  const mean = (value: 'lat' | 'lon') => dark.reduce((sum, cell) => sum + cell[value], 0) / dark.length;

  return { lat: mean('lat'), lon: mean('lon'), least };
};

const kmBetween = (a: { lat: number; lon: number }, b: { lat: number; lon: number }): number => {
  const [p, q] = [a, b].map(({ lat, lon }) => groundAt(lat, lon, 0).up);

  return Math.acos(Math.min(p[0] * q[0] + p[1] * q[1] + p[2] * q[2], 1)) * 6371;
};

const dms = (degrees: number, minutes: number) => Math.sign(degrees) * (Math.abs(degrees) + minutes / 60);

/**
 * Column "Central Line" of the tables by F. Espenak, NASA's GSFC. The rows are the times in UT1, the last column is the
 * size of the Moon against the Sun.
 * Total: https://eclipse.gsfc.nasa.gov/SEpath/SEpath2001/SE2027Aug02Tpath.html (delta T 71.7 s)
 * Annular: https://eclipse.gsfc.nasa.gov/SEpath/SEpath2001/SE2027Feb06Apath.html (delta T 71.6 s)
 */
const NASA: [row: string, lat: number, lon: number, ratio: number | null][] = [
  ['2027-08-02T09:00:00Z', dms(35, 28.6), dms(3, 49.1), null],
  ['2027-08-02T10:00:00Z', dms(26, 53.3), dms(31, 0.8), null],
  ['2027-08-02T11:00:00Z', dms(11, 51.1), dms(49, 46.1), null],
  ['2027-02-06T15:00:00Z', dms(-42, 29.7), dms(-69, 23.2), 0.926],
  ['2027-02-06T16:00:00Z', dms(-31, 12.8), dms(-48, 21.9), 0.928],
  ['2027-02-06T17:00:00Z', dms(-16, 20.2), dms(-33, 45.4), 0.926],
];

describe('The shadow of the Moon on the Earth', () => {
  it.each(NASA)('is where NASA has it at %s', (row, lat, lon, ratio) => {
    const time = new Date(row);
    const center = shadowCenter(time, siderealAngle(time));

    // The task allows 50 km. The rest is mostly the 0.05 degree grid.
    expect(kmBetween(center, { lat, lon })).toBeLessThan(15);
    expect(center.least).toBeCloseTo(ratio === null ? 0 : sunlightLeftAt(ratio, 0), 2);
  });

  it('is somewhere else when the Earth turns the wrong way or not at all', () => {
    const time = new Date(NASA[1][0]);
    const nasa = { lat: NASA[1][1], lon: NASA[1][2] };

    expect(kmBetween(shadowCenter(time, -siderealAngle(time)), nasa)).toBeGreaterThan(1000);
    expect(kmBetween(shadowCenter(time, 0), nasa)).toBeGreaterThan(1000);
    // One minute of time is 25 km of ground at this latitude.
    expect(kmBetween(shadowCenter(time, siderealAngle(new Date(time.getTime() + 4 * 60_000))), nasa)).toBeGreaterThan(50);
  });

  it('is on only while an eclipse is on, also when the clock runs backward', () => {
    const shadow = new MoonShadow();
    const start = Date.UTC(2027, 0, 1);
    const hours = Array.from({ length: 365 * 24 }, (_, i) => i);
    const daysWithShadow = (order: number[]) => [
      ...new Set(
        order
          .filter((hour) => {
            shadow.update(new Date(start + hour * 3_600_000));

            return shadow.moon[3] > 0;
          })
          .map((hour) => new Date(start + hour * 3_600_000).toISOString().slice(0, 10))
      ),
    ];

    expect(daysWithShadow(hours)).toEqual(['2027-02-06', '2027-08-02']);
    expect(daysWithShadow(hours.reverse())).toEqual(['2027-08-02', '2027-02-06']);
  });

  it('keeps the last numbers for a broken date', () => {
    const shadow = new MoonShadow();

    shadow.update(new Date('2027-08-02T10:06:38Z'));
    shadow.update(new Date(Number.NaN));
    expect(shadow.moon[3]).toBe(MOON_RADIUS_KM);
    expect(shadow.sun.every(Number.isFinite)).toBe(true);
  });
});
