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
 * - Host slots (`attach...Host`): the built-in plugin that provides a piece of app UI registers itself here, so
 *   app and facade code call it without importing the plugin class. Each returns a `Disposable`.
 *
 * @packageDocumentation
 */

/** Host slot the selected-object info box plugin fills; facade helpers and search call it when present. */
export { attachSatInfoBoxHost, type SatInfoBoxHost } from '@app/app/ui/sat-info-box-host';
/** Host slot the top menu plugin fills; app features add nav buttons and the plugin drawer lists them. */
export { attachTopMenuNavHost, getTopMenuNavItems, type TopMenuNavItem } from '@app/app/ui/top-menu-nav';
export { PluginRegistry } from '@app/engine/core/plugin-registry';
export { ServiceLocator } from '@app/engine/core/service-locator';
export { KeepTrackApi, keepTrackApi } from '@app/keepTrackApi';
export { setAccountApiKey, setDebugMobilePicking, setLoginGateBypass } from './internal-commands';
