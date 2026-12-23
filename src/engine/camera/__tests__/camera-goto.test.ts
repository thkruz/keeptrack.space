import { Camera } from '@app/engine/camera/camera';
import { CameraType } from '@app/engine/camera/camera-type';
import { Degrees, Milliseconds } from '@ootk/src/main';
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
});
