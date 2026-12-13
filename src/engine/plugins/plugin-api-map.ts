/**
 * Maps a plugin id to the type other plugins get back from `requirePlugin_` / `optionalPlugin_`.
 *
 * A plugin that others use adds itself with a type-only module augmentation next to its class, through the public
 * facade that re-exports this interface. Built-in, Pro and community plugins all use the same specifier:
 *
 * ```ts
 * declare module '@keeptrack/plugin-api' {
 *   interface PluginApiMap {
 *     SelectSatManager: SelectSatManager;
 *   }
 * }
 * ```
 *
 * Do not augment this module's own path (`@app/engine/plugins/plugin-api-map`). TypeScript merges augmentations of
 * the facade re-export and of this file into two separate interfaces once both forms appear in one program, so the
 * ids added one way disappear for code that reads the other.
 *
 * Callers then import nothing from that plugin: `this.requirePlugin_('SelectSatManager')` is typed
 * through this map, and the other plugin's code is not bundled into theirs.
 */
// biome-ignore lint/suspicious/noEmptyInterface: filled by module augmentation in each plugin
export interface PluginApiMap {}

/** Id of a plugin registered in {@link PluginApiMap}. */
export type PluginId = keyof PluginApiMap & string;
