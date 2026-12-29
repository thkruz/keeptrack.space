/**
 * The shadow of a moon on its planet, in plain numbers. The shaders repeat these formulas and read these constants, and
 * the tests compare them with this file. No imports, so that code that runs without three.js can use it.
 */

type Triple = ArrayLike<number>;

/** IAU 2015 */
export const SUN_RADIUS_KM = 695_700;
export const MOON_RADIUS_KM = 1737.4;

/** The edge of the Sun's disk has 1 - 0.6 of the light of its middle (linear law, visible light). */
const EDGE_DARKENING = 0.6;

/**
 * How much less light a thin crescent gives than its area says: the edge of the disk against its mean. The curve of
 * {@link sunlightLeftAt} has this slope at both ends.
 */
export const ECLIPSE_CRESCENT_DIMMING = 2 * (1 - (1 - EDGE_DARKENING) / (1 - EDGE_DARKENING / 3));

/** Both in one frame, in km. The origin can be anywhere near the planet. */
export interface EclipseBodies {
  sun: Triple;
  moon: Triple;
  sunRadiusKm: number;
  moonRadiusKm: number;
}

const lengthOf = (v: Triple): number => Math.hypot(v[0], v[1], v[2]);
const minus = (a: Triple, b: Triple): [number, number, number] => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];

/**
 * Part of the Sun's light that is left (0 to 1), with a Sun that is darker toward its edge. Exact without that dimming;
 * with it, the result is off by 0.04 at most, in the half-shadow.
 * @param ratio apparent radius of the moon, in radii of the Sun
 * @param apart distance between the two centers in the sky, in radii of the Sun
 */
export const sunlightLeftAt = (ratio: number, apart: number): number => {
  if (apart >= 1 + ratio) {
    return 1;
  }
  let area = Math.max(1 - ratio * ratio, 0);

  if (apart > Math.abs(1 - ratio)) {
    const d2 = apart * apart;
    const r2 = ratio * ratio;
    const sunAngle = Math.acos(Math.min(Math.max((d2 + 1 - r2) / (2 * apart), -1), 1));
    const moonAngle = Math.acos(Math.min(Math.max((d2 + r2 - 1) / (2 * apart * ratio), -1), 1));
    const kite = Math.sqrt(Math.max((1 + ratio - apart) * (apart + 1 - ratio) * (apart - 1 + ratio) * (apart + 1 + ratio), 0));

    area = Math.min(Math.max(1 - (sunAngle + r2 * moonAngle - kite / 2) / Math.PI, 0), 1);
  }

  return area + ECLIPSE_CRESCENT_DIMMING * area * (1 - area) * (area - 0.5);
};

/** Part of the Sun's light that is left at a place (km, same frame as the bodies). It does not know what the planet itself hides. */
export const sunlightLeft = (point: Triple, { sun, moon, sunRadiusKm, moonRadiusKm }: EclipseBodies): number => {
  const toSun = minus(sun, point);
  const toMoon = minus(moon, point);
  const sunKm = lengthOf(toSun);
  const moonKm = lengthOf(toMoon);
  const sunSize = sunRadiusKm / sunKm;
  const apart = Math.hypot(toSun[0] / sunKm - toMoon[0] / moonKm, toSun[1] / sunKm - toMoon[1] / moonKm, toSun[2] / sunKm - toMoon[2] / moonKm);

  return sunlightLeftAt(moonRadiusKm / moonKm / sunSize, apart / sunSize);
};

/**
 * Distance (km) between a ball and the half-shadow of the moon, across the shadow. 0 or less: some of the ball is in it.
 * Infinite while the moon is not on the side of the Sun. It changes no faster than the moon moves around the planet.
 */
export const eclipseMissKm = ({ sun, moon, sunRadiusKm, moonRadiusKm }: EclipseBodies, center: Triple, radiusKm: number): number => {
  const away = minus(moon, sun);
  const sunToMoonKm = lengthOf(away);
  const axis = away.map((x) => x / sunToMoonKm);
  const toCenter = minus(center, moon);
  const behindKm = toCenter[0] * axis[0] + toCenter[1] * axis[1] + toCenter[2] * axis[2];

  if (behindKm < -radiusKm) {
    return Infinity;
  }
  const asideKm = Math.hypot(toCenter[0] - axis[0] * behindKm, toCenter[1] - axis[1] * behindKm, toCenter[2] - axis[2] * behindKm);
  const shadowKm = moonRadiusKm + ((behindKm + radiusKm) * (sunRadiusKm + moonRadiusKm)) / sunToMoonKm;

  return asideKm - shadowKm - radiusKm;
};
