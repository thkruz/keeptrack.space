import { CameraSettings, defaultCameraSettings } from '@app/settings/camera-settings';

describe('CameraSettings', () => {
  it('the exported default instance matches a fresh instance', () => {
    expect(defaultCameraSettings).toEqual(new CameraSettings());
  });
});
