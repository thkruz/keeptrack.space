/**
 * Maps a plugin id to the type other plugins get back from `requirePlugin_` / `optionalPlugin_`.
 *
 * A plugin that others use adds itself with a type-only module augmentation next to its class:
 *
 * ```ts
 * declare module '@app/engine/plugins/plugin-api-map' {
 *   interface PluginApiMap {
 *     SelectSatManager: SelectSatManager;
 *   }
 * }
 * ```
 *
 * Community plugins (src/plugins-external) may not import this path; they augment the same interface through the
 * public facade, which re-exports it:
 *
 * ```ts
 * declare module '@keeptrack/plugin-api' {
 *   interface PluginApiMap {
 *     MyPlugin: MyPlugin;
 *   }
 * }
 * ```
 *
 * Callers then import nothing from that plugin: `this.requirePlugin_('SelectSatManager')` is typed
 * through this map, and the other plugin's code is not bundled into theirs.
 */
// biome-ignore lint/suspicious/noEmptyInterface: filled by module augmentation in each plugin
export interface PluginApiMap {}

/** Id of a plugin registered in {@link PluginApiMap}. */
export type PluginId = keyof PluginApiMap & string;
