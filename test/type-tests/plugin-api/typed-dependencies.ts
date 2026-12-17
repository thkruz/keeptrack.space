/**
 * Compile-time contract of plugin dependencies (docs/plugin-api.md, "Plugin dependencies"). Checked by
 * `npm run typecheck:plugin-api`; never executed. A `// @ts-expect-error` line fails the check when the error it
 * guards disappears.
 *
 * The id map behind `requirePlugin_` / `optionalPlugin_` is not public: `@keeptrack/plugin-api` exports neither
 * `PluginApiMap` nor `PluginId`, and at run time a community plugin cannot call them at all (plugin-reach test).
 * Community plugins reach other plugins through capabilities (`getCapability`).
 */
import { KeepTrackPlugin, getCapability } from '@keeptrack/plugin-api';
// @ts-expect-error the id map is not part of the public API
import type { PluginApiMap } from '@keeptrack/plugin-api';
// @ts-expect-error the id union is not part of the public API
import type { PluginId } from '@keeptrack/plugin-api';

class TypeTestConsumer extends KeepTrackPlugin {
  readonly id = 'TypeTestConsumer';

  check(): void {
    // The supported route: a read-only capability, undefined when the provider is absent.
    const selection = getCapability('selection');

    selection?.selectedSat.toFixed();
  }
}

export type { PluginApiMap, PluginId };
export { TypeTestConsumer };
