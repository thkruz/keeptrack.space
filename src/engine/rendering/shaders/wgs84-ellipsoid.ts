/** Ellipsoid constants shared by the worker-safe CPU math and Three.js line nodes. */
export const WGS84_ELLIPSOID = {
  A: 6378.137,
  B: 6356.7523142,
  E2: 0.00669437999014,
  EP2: 0.00673949674228,
} as const;

/**
 * Geodetic latitude from one iteration of Bowring’s formula.
 * @param x - Position x in km (ECEF or ECI)
 * @param y - Position y in km
 * @param z - Position z in km (pole axis)
 * @returns Geodetic latitude in radians
 */
export const geodeticLatitudeRad = (x: number, y: number, z: number): number => {
  const { A, B, E2, EP2 } = WGS84_ELLIPSOID;
  const p = Math.hypot(x, y);
  const theta = Math.atan2(z * A, p * B);
  const sinTheta = Math.sin(theta);
  const cosTheta = Math.cos(theta);
  const num = z + EP2 * B * sinTheta * sinTheta * sinTheta;
  const den = p - E2 * A * cosTheta * cosTheta * cosTheta;

  return Math.atan2(num, den);
};
