import { ECLIPSE_CYLINDER_RADIUS_KM, eclipseFactor } from '@app/webworker/orbit-eclipse';

/*
 * Cylindrical umbra geometry by hand: a point is shadowed when it is behind the Earth along the Sun line
 * (along < 0) and its distance from that line, in z-scaled space (z * a/b), is below the equatorial radius a.
 */
describe('eclipseFactor boundaries and oblique Sun', () => {
  const alpha = 0.4;
  const a = ECLIPSE_CYLINDER_RADIUS_KM;
  const b = 6356.752314245; // WGS84 polar semi-axis (published)
  const k = a / b;

  it('treats the terminator plane (along = 0) as lit', () => {
    expect(eclipseFactor({ x: 0, y: 1000, z: 0 }, { x: 1, y: 0, z: 0 }, alpha)).toBe(1);
  });

  it('treats a point exactly on the cylinder wall as lit', () => {
    // x = -1024 keeps every product exact in binary floating point, so offAxis^2 equals a^2 exactly.
    expect(eclipseFactor({ x: -1024, y: a, z: 0 }, { x: 1, y: 0, z: 0 }, alpha)).toBe(1);
    expect(eclipseFactor({ x: -1024, y: a - 0.001, z: 0 }, { x: 1, y: 0, z: 0 }, alpha)).toBe(alpha);
  });

  it('applies the a/b scaling to the Sun vector as well as the position (Sun 45 deg above the equator)', () => {
    // Scaled-space Sun direction u = (1, 0, k)/|.|; in-plane perpendicular v = (-k, 0, 1)/|.|.
    const norm = Math.hypot(1, k);
    const u = [1 / norm, 0, k / norm];
    const v = [-k / norm, 0, 1 / norm];
    const point = (offset: number) => {
      const px = -7000 * u[0] + offset * v[0];
      const pz = -7000 * u[2] + offset * v[2];

      // scaled z back to the true ECI z
      return { x: px, y: 0, z: pz / k };
    };
    // The Sun vector handed in is the true (unscaled) direction: its z is divided by k.
    const sun = { x: u[0], y: 0, z: u[2] / k };

    expect(eclipseFactor(point(6360), sun, alpha)).toBe(alpha);
    expect(eclipseFactor(point(-6360), sun, alpha)).toBe(alpha);
    expect(eclipseFactor(point(6400), sun, alpha)).toBe(1);
    expect(eclipseFactor(point(-6400), sun, alpha)).toBe(1);
  });
});
