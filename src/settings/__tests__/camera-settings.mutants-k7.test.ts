import { CameraSettings, defaultCameraSettings } from '@app/settings/camera-settings';

// Shipped defaults: the camera starts auto-rotating left only, never pans or zooms on its own,
// and follows a selected satellite smoothly. Changing one of these changes first-run behaviour.
describe('CameraSettings shipped defaults', () => {
  it('auto rotate runs left only; no auto pan or other rotation', () => {
    const s = new CameraSettings();

    expect([s.isAutoRotateL, s.isAutoRotateR, s.isAutoRotateU, s.isAutoRotateD]).toEqual([true, false, false, false]);
    expect([s.isAutoPanL, s.isAutoPanR, s.isAutoPanU, s.isAutoPanD]).toEqual([false, false, false, false]);
  });

  it('zooming stops rotation but does not unsnap from a satellite, and no automatic zoom', () => {
    const s = new CameraSettings();

    expect(s.isZoomStopsRotation).toBe(true);
    expect(s.isZoomStopsSnappedOnSat).toBe(false);
    expect([s.isAutoZoomIn, s.isAutoZoomOut]).toEqual([false, false]);
  });

  it('camera controls are enabled and the globe is not being dragged', () => {
    const s = new CameraSettings();

    expect(s.disableCameraControls).toBe(false);
    expect(s.isDragging).toBe(false);
  });

  it('selecting a satellite focuses it with a smooth transition', () => {
    const s = new CameraSettings();

    expect(s.isFocusOnSatelliteWhenSelected).toBe(true);
    expect(s.isSmoothCameraTransitions).toBe(true);
  });

  it('offset camera mode shifts the view +15000 in X and -6000 (toward negative Z) in Z', () => {
    const s = new CameraSettings();

    expect(s.offsetCameraModeX).toBe(15000);
    expect(s.offsetCameraModeZ).toBe(-6000);
  });

  it('local rotation is enabled, the widget is hidden and Earth rotation is compensated', () => {
    const s = new CameraSettings();

    expect(s.isLocalRotateEnabled).toBe(true);
    expect(s.drawCameraWidget).toBe(false);
    expect(s.isCompensateForEarthRotation).toBe(true);
  });

  it('the exported default instance matches a fresh instance', () => {
    expect(defaultCameraSettings).toEqual(new CameraSettings());
  });
});
