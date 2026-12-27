import { settingsManager as appSettings, SettingsManager } from '@app/settings/settings';
import { vi } from 'vitest';

/**
 * Plugin API 2.0 commands (src/plugin-api/camera.ts, time.ts) delegate to methods on the real Camera and
 * TimeManager. A hand-built mock of either object must carry those methods, or the first command call throws
 * "is not a function". These helpers add any that are missing, and leave methods a test supplied untouched, so
 * a test can still spy on or override one.
 *
 * `setCameraType`, `changeZoom`, `camSnap` and `changePropRate` mirror the real field write (the observable effect a test asserts on);
 * the rest are plain spies.
 */

/** Add the Camera methods the camera commands call (see src/plugin-api/camera.ts). Returns the same object. */
export const withCameraCommandMocks = <T extends Record<string, unknown>>(camera: T): T => {
  const c = camera as Record<string, unknown>;
  const add = (name: string, impl: (...args: never[]) => unknown = () => undefined) => {
    if (typeof c[name] !== 'function') {
      c[name] = vi.fn(impl);
    }
  };

  add('setCameraType', (type: number) => {
    c.cameraType = type;
  });
  add('restoreCameraType', (type: number) => {
    c.cameraType = type;
  });
  add('changeZoom', (zoom: number) => {
    const state = c.state as { zoomTarget?: number } | undefined;

    if (state) {
      state.zoomTarget = zoom;
    }
  });
  add('snapZoomToDistance');
  add('camSnap', (pitch: number, yaw: number) => {
    const state = c.state as Record<string, unknown> | undefined;

    if (state) {
      state.camPitchTarget = pitch;
      state.camYawTarget = yaw;
      state.isAutoPitchYawToTarget = true;
    }
  });
  add('lookAtLatLon');
  add('snapToGroundPoint');
  add('autoRotate');
  add('resetRotation');
  add('setFieldOfView');

  return camera;
};

/** Add the TimeManager methods the time commands call (see src/plugin-api/time.ts). Returns the same object. */
export const withTimeCommandMocks = <T extends Record<string, unknown>>(tm: T): T => {
  const t = tm as Record<string, unknown>;
  const add = (name: string, impl: (...args: never[]) => unknown = () => undefined) => {
    if (typeof t[name] !== 'function') {
      t[name] = vi.fn(impl);
    }
  };

  add('changePropRate', (rate: number) => {
    t.propRate = rate;
  });
  add('changeStaticOffset');
  add('changeSimulationTime');
  add('calculateSimulationTime');

  return tm;
};

/**
 * Plugin API commands write the app settings module instance, so a test that installs a fresh
 * `new SettingsManager()` as the global would read a different object than the command wrote.
 * Reset the module instance to a freshly initialised state and return it, to install as the global.
 */
export const resetAppSettings = (isShowSplashScreen = false): SettingsManager => {
  const fresh = new SettingsManager();

  fresh.isShowSplashScreen = isShowSplashScreen;
  fresh.init();
  Object.assign(appSettings, fresh);

  return appSettings;
};
