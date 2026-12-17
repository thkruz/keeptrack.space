import { markFirstPartyPluginClass, setPluginLoginRequired, setUnregisteredPluginsFirstPartyForTests } from '@app/engine/plugins/plugin-access';
/**
 * `@keeptrack/plugin-api/testing`: the unit-test kit for KeepTrack plugins.
 *
 * Import it only from test files (`__tests__/*.test.ts`). It re-exports the
 * host's jsdom test environment and the standard plugin test suites, so a
 * plugin's tests never import `@test/*` or other internal paths. Run them with
 * `npm run plugin -- test <name>` (vitest, jsdom, the host's aliases).
 *
 * Versioned together with `@keeptrack/plugin-api` (`PLUGIN_API_VERSION`).
 *
 * Excluded from the production typecheck/build (tsconfig.build.json): it pulls
 * in the vitest-global test helpers under test/.
 *
 * @packageDocumentation
 */

import type { EngineEventMap } from '@app/engine/events/event-bus';
import { EventBus as HostEventBus } from '@app/engine/events/event-bus';
import type { EventBusEvent } from '@app/engine/events/event-bus-events';
import type { KeepTrackPlugin } from '@app/engine/plugins/base-plugin';
import type { PluginId, PluginOf } from '@app/engine/plugins/plugin-api-map';
import { builtInTestPluginIds, findBuiltInTestPluginClass } from '@test/environment/built-in-test-plugins';
import { getFirstPartyPlugin } from './plugins';
import type { SettingsKey, SettingsView } from './settings';

/** Test-environment setup. */
export {
  /**
   * Clear the plugin registry and rebuild the app's default DOM skeleton (body,
   * drawer/bottom menu, search, info box) without rebuilding the rest of the environment.
   */
  setupDefaultHtml,
} from '@test/environment/standard-env';

import { setupStandardEnvironment as setupHostStandardEnvironment } from '@test/environment/standard-env';

/**
 * Build a fresh jsdom app environment: settings, event bus, plugin registry, mocked managers (catalog with sample
 * satellites, sensor, renderer, UI). Call in `beforeEach`. Pass plugin classes your plugin depends on to register them too.
 * A plugin class you write is a community plugin here, as it is in the app: it cannot register a host capability key.
 */
export const setupStandardEnvironment: typeof setupHostStandardEnvironment = (...args) => {
  setUnregisteredPluginsFirstPartyForTests(false);

  return setupHostStandardEnvironment(...args);
};

/** Standard plugin test suites. */
export {
  /** Registers the drawer-icon open/close tests for a plugin with a bottom icon + side menu. */
  standardPluginMenuButtonTests,
  /** Registers the lightweight smoke tests (construct + init) for any plugin. */
  standardPluginSmokeSuite,
  /** Registers the standard init/addHtml/addJs lifecycle tests for any plugin. */
  standardPluginSuite,
  /** Boot a minimal engine (renderer, scene, camera, time), init `plugin`, and emit the UI lifecycle events (uiManagerInit, uiManagerFinal, uiManagerOnReady). */
  websiteInit,
} from '@test/generic-tests';

/**
 * Ids of the built-in plugins a plugin's tests can register with {@link builtInPlugin}. The set grows on request.
 */
export type TestableBuiltInPluginId = 'SelectSatManager' | 'WatchlistPlugin';

/**
 * The class {@link builtInPlugin} returns for `K`. Instances are typed through `PluginApiMap`, which each built-in
 * plugin augments with its own id, so this entry never names a plugin class. Falls back to `KeepTrackPlugin` when the
 * plugin's `PluginApiMap` entry is not part of the program.
 */
export type BuiltInPluginClass<K extends TestableBuiltInPluginId> = new () => PluginOf<K> extends KeepTrackPlugin ? PluginOf<K> : KeepTrackPlugin;

/**
 * The class of a built-in plugin, looked up by plugin id, for registering a dependency in a test without importing
 * the host's internals: `setupStandardEnvironment([builtInPlugin('SelectSatManager')])`. Reach the registered instance
 * by id with `isPluginLoaded('WatchlistPlugin')` from `@keeptrack/plugin-api`, which is false when the plugin
 * was left out of the list. Throws a `RangeError` for an id outside {@link TestableBuiltInPluginId}.
 */
export const builtInPlugin = <K extends TestableBuiltInPluginId>(id: K): BuiltInPluginClass<K> => {
  const pluginClass = findBuiltInTestPluginClass(id);

  if (!pluginClass) {
    throw new RangeError(`builtInPlugin: no built-in test plugin '${String(id)}' (available: ${builtInTestPluginIds().join(', ')})`);
  }

  markFirstPartyPluginClass(pluginClass);

  return pluginClass as unknown as BuiltInPluginClass<K>;
};

/**
 * Test-only: set app boot settings (for example `isEmbedMode`, `offlineMode`, `offlineIconBehavior`) on the test
 * environment's settings, for keys a plugin cannot change at runtime. Call it after `setupStandardEnvironment()`, which
 * resets settings. Not exported from any non-testing subpath.
 */
export const setTestSettings = (initial: { [K in SettingsKey]?: SettingsView[K] }): void => {
  Object.assign((globalThis as unknown as { settingsManager: object }).settingsManager, initial);
};

/**
 * Test-only: make `id` the current selection in the test environment, where `selectSat()` has no selection handler
 * installed. Needs `builtInPlugin('SelectSatManager')` to have been set up; does nothing otherwise.
 */
export const setSelectedSatForTest = (id: number): void => {
  const manager = getFirstPartyPlugin('SelectSatManager');

  if (manager) {
    manager.selectedSat = id;
  }
};

/**
 * Test-only: raise a host event (for example `uiManagerInit`, `uiManagerFinal` or `selectSatData`) the way the app
 * does, so a plugin's handlers run. The public `EventBus.emit` refuses these events.
 */
export const emitHostEventForTest = <T extends EventBusEvent>(event: T, ...args: EngineEventMap[T]): void => {
  HostEventBus.getInstance().emit(event, ...args);
};

/** Test-only: put a real plugin instance behind (or release it from) the login gate, as the host does for a gated manifest entry. */
/** Test only: put a first-party plugin instance behind (or release it from) the login gate. Plugin code cannot write the flag. */
export const setLoginRequiredForTest = (plugin: object, isRequired: boolean): void => {
  setPluginLoginRequired(plugin, isRequired);
};
/**
 * Test-only: register a capability provider for a stand-in owner, without the key table and the owner-from-scope rule that
 * real registration (`this.scope_.provideCapability`) enforces. Returns a function that removes it.
 */
export { provideCapabilityForTest } from './capabilities';
