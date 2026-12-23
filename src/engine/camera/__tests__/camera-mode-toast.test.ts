import { Camera } from '@app/engine/camera/camera';
import { CameraType } from '@app/engine/camera/camera-type';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { errorManagerInstance } from '@app/engine/utils/errorManager';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { readdirSync, readFileSync } from 'fs';
import { resolve } from 'path';
import { vi } from 'vitest';

/** Every camera the v key can reach names itself; polar view used to toast "Invalid Camera Type: 5". */
const reachable = Object.values(CameraType).filter((type): type is CameraType => typeof type === 'number' && type !== CameraType.CURRENT && type !== CameraType.MAX_CAMERA_TYPES);

describe('camera mode toast', () => {
  beforeEach(() => setupStandardEnvironment());
  afterEach(() => vi.restoreAllMocks());

  it.each(reachable.map((type) => [CameraType[type], type] as const))('the v key into %s toasts a mode name', (_name, type) => {
    const camera = new Camera();
    const toastSpy = vi.spyOn(ServiceLocator.getUiManager(), 'toast');
    const logSpy = vi.spyOn(errorManagerInstance, 'log');

    toastSpy.mockClear();
    logSpy.mockClear();

    vi.spyOn(camera, 'changeCameraType').mockImplementation(() => {
      camera.cameraType = type;
    });
    camera.inputHandler.keyDownv_();

    expect(logSpy).not.toHaveBeenCalled();
    expect(toastSpy).toHaveBeenCalledTimes(1);
    expect(toastSpy.mock.calls[0][0]).toBeTruthy();
  });

  it('every locale has the polar view mode name', () => {
    const dir = resolve(__dirname, '../../../locales');

    for (const file of readdirSync(dir).filter((f) => f.endsWith('.src.json'))) {
      expect(JSON.parse(readFileSync(resolve(dir, file), 'utf8')).toasts.cameraPolarView, file).toBeTruthy();
    }
  });
});
