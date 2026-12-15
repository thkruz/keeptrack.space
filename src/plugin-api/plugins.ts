/**
 * Read-only access to the loaded plugins (Plugin API 2.0).
 *
 * Plugins that are disabled in the configuration, failed to load, or were destroyed are not loaded and do not
 * appear here. Look plugins up at use time; do not cache the instances, because the host can destroy a plugin.
 */
import { PluginRegistry } from '@app/engine/core/plugin-registry';
import type { KeepTrackPlugin } from '@app/engine/plugins/base-plugin';
import type { PluginApiMap, PluginId } from '@app/engine/plugins/plugin-api-map';

/** Lifecycle state of a plugin. A {@link PluginInfo} reads it live from the plugin. */
export type PluginState = 'loaded' | 'destroyed';

/** Describes one loaded plugin. `id`, `name` and `version` are fixed; `state` is read live. */
export interface PluginInfo {
  /** Registry id (the plugin's `id`, which is also its key in `PluginApiMap` when it publishes one). */
  readonly id: string;
  /** Display name: the bottom-icon label when the plugin has one, otherwise the id. */
  readonly name: string;
  /** The plugin's `version` string when it declares one; undefined otherwise. */
  readonly version?: string;
  /** `'loaded'` while the plugin is in the registry, `'destroyed'` after the host destroyed it. */
  readonly state: PluginState;
}

const infoCache_ = new WeakMap<KeepTrackPlugin, PluginInfo>();

function toInfo_(plugin: KeepTrackPlugin): PluginInfo {
  let info = infoCache_.get(plugin);

  if (!info) {
    const version = (plugin as { version?: unknown }).version;

    info = Object.freeze({
      id: plugin.id,
      name: plugin.bottomIconLabel || plugin.id,
      ...(typeof version === 'string' ? { version } : {}),
      get state(): PluginState {
        return plugin.isDestroyed ? 'destroyed' : 'loaded';
      },
    });
    infoCache_.set(plugin, info);
  }

  return info;
}

/** Every loaded plugin, in load order. A new array on each call; the entries are frozen. */
export function listPlugins(): readonly PluginInfo[] {
  return Object.freeze(PluginRegistry.plugins.map(toInfo_));
}

/**
 * The loaded plugin with `id`, typed through `PluginApiMap` when the plugin publishes an entry there.
 * Returns `undefined` when no plugin with that id is loaded (disabled, not installed, failed to load or destroyed);
 * it never throws for a missing plugin.
 */
export function getPlugin<K extends PluginId>(id: K): PluginApiMap[K] | undefined;
export function getPlugin<T extends KeepTrackPlugin = KeepTrackPlugin>(id: string): T | undefined;
export function getPlugin(id: string): KeepTrackPlugin | undefined {
  return PluginRegistry.getPluginById(id) ?? undefined;
}

/** Every loaded plugin instance, in load order (for capability scans such as `hasCommandPaletteCommands`). */
export function getLoadedPlugins(): readonly KeepTrackPlugin[] {
  return PluginRegistry.plugins;
}
