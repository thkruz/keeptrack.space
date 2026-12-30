/**
 * Settings commands for the write sites the group commands in `./settings` do not reach (Plugin API 2.0, v14
 * decision 2): a typed single-key router for controls bound to a key at runtime, the object-size shader limits, the
 * catalog reference time and whole plugin blocks restored from a saved scenario.
 *
 * Like the group commands, none of these persist; call `saveSettings()` for that.
 */

import { PluginRegistry } from '@app/engine/core/plugin-registry';
import { EventBus } from '@app/engine/events/event-bus';
import { EventBusEvent } from '@app/engine/events/event-bus-events';
import { isAccountKey } from '@app/engine/persistence/storage-scope';
import type { GraphicsQualityLevel } from '@app/engine/plugins/core/plugin-capabilities';
import type { PluginScope } from '@app/engine/plugins/plugin-scope';
import { PersistenceManager, type StorageKey } from '@app/engine/utils/persistence-manager';
import type { KeepTrackPluginsConfiguration } from '@app/plugins/keeptrack-plugins-configuration';
import { applyPersistedSetting, SETTINGS_MENU_OWNED_KEYS } from '@app/settings/persisted-settings-table';
import { settingsManager } from '@app/settings/settings';
import { requireCommandOwner } from './command-owners';
import {
  type BehaviorSettings,
  type CameraSettingsPatch,
  type DisplaySettings,
  type GraphicsSettingsPatch,
  type ObserverSettings,
  type SearchSettings,
  updateBehaviorSettings,
  updateCameraSettings,
  updateDisplaySettings,
  updateGraphicsSettings,
  updateObserverSettings,
  updateSearchSettings,
} from './settings';
import {
  BEHAVIOR_SETTING_KEYS,
  CAMERA_SETTING_KEYS,
  DISPLAY_SETTING_KEYS,
  GRAPHICS_SETTING_KEYS,
  OBSERVER_SETTING_KEYS,
  RUNTIME_SETTING_KEYS,
  SEARCH_SETTING_KEYS,
} from './settings-groups';

/**
 * The settings a plugin may change with a key chosen at runtime: the closed list {@link RUNTIME_SETTING_KEYS}, one
 * entry per key some plugin control or restore loop binds. Not every group key; a fixed key uses its group command.
 */
export type UpdatableSettingKey = (typeof RUNTIME_SETTING_KEYS)[number];

/** Value type of each {@link UpdatableSettingKey}. */
export type UpdatableSettings = Pick<
  Required<DisplaySettings & GraphicsSettingsPatch & SearchSettings & CameraSettingsPatch & ObserverSettings & BehaviorSettings>,
  UpdatableSettingKey
>;

const ROUTES_: readonly (readonly [readonly string[], (patch: Record<string, unknown>) => string[]])[] = [
  [DISPLAY_SETTING_KEYS, (p) => updateDisplaySettings(p as DisplaySettings)],
  [GRAPHICS_SETTING_KEYS, (p) => updateGraphicsSettings(p as GraphicsSettingsPatch)],
  [SEARCH_SETTING_KEYS, (p) => updateSearchSettings(p as SearchSettings)],
  [CAMERA_SETTING_KEYS, (p) => updateCameraSettings(p as CameraSettingsPatch)],
  [OBSERVER_SETTING_KEYS, (p) => updateObserverSettings(p as ObserverSettings)],
  [BEHAVIOR_SETTING_KEYS, (p) => updateBehaviorSettings(p as BehaviorSettings)],
];

/** True when `key` is a setting {@link updateSetting} accepts. Narrows a runtime key (e.g. from a `data-` attribute). */
export function isUpdatableSettingKey(key: string): key is UpdatableSettingKey {
  return (RUNTIME_SETTING_KEYS as readonly string[]).includes(key);
}

/**
 * Change one setting through the group command that owns it, with the same validation and `settingsUpdated` event.
 * Only for controls whose key is chosen at runtime from {@link RUNTIME_SETTING_KEYS}; a fixed key uses its group
 * command. Returns the keys that changed (empty when the value was already set). Throws RangeError for any other key,
 * so it is not a way to write arbitrary settings.
 */
export function updateSetting<K extends UpdatableSettingKey>(key: K, value: UpdatableSettings[K]): string[] {
  const route = isUpdatableSettingKey(key) ? ROUTES_.find(([keys]) => keys.includes(key)) : undefined;

  if (!route) {
    throw new RangeError(`Settings not changed: ${String(key)} is not a runtime-key setting`);
  }

  return route[1]({ [key]: value });
}

const GRAPHICS_QUALITY_LEVELS_: readonly GraphicsQualityLevel[] = ['low', 'medium', 'high', 'ultra'];

/** The part of the Graphics menu that knows which value every control has at each level. */
interface GraphicsMenu_ {
  getQualityLevel(): GraphicsQualityLevel | 'custom';
  setQualityLevel(level: GraphicsQualityLevel): void;
}

const graphicsMenu_ = () => PluginRegistry.getPluginByName('GraphicsMenuPlugin') as unknown as GraphicsMenu_ | null | undefined;

/**
 * The overall graphics quality that all controls of the Graphics menu match now, or `'custom'` when they match no
 * level. Null when the app has no Graphics menu. `settingsManager.graphicsQuality` is only the level chosen last.
 */
export function getGraphicsQualityLevel(): GraphicsQualityLevel | 'custom' | null {
  return graphicsMenu_()?.getQualityLevel() ?? null;
}

/**
 * Move every quality-aware control of the Graphics menu to its value at `level`, as its own buttons do, and save the
 * choice. Returns false when the app has no Graphics menu. Throws RangeError for an unknown level.
 */
