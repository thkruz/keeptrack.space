import { Camera } from '@app/engine/camera/camera';
import { CameraType } from '@app/engine/camera/camera-type';
import { SatMath } from '@app/engine/math/sat-math';
import { WGS84_A_KM, WGS84_B_KM } from '@app/engine/utils/constants';
import { DEG2RAD, Degrees, Milliseconds, RAD2DEG } from '@ootk/src/main';
import { setupStandardEnvironment } from '@test/environment/standard-env';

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
});
