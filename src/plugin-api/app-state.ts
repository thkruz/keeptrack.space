/**
 * Plugin API 2.0 boot state. Replaces the 1.x `currentKeepTrack` export, which handed every plugin the whole
 * application object (engine, plugin manager and raw managers included).
 */
import { currentKeepTrack } from '@app/keeptrack-instance';

/**
 * True once the app has finished loading the catalog and the managers (`KeepTrack.isInitialized`). Before that,
 * catalog, sensor and selection reads throw `PluginApiUnavailableError`. Never throws.
 */
export function isAppInitialized(): boolean {
  return currentKeepTrack?.isInitialized === true;
}

/** True once boot has finished: every plugin loaded and the start-up callbacks ran (`KeepTrack.isReady`). Never throws. */
export function isAppReady(): boolean {
  return currentKeepTrack?.isReady === true;
}
