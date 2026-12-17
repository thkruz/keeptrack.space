/**
 * Maps a first-party plugin id to the type other first-party plugins get back from `requirePlugin_` / `optionalPlugin_`.
 *
 * Not public: `@keeptrack/plugin-api` does not export it and a community plugin cannot call those methods (it reaches other
 * plugins through capabilities). A first-party plugin that others use adds itself with a type-only augmentation next to its
 * class, through the first-party entry that re-exports this interface:
 *
 * ```ts
 * declare module '@keeptrack/plugin-api/internal' {
 *   interface PluginApiMap {
 *     SelectSatManager: SelectSatManager;
 *   }
 * }
 * ```
 *
 * Use only that specifier: TypeScript merges augmentations of a re-export and of this file into two separate interfaces
 * once both forms appear in one program.
 */
// biome-ignore lint/suspicious/noEmptyInterface: filled by module augmentation in each plugin
export interface PluginApiMap {}

/** Id of a plugin registered in {@link PluginApiMap}. */
export type PluginId = keyof PluginApiMap & string;
