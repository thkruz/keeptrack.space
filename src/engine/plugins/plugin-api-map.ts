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
export type PluginId = [keyof PluginApiMap] extends [never] ? string : keyof PluginApiMap & string;

/**
 * The type behind a plugin id: the mapped class for a first-party id, `unknown` for any other string. Against the public
 * declarations, where no first-party plugin is mapped, every id is a plain string and the result is `unknown`.
 */
export type PluginOf<K extends string> = K extends keyof PluginApiMap ? PluginApiMap[K] : unknown;
