/**
 * Read-only access to the loaded plugins (Plugin API 2.0).
 *
 * Plugins that are disabled in the configuration, failed to load, or were destroyed are not loaded and do not
 * appear here. Look plugins up at use time; do not cache the instances, because the host can destroy a plugin.
 */
import { PluginRegistry } from '@app/engine/core/plugin-registry';
import type { KeepTrackPlugin } from '@app/engine/plugins/base-plugin';
import type { PluginId, PluginOf } from '@app/engine/plugins/plugin-api-map';

/** Frozen descriptor of a loaded plugin: no instance, no members. */
export interface PluginDescriptorInfo {
  readonly id: string;
  readonly name: string;
  /** True while the plugin is loaded and not destroyed. */
  readonly enabled: boolean;
  readonly state: PluginState;
}

/** Lifecycle state of a plugin. A {@link PluginInfo} reads it live from the plugin. */
export type PluginState = 'loaded' | 'destroyed';

/** Describes one loaded plugin. `id` and `version` are fixed; `name` (localized during startup) and `state` are read live. */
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
      get name(): string {
        return plugin.bottomIconLabel || plugin.id;
      },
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

/** True when a plugin with this id is loaded (it is not disabled, missing, failed to load or destroyed). */
export function isPluginLoaded(id: string): boolean {
  return PluginRegistry.getPluginById(id) !== null;
}

/**
 * Descriptors of every loaded plugin, in load order: a new frozen array of frozen `{ id, name, enabled, state }` objects.
 * It never contains a plugin instance. To act on another plugin use the capability views and commands of this API.
 */
export function getLoadedPlugins(): readonly PluginDescriptorInfo[] {
  return Object.freeze(
    PluginRegistry.plugins.map((plugin) => {
      const info = toInfo_(plugin);

      return Object.freeze({
        id: info.id,
        name: info.name,
        get enabled(): boolean {
          return info.state === 'loaded';
        },
        get state(): PluginState {
          return info.state;
        },
      });
    })
  );
}

/**
 * Host-only: the live plugin with `id`, typed through `PluginApiMap`. First-party plugins that drive each other use it
 * through `@keeptrack/plugin-api/internal`; it is not on the public entry.
 */
export function getFirstPartyPlugin<K extends PluginId>(id: K): PluginOf<K> | undefined;
export function getFirstPartyPlugin<T extends KeepTrackPlugin = KeepTrackPlugin>(id: string): T | undefined;
export function getFirstPartyPlugin(id: string): KeepTrackPlugin | undefined {
  return PluginRegistry.getPluginById(id) ?? undefined;
}

/** Host-only: every loaded plugin instance, in load order. */
export function getLoadedPluginInstances(): readonly KeepTrackPlugin[] {
  return PluginRegistry.plugins;
}
