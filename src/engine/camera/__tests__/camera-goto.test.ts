import { Camera } from '@app/engine/camera/camera';
import { CameraType } from '@app/engine/camera/camera-type';
import { SatMath } from '@app/engine/math/sat-math';
import { WGS84_A_KM, WGS84_B_KM } from '@app/engine/utils/constants';
import { DEG2RAD, Degrees, Milliseconds, RAD2DEG, Radians, TemeVec3 } from '@ootk/src/main';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { mat4, vec3 } from 'gl-matrix';

/* Programmatic go-to, driven through the real per-frame update until it converges. */
describe('Camera programmatic go-to', () => {
  let camera: Camera;

  const converge = () => {
    for (let i = 0; i < 3000; i++) {
      camera.draw(null);
      camera.update(16 as Milliseconds);
    }
  };

  /** Geodetic lat/lon of the surface point at screen center, read back from the drawn view matrix. */
  const screenCenter = (date: Date) => {
    camera.draw(null);
    const [x, y, z] = camera.getCamPos();
    const geocentricLat = Math.atan2(z, Math.hypot(x, y));
    const lat = Math.atan(Math.tan(geocentricLat) * (WGS84_A_KM / WGS84_B_KM) ** 2) * RAD2DEG;
    const lon = (Math.atan2(y, x) - SatMath.calculateTimeVariables(date).gmst) * RAD2DEG;

    return { lat, lon: ((((lon + 180) % 360) + 360) % 360) - 180 };
  };

  beforeEach(() => {
    setupStandardEnvironment();
    settingsManager.isCompensateForEarthRotation = false;
    camera = new Camera();
    camera.cameraType = CameraType.FIXED_TO_EARTH;
    camera.state.isAutoRotate = false;
    camera.state.zoomLevel = 0.6;
    camera.state.zoomTarget = 0.6;
  });

  it.each([0.3, 0.8])('changeZoom reaches %s from 0.6 after the user zoomed the other way', (zoom) => {
    camera.state.isZoomIn = zoom > 0.6;
    camera.changeZoom(zoom);
    converge();

    expect(camera.zoomLevel()).toBeCloseTo(zoom, 4);
  });

  it('lookAtLatLon reaches a lower zoom', () => {
    camera.lookAtLatLon(10 as Degrees, 20 as Degrees, 0.3, new Date('2026-11-25T12:00:00Z'));
    converge();

    expect(camera.zoomLevel()).toBeCloseTo(0.3, 4);
  });

  it.each([
    [0, 0, '2026-11-25T12:00:00Z'],
    [45, 90, '2026-01-02T00:30:00Z'],
    [-33.9, 151.2, '2026-03-20T23:59:00Z'],
    [64.3, -149.2, '2028-07-04T06:00:00Z'],
    [-70, -60, '2026-12-31T18:00:00Z'],
  ])('lookAtLatLon puts %s, %s at screen center at %s', (lat, lon, iso) => {
    const date = new Date(iso);

    camera.lookAtLatLon(lat as Degrees, lon as Degrees, 0.5, date);
    converge();

    const center = screenCenter(date);

    expect(Math.abs(center.lat - lat)).toBeLessThan(0.01);
    expect(Math.abs(((center.lon - lon + 540) % 360) - 180) * Math.cos(lat * DEG2RAD)).toBeLessThan(0.01);
  });

  /** Angle in degrees between the drawn screen-center ray and a world-space direction from the camera. */
  const centerRay = () => {
    camera.draw(null);
    const world = mat4.invert(mat4.create(), camera.matrixWorldInverse)!;
    const origin = vec3.fromValues(world[12], world[13], world[14]);
    // +Y of view space is straight into the screen (the Earth sits there when nothing is offset).
    const dir = vec3.normalize(vec3.create(), vec3.fromValues(world[4], world[5], world[6]));

    return { origin, dir };
  };

  /** Degrees between a surface point and the point where the screen-center ray meets the ellipsoid. */
  const centerError = (lat: number, lon: number, date: Date) => {
    const { origin, dir } = centerRay();
    const scale = [1 / WGS84_A_KM, 1 / WGS84_A_KM, 1 / WGS84_B_KM];
    const o = vec3.multiply(vec3.create(), origin, scale as vec3);
    const d = vec3.multiply(vec3.create(), dir, scale as vec3);
    const a = vec3.dot(d, d);
    const b = 2 * vec3.dot(o, d);
    const t = (-b - Math.sqrt(b * b - 4 * a * (vec3.dot(o, o) - 1))) / (2 * a);
    const [x, y, z] = vec3.scaleAndAdd(vec3.create(), origin, dir, t);
    const hitLat = Math.atan((Math.tan(Math.atan2(z, Math.hypot(x, y))) * WGS84_A_KM ** 2) / WGS84_B_KM ** 2);
    const hitLon = Math.atan2(y, x) - SatMath.calculateTimeVariables(date).gmst;
    const cosAngle = Math.sin(hitLat) * Math.sin(lat * DEG2RAD) + Math.cos(hitLat) * Math.cos(lat * DEG2RAD) * Math.cos(hitLon - lon * DEG2RAD);

    return Math.acos(Math.min(1, cosAngle)) * RAD2DEG;
  };

  it('lookAtLatLon centers the point after the user panned, tilted and left auto-rotate on', () => {
    const date = new Date('2026-11-25T12:00:00Z');

    camera.state.panCurrent = { x: 400, y: 0, z: -300 };
    camera.state.localRotateCurrent = { pitch: 0.05 as Radians, roll: 0.02 as Radians, yaw: -0.08 as Radians };
    camera.state.localRotateTarget = { ...camera.state.localRotateCurrent };
    camera.autoRotate(true);
    settingsManager.isAutoRotateL = true;

    camera.lookAtLatLon(45 as Degrees, 90 as Degrees, 0.5, date);
    converge();

    expect(camera.state.isAutoRotate).toBe(false);
    expect(centerError(45, 90, date)).toBeLessThan(0.01);
  });

  it.each([
    [45, 90, '2026-01-02T00:30:00Z'],
    [-33.9, 151.2, '2026-07-20T23:59:00Z'],
    [64.3, -149.2, '2026-11-25T12:00:00Z'],
  ])('snapToGroundPoint puts %s, %s at screen center at %s', (lat, lon, iso) => {
    const date = new Date(iso);

    settingsManager.isAutoRotateL = true;
    camera.autoRotate(true);
    camera.snapToGroundPoint(lat as Degrees, lon as Degrees, date);
    converge();

    expect(centerError(lat, lon, date)).toBeLessThan(0.01);
  });

  it.each(['2026-01-02T00:30:00Z', '2026-07-20T23:59:00Z', '2026-11-25T12:00:00Z'])('lookAtPosition points the screen center at a distant position at %s', (iso) => {
    const date = new Date(iso);
    const pos = { x: 3e8, y: -5e8, z: 4e8 } as TemeVec3;

    camera.lookAtPosition(pos, false);
    converge();

    const want = vec3.normalize(vec3.create(), vec3.fromValues(pos.x, pos.y, pos.z));
    const angle = Math.acos(Math.min(1, vec3.dot(centerRay().dir, want))) * RAD2DEG;

    expect(angle).toBeLessThan(0.5);
  });
});
