/**
 * Compile-time contract of the read-only settings, camera and time views (Plugin API 2.0, docs/plugin-api.md,
 * "Settings, camera and time"). Checked by `npm run typecheck`; never executed. Each `// @ts-expect-error` fails the
 * check when the error it guards disappears, so exposing a writable field, a mutating method or a manager class on a
 * public subpath turns this file red.
 */
import {
  getCamera,
  getTime,
  keepTrackApi,
  settings,
  settingsManager,
  updateDisplaySettings,
  updateSetting,
} from '@keeptrack/plugin-api';
// @ts-expect-error -- the SettingsManager class is internal
import { SettingsManager } from '@keeptrack/plugin-api';
// @ts-expect-error -- the TimeManager class is internal
import { TimeManager } from '@keeptrack/plugin-api';
// @ts-expect-error -- the Camera class is internal
import { Camera } from '@keeptrack/plugin-api/rendering';
import { ViewportManager } from '@keeptrack/plugin-api/rendering';
// @ts-expect-error -- /catalog does not re-export the Camera class
import { Camera as CatalogCamera } from '@keeptrack/plugin-api/catalog';
// @ts-expect-error -- /storage does not re-export the SettingsManager class
import { SettingsManager as StorageSettings } from '@keeptrack/plugin-api/storage';
// @ts-expect-error -- /analysis does not re-export the TimeManager class
import { TimeManager as AnalysisTime } from '@keeptrack/plugin-api/analysis';

export function readsStillWork(): number {
  const camera = getCamera();
  const time = getTime();

  return (settingsManager.isDrawOrbits ? 1 : 0) + settings.satShader.minSize + camera.state.zoomLevel + time.propRate + keepTrackApi.getMainCamera().fov;
}

export function settingsWritesFail(): void {
  // @ts-expect-error -- settings fields are read-only
  settingsManager.isDrawOrbits = true;
  // @ts-expect-error -- the view under its 2.0 name is read-only too
  settings.isDrawOrbits = true;
  // @ts-expect-error -- nested objects are read-only
  settings.satShader.minSize = 1;
  // @ts-expect-error -- nested arrays are read-only
  settingsManager.colors.payload[0] = 1;
  // @ts-expect-error -- the view has no persistence method
  settingsManager.loadPersistedSettings();
  // @ts-expect-error -- updateSetting takes only the closed list of runtime keys
  updateSetting('isDrawSun', true);

  // The supported route: a named group command.
  updateDisplaySettings({ isDrawOrbits: true });
}

export function cameraWritesFail(): void {
  const camera = getCamera();

  // @ts-expect-error -- camera fields are read-only
  camera.cameraType = 0;
  // @ts-expect-error -- camera state is read-only
  camera.state.zoomLevel = 0.5;
  // @ts-expect-error -- the 1.x getter returns the same view
  keepTrackApi.getMainCamera().state.camPitch = 0;
  // @ts-expect-error -- matrices are read-only
  camera.projectionMatrix[0] = 1;
  // @ts-expect-error -- no mutating camera method on the view
  camera.zoomTo(0.5);
  // @ts-expect-error -- no mutating camera method on the view
  camera.reset();
  // @ts-expect-error -- viewport panes do not expose their camera
  ViewportManager.getInstance().getMainViewport()?.camera;
}

export function timeWritesFail(): void {
  const time = getTime();

  // @ts-expect-error -- time fields are read-only
  time.propRate = 2;
  // @ts-expect-error -- the 1.x getter returns the same view
  keepTrackApi.getTimeManager().simulationTimeObj = new Date();
  // @ts-expect-error -- no mutating time method on the view
  time.changeStaticOffset(0);
  // @ts-expect-error -- no mutating time method on the view
  keepTrackApi.getTimeManager().changePropRate(1);
}

export const unusedImports = [SettingsManager, TimeManager, Camera, CatalogCamera, StorageSettings, AnalysisTime];
