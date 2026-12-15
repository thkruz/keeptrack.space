import { Constructor } from '@app/engine/core/interfaces';
import { KeepTrackPlugin } from '../plugins/base-plugin';
import type { PluginApiMap, PluginId } from '../plugins/plugin-api-map';
import { FeatureProviders } from './feature-providers';

export class PluginRegistry {
  private static readonly instance_ = new PluginRegistry();

  loadedPlugins = <KeepTrackPlugin[]>[];

  /**
   * Gets the list of all loaded plugins.
   */
  static get plugins(): readonly KeepTrackPlugin[] {
    return this.instance_.loadedPlugins;
  }

  /** Method for unregistering all plugins during testing */
  static unregisterAllPlugins() {
    this.instance_.loadedPlugins = [];
    FeatureProviders.clear();
  }

  static getPlugin<T extends KeepTrackPlugin>(pluginClass: Constructor<T>): T | null {
    if (this.instance_.loadedPlugins.some((plugin: KeepTrackPlugin) => plugin instanceof pluginClass)) {
      return this.instance_.loadedPlugins.find((plugin: KeepTrackPlugin) => plugin instanceof pluginClass) as T;
    }

    return null;
  }

  static addPlugin(plugin: KeepTrackPlugin) {
    if (this.instance_.loadedPlugins.some((p: KeepTrackPlugin) => p.id === plugin.id)) {
      throw new Error(`Plugin with id ${plugin.id} is already registered.`);
    }

    this.instance_.loadedPlugins.push(plugin);
  }

  /**
   * Checks if a plugin with the given name is loaded
   * We use the id instead of the class name to avoid issues with minification
   */
  /** Drops `plugin` from the registry without tearing it down. `KeepTrackPlugin.destroy()` calls this. */
  static removePlugin(plugin: KeepTrackPlugin): void {
    this.instance_.loadedPlugins = this.instance_.loadedPlugins.filter((p) => p !== plugin);
  }

  /**
   * Host path for unloading one plugin: runs its `destroy()` (teardown hook, disposal scope, listeners, UI,
   * shortcuts, feature providers) and removes it from the registry. Returns false when no plugin with `id` is
   * loaded. Destroying an already destroyed plugin does nothing.
   */
  static destroyPlugin(id: string): boolean {
    const plugin = this.instance_.loadedPlugins.find((p) => p.id === id);

    if (!plugin) {
      return false;
    }
    plugin.destroy();
    // destroy() removes it; this also covers a subclass that overrode destroy() without calling super.
    this.removePlugin(plugin);

    return true;
  }

  /** Destroys every loaded plugin, last loaded first (dependents before their dependencies). */
  static destroyAll(): void {
    for (const plugin of [...this.instance_.loadedPlugins].reverse()) {
      this.destroyPlugin(plugin.id);
    }
  }

  static checkIfLoaded(pluginName: string): boolean {
    return !!this.instance_.loadedPlugins.find((plugin) => plugin.id === pluginName);
  }

  /** Returns the loaded plugin with this id, or null. Plugins use `requirePlugin_` / `optionalPlugin_` instead. */
  static getPluginById<K extends PluginId>(id: K): PluginApiMap[K] | null;
  static getPluginById(id: string): KeepTrackPlugin | null;
  static getPluginById(id: string): KeepTrackPlugin | null {
    return this.instance_.loadedPlugins.find((plugin) => plugin.id === id) ?? null;
  }

  /**
   * Retrieves a plugin by its name.
   *
   * This is for debugging from the console and should not be used in production.
   *
   * @param pluginName - The name of the plugin to retrieve.
   * @returns The plugin with the specified name, or null if not found.
   */
  static getPluginByName<T extends KeepTrackPlugin>(pluginName: string): T | null {
    if (this.instance_.loadedPlugins.some((plugin: KeepTrackPlugin) => plugin.id === pluginName)) {
      return this.instance_.loadedPlugins.find((plugin: KeepTrackPlugin) => plugin.id === pluginName) as T;
    }

    return null;
  }
}
