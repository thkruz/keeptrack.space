import { geodeticLatitudeRad, WGS84_ELLIPSOID } from '@app/engine/rendering/shaders/wgs84-ellipsoid';
import { WGS84_A_KM, WGS84_B_KM } from '@app/engine/utils/constants';
import { Degrees, eci2lla, Kilometers, lla2ecef, WGS84_E2 } from '@ootk/src/main';

const DEG = Math.PI / 180;

describe('WGS84 ellipsoid', () => {
  it('uses literals that match the WGS84 definition', () => {
    const { A, B, E2, EP2 } = WGS84_ELLIPSOID;

    expect(A).toBe(WGS84_A_KM);
    expect(Math.abs(B - WGS84_B_KM)).toBeLessThan(1e-7);
    expect(Math.abs(E2 - WGS84_E2)).toBeLessThan(1e-14);
    expect(Math.abs(EP2 - (A * A - B * B) / (B * B))).toBeLessThan(1e-10);
  });
});

describe('geodeticLatitudeRad', () => {
  const cases: [number, number][] = [];

  for (const lat of [0, 30, 45, 60, 89.9, -45]) {
    for (const alt of [0, 500, 35786]) {
      cases.push([lat, alt]);
    }
  }

  it.each(cases)('lat %d deg, alt %d km matches ootk eci2lla within 1e-6 rad', (lat, alt) => {
    const ecef = lla2ecef({ lat: lat as Degrees, lon: 37 as Degrees, alt: alt as Kilometers });
    const ootkLat = eci2lla(ecef, 0).lat * DEG;
    const mirrorLat = geodeticLatitudeRad(ecef.x, ecef.y, ecef.z);

    expect(Math.abs(mirrorLat - lat * DEG)).toBeLessThan(1e-6);
    expect(Math.abs(mirrorLat - ootkLat)).toBeLessThan(1e-6);
  });

  it('returns +-90 deg on the pole axis', () => {
    expect(geodeticLatitudeRad(0, 0, WGS84_B_KM)).toBeCloseTo(Math.PI / 2, 12);
    expect(geodeticLatitudeRad(0, 0, -WGS84_B_KM - 500)).toBeCloseTo(-Math.PI / 2, 12);
  });
});
