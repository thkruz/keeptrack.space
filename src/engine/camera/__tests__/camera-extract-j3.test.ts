import { Camera } from '@app/engine/camera/camera';
import { PluginRegistry } from '@app/engine/core/plugin-registry';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { vi } from 'vitest';

/* Direct tests for the helpers split out of the pan reset finalizer and zoomWheel. */
describe('Camera extracted helpers', () => {
  let camera: Camera;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let cam: any;

  beforeEach(() => {
    setupStandardEnvironment();
    camera = new Camera();
    cam = camera;
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  const zeroAll = () => {
    cam.state.panCurrent.x = 0;
    cam.state.panCurrent.y = 0;
    cam.state.panCurrent.z = 0;
    cam.state.fpsPos[0] = 0;
    cam.state.fpsPos[1] = 0;
    cam.state.fpsPos[2] = 0;
  };

  describe('zeroNearOriginPan_ and isPanAtOrigin_', () => {
    it('snaps each axis inside 0.5 to zero and leaves larger values', () => {
      cam.state.panCurrent.x = 0.4;
      cam.state.panCurrent.y = -0.49;
      cam.state.panCurrent.z = 0.6;
      cam.state.fpsPos[0] = -0.5;
      cam.state.fpsPos[1] = 0.1;
      cam.state.fpsPos[2] = -0.7;

      cam.zeroNearOriginPan_();

      expect(cam.state.panCurrent.x).toBe(0);
      expect(cam.state.panCurrent.y).toBe(0);
      expect(cam.state.panCurrent.z).toBe(0.6);
      expect(cam.state.fpsPos[0]).toBe(-0.5);
      expect(cam.state.fpsPos[1]).toBe(0);
      expect(cam.state.fpsPos[2]).toBe(-0.7);
    });

    it.each([
      ['panCurrent', 'x'],
      ['panCurrent', 'y'],
      ['panCurrent', 'z'],
      ['fpsPos', 0],
      ['fpsPos', 1],
      ['fpsPos', 2],
    ])('%s[%s] is zeroed inside the limit and kept outside it on both sides', (group, key) => {
      const target = cam.state[group as string];

      for (const [value, expected] of [
        [0.49, 0],
        [-0.49, 0],
        [0.5, 0.5],
        [-0.5, -0.5],
        [3, 3],
        [-3, -3],
      ]) {
        zeroAll();
        target[key as string] = value;
        cam.zeroNearOriginPan_();
        expect(target[key as string]).toBe(expected);
      }
    });

    it('reports the origin only when all six values are exactly zero', () => {
      zeroAll();
      expect(cam.isPanAtOrigin_()).toBe(true);

      const setters: Array<() => void> = [
        () => (cam.state.panCurrent.x = 1),
        () => (cam.state.panCurrent.y = 1),
        () => (cam.state.panCurrent.z = 1),
        () => (cam.state.fpsPos[0] = 1),
        () => (cam.state.fpsPos[1] = 1),
        () => (cam.state.fpsPos[2] = 1),
      ];

      for (const set of setters) {
        zeroAll();
        set();
        expect(cam.isPanAtOrigin_()).toBe(false);
      }
    });
  });

  describe('applyWheelZoomDistance_', () => {
    const withSelected = (selectedSat: number) => vi.spyOn(PluginRegistry, 'getPlugin').mockReturnValue({ selectedSat } as never);

    beforeEach(() => {
      cam.state.speedModifier = 1;
      cam.state.zoomLevel = 0.5;
      cam.state.zoomTarget = 0.5;
      cam.state.camDistBuffer = 1000;
    });

    it('moves the zoom target when no satellite is selected', () => {
      withSelected(-1);
      settingsManager.isZoomStopsSnappedOnSat = false;

      cam.applyWheelZoomDistance_(-100);

      expect(cam.state.zoomTarget).toBeCloseTo(0.5 + (-100 / 100 / 25) * 0.5, 10);
      expect(cam.state.camDistBuffer).toBe(1000);
    });

    it('scales the distance buffer when snapped on a satellite', () => {
      withSelected(5);
      settingsManager.isZoomStopsSnappedOnSat = false;
      cam.state.camZoomSnappedOnSat = true;

      cam.applyWheelZoomDistance_(100);

      expect(cam.state.camDistBuffer).toBeCloseTo(1200, 6);
      expect(cam.state.zoomTarget).toBe(0.5);
    });

    it('uses the standard zoom when snapping is disabled or the camera is not snapped', () => {
      withSelected(5);
      settingsManager.isZoomStopsSnappedOnSat = true;
      cam.state.camZoomSnappedOnSat = true;
      cam.applyWheelZoomDistance_(-100);
      expect(cam.state.camDistBuffer).toBe(1000);

      settingsManager.isZoomStopsSnappedOnSat = false;
      cam.state.camZoomSnappedOnSat = false;
      cam.applyWheelZoomDistance_(-100);
      expect(cam.state.camDistBuffer).toBe(1000);
    });
  });
});