export function setGraphicsQualityLevel(level: GraphicsQualityLevel): boolean {
  if (!GRAPHICS_QUALITY_LEVELS_.includes(level)) {
    throw new RangeError(`Graphics quality not changed: ${String(level)} is not a level`);
  }
  const menu = graphicsMenu_();

  menu?.setQualityLevel(level);

  return Boolean(menu);
}

/** Dot size limits of the object shader, pixels. */
export interface ObjectSizeSettings {
  minSize?: number;
  maxSize?: number;
  minSizePlanetarium?: number;
  maxSizePlanetarium?: number;
}

const OBJECT_SIZE_KEYS_ = ['minSize', 'maxSize', 'minSizePlanetarium', 'maxSizePlanetarium'] as const;

/**
 * Change the object dot size limits (`satShader`). Values must be positive and finite, and each minimum at most its
 * maximum after the patch. Emits `settingsUpdated('graphics', ['satShader.minSize', ...])`. Returns the changed keys.
 */
export function updateObjectSizeSettings(patch: Readonly<ObjectSizeSettings>): string[] {
  const shader = settingsManager.satShader as Record<(typeof OBJECT_SIZE_KEYS_)[number], number>;
  const next = { ...shader, ...patch };
  const errors: string[] = [];

  for (const key of Object.keys(patch)) {
    const value = (patch as Record<string, unknown>)[key];

    if (!(OBJECT_SIZE_KEYS_ as readonly string[]).includes(key)) {
      errors.push(`${key} is not an object size setting`);
    } else if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
      errors.push(`${key} must be a positive finite number (got ${JSON.stringify(value)})`);
    }
  }
  if (errors.length === 0 && next.minSize > next.maxSize) {
    errors.push('minSize must not exceed maxSize');
  }
  if (errors.length === 0 && next.minSizePlanetarium > next.maxSizePlanetarium) {
    errors.push('minSizePlanetarium must not exceed maxSizePlanetarium');
  }
  if (errors.length > 0) {
    throw new RangeError(`Settings not changed: ${errors.join('; ')}`);
  }
  const changed: string[] = [];

  for (const key of OBJECT_SIZE_KEYS_) {
    const value = patch[key];

    if (typeof value === 'number' && shader[key] !== value) {
      shader[key] = value;
      changed.push(`satShader.${key}`);
    }
  }
  if (changed.length > 0) {
    EventBus.getInstance().emit(EventBusEvent.settingsUpdated, 'graphics', changed);
  }

  return changed;
}

/**
 * Set the time catalog ages are measured against (a historic catalog snapshot), or null for the wall clock. The
 * catalog loader clears it on every reload, so set it after loading.
 */
export function setCatalogReferenceTime(time: Date | number | null): void {
  const ms = time instanceof Date ? time.getTime() : time;

  if (ms !== null && (typeof ms !== 'number' || !Number.isFinite(ms))) {
    throw new RangeError(`setCatalogReferenceTime: time must be a valid Date, finite epoch milliseconds or null, got ${String(time)}`);
  }
  settingsManager.catalogReferenceTime = ms;
}

/**
 * Replace a plugin's whole settings block with one saved earlier (scenario restore): `true`/`false` for a plugin
 * whose block is just its on/off flag, or the saved object. Only blocks that exist can be restored; the object is
 * copied. Whether the plugin is loaded does not change until the next start. Emits
 * `settingsUpdated('plugin', ['plugins.<key>'])`.
 */
export function restorePluginSettings(configKey: keyof KeepTrackPluginsConfiguration & string, block: boolean | Readonly<Record<string, unknown>>): void {
  const plugins = settingsManager.plugins as unknown as Record<string, unknown>;

  if (!(configKey in plugins)) {
    throw new RangeError(`Settings not changed: no plugin settings block "${configKey}"`);
  }
  if (typeof block !== 'boolean' && (typeof block !== 'object' || block === null || Array.isArray(block))) {
    throw new RangeError(`Settings not changed: plugins.${configKey} must be a boolean or a settings object`);
  }
  plugins[configKey] = typeof block === 'boolean' ? block : { ...block };
  EventBus.getInstance().emit(EventBusEvent.settingsUpdated, 'plugin', [`plugins.${configKey}`]);
}

/** The persisted settings that follow the signed-in account (not the device), as storage keys. */
export function getAccountSettingKeys(): StorageKey[] {
  return SETTINGS_MENU_OWNED_KEYS.filter((key) => isAccountKey(key));
}

/**
 * Re-read one persisted setting from storage and apply it to the live settings, through the same parser the app uses
 * at start-up (a corrupt stored value is logged and skipped). Use it when storage changed under the app, e.g. a reset
 * or another tab. Pass `raw` to apply that stored value instead; null restores the setting's default (the value this
 * session started with). Returns false when `key` is not one of the persisted settings.
 */
export function reloadPersistedSetting(key: StorageKey, raw: string | null = PersistenceManager.getInstance().getItem(key)): boolean {
  return applyPersistedSetting(settingsManager, key, raw);
}

/**
 * Erase every persisted setting, the app's and every plugin's, from browser storage (a reset to factory state on the next
 * start). The live settings in memory are not changed. Only a loaded first-party plugin may call it, with its own scope
 * (`this.scope_`): it destroys data other plugins own.
 *
 * @throws PluginApiUnavailableError when the scope is not the loaded owner's scope (the command owner table); nothing is erased.
 */
export function clearAllPersistedSettings(scope: PluginScope): void {
  requireCommandOwner(scope, 'clearAllPersistedSettings');
  PersistenceManager.getInstance().clear();
}
