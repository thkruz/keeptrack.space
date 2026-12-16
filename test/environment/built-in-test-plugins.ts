import type { Constructor } from '@app/engine/core/interfaces';
import type { KeepTrackPlugin } from '@app/engine/plugins/base-plugin';
import { SelectSatManager } from '@app/plugins/select-sat-manager/select-sat-manager';
import { WatchlistPlugin } from '@app/plugins/watchlist/watchlist';

/**
 * The test environment's composition root for `builtInPlugin(id)` in `@keeptrack/plugin-api/testing`: the built-in
 * plugin classes a community plugin's tests may register, keyed by plugin id. The testing entry looks classes up here
 * by id and never imports a plugin itself. Add a plugin here and to `TestableBuiltInPluginId` together.
 */
const BUILT_IN_TEST_PLUGINS: Readonly<Record<string, Constructor<KeepTrackPlugin>>> = Object.freeze({
  SelectSatManager,
  WatchlistPlugin,
});

/** The class registered under `id`, or `undefined` when no built-in test plugin has that id. */
export const findBuiltInTestPluginClass = (id: string): Constructor<KeepTrackPlugin> | undefined =>
  Object.prototype.hasOwnProperty.call(BUILT_IN_TEST_PLUGINS, id) ? BUILT_IN_TEST_PLUGINS[id] : undefined;

/** Ids registered here, for the testing entry's error message. */
export const builtInTestPluginIds = (): string[] => Object.keys(BUILT_IN_TEST_PLUGINS);
