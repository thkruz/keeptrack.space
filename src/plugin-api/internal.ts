/**
 * `@keeptrack/plugin-api/internal`: first-party only. NOT part of the plugin contract.
 *
 * Built-in and Pro plugins (src/plugins, src/plugins-pro) may import these; community plugins
 * (src/plugins-external) may not: biome-plugins/plugin-api-imports.grit and
 * scripts/plugin/lib/import-policy.ts reject this specifier there. Everything here can change in
 * any release without a `PLUGIN_API_VERSION` bump. See docs/plugin-api-compatibility.md.
 *
 * - `PluginRegistry`: the loaded-plugin list, registration and class/id lookups. Community code
 *   declares dependencies by id with `requirePlugin_` / `optionalPlugin_` instead.
 * - `ServiceLocator`: the engine's service container. Community code uses the helpers and the
 *   `keepTrackApi` getters from `@keeptrack/plugin-api`.
 * - `keepTrackApi` / `KeepTrackApi`: the full service entry point, including the administrative
 *   members (`getPluginByName`, `getPluginList`, `unregisterAllPlugins`) that the public facade omits.
 *
 * @packageDocumentation
 */

export { PluginRegistry } from '@app/engine/core/plugin-registry';
export { ServiceLocator } from '@app/engine/core/service-locator';
export { KeepTrackApi, keepTrackApi } from '@app/keepTrackApi';
export { setAccountApiKey, setDebugMobilePicking, setLoginGateBypass } from './internal-commands';
