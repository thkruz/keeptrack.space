# Migrating a plugin from KeepTrack v13 to v14

This guide is for authors of community plugins. KeepTrack v14 ships plugin API 2.0.0
(`PLUGIN_API_VERSION`). The reference for every export is [plugin-api.md](plugin-api.md); this page lists
what you have to change and in what order.

Some parts depend on the plugin API boundary PR, which is not merged yet. Each one is marked
"(arrives with the plugin API boundary PR)". Until that PR is merged, only the root
`@keeptrack/plugin-api` import and the `/testing` subpath exist on `develop`.

## Checklist

1. Move every import to `@keeptrack/plugin-api` or one of its subpaths (next section).
2. Replace the removed APIs (table below).
3. Replace imports of other plugins with `dependencies_` and `requirePlugin_`.
4. Set `"engine": ">=14.0.0 <15.0.0"` and `"pluginApi": "^2.0.0"` in `keeptrack-plugin.json`.
5. Run `npm run plugin -- doctor <name>`. It lists each import that is still outside the facade and
   suggests the replacement.
6. Run `npm run plugin -- test <name>`.

## Where to import from

A plugin may import only the specifiers below, `ootk`, `vitest`, and its own files.

| Specifier | Contents | Status |
| --- | --- | --- |
| `@keeptrack/plugin-api` | Plugin base classes, capability types, events, helpers, DOM and file helpers, `keepTrackApi`, `settingsManager`, `createPluginStorage`, locales | on `develop` |
| `@keeptrack/plugin-api/testing` | Test environment and standard suites | on `develop` |
| `@keeptrack/plugin-api/storage` | `PersistenceManager`, `StorageKey` | (arrives with the plugin API boundary PR) |
| `@keeptrack/plugin-api/catalog` | `CatalogManager`, sensor catalog, `GroupType`, `WatchlistStore`, `OemSatellite`, country and launch-site data | (arrives with the plugin API boundary PR) |
| `@keeptrack/plugin-api/analysis` | `SatMath`, `SunStatus`, `SensorMath`, DOP, magnitude and RCS estimates, pass edges, conjunction results | (arrives with the plugin API boundary PR) |
| `@keeptrack/plugin-api/rendering` | WebGL building blocks (`Scene`, `CustomMesh`, `Line`, GLSL snippets). Experimental: it follows the renderer and can change in a minor release | (arrives with the plugin API boundary PR) |

`@app/*`, `@engine/*`, `@ootk/*`, `@public/*` and `@test/*` are rejected. For `ootk` use the public
package name; it resolves to the copy inside KeepTrack, so `instanceof` works across the boundary.
Copy your icons and CSS into the plugin folder and import them with a relative path.

## Before and after

| v13 import | v14 import |
| --- | --- |
| `import { KeepTrackPlugin } from '@app/engine/plugins/base-plugin'` | `import { KeepTrackPlugin } from '@keeptrack/plugin-api'` |
| `import type { IBottomIconConfig, ISideMenuConfig } from '@app/engine/plugins/core/plugin-capabilities'` | `import type { IBottomIconConfig, ISideMenuConfig } from '@keeptrack/plugin-api'` |
| `import { MenuMode, ToastMsgType } from '@app/engine/core/interfaces'` | `import { MenuMode, ToastMsgType } from '@keeptrack/plugin-api'` |
| `import { EventBus } from '@app/engine/events/event-bus'` and `EventBusEvent` from `.../event-bus-events` | `import { EventBus, EventBusEvent } from '@keeptrack/plugin-api'` |
| `import { keepTrackApi } from '@app/keepTrackApi'` | `import { keepTrackApi } from '@keeptrack/plugin-api'` |
| `import { getEl } from '@app/engine/utils/get-el'` | `import { getEl } from '@keeptrack/plugin-api'` |
| `import { html } from '@app/engine/utils/development/formatter'` | `import { html } from '@keeptrack/plugin-api'` |
| `import { settingsManager } from '@app/settings/settings'` | `import { settingsManager } from '@keeptrack/plugin-api'` |
| `import { t7e } from '@app/locales/keys'` | `import { t7e, pluginT7e } from '@keeptrack/plugin-api'` |
| `ServiceLocator.getTimeManager().simulationTimeObj` | `getSimTime()` from `@keeptrack/plugin-api` |
| `ServiceLocator.getSensorManager().currentSensors[0]` | `getSensor()` from `@keeptrack/plugin-api` |
| `SelectSatManager` methods through `PluginRegistry.getPlugin(...)` | `getSelectedSat()`, `selectSat(id)`, `selectSatByNorad(norad)` from `@keeptrack/plugin-api` |
| `localStorage.getItem('my-key')` or `PersistenceManager` | `createPluginStorage(configKey)` from `@keeptrack/plugin-api` |
| `import { PersistenceManager } from '@app/engine/persistence/persistence-manager'` | `import { PersistenceManager } from '@keeptrack/plugin-api/storage'` (arrives with the plugin API boundary PR) |
| `import { CatalogManager } from '@app/app/data/catalog-manager'` | `import { CatalogManager } from '@keeptrack/plugin-api/catalog'` (arrives with the plugin API boundary PR) |
| `import { SatMath } from '@app/engine/math/sat-math'` | `import { SatMath } from '@keeptrack/plugin-api/analysis'` (arrives with the plugin API boundary PR) |
| `import { Scene } from '@app/engine/rendering/scene'` | `import { Scene } from '@keeptrack/plugin-api/rendering'` (arrives with the plugin API boundary PR) |
| `import { Satellite } from '@ootk/src/main'` | `import { Satellite } from 'ootk'` |
| `import { setupStandardEnvironment } from '@test/environment/standard-env'` | `import { setupStandardEnvironment } from '@keeptrack/plugin-api/testing'` |

Exact module paths in the "v13" column depend on what your plugin used; run `doctor` for the list that
applies to your code.

## Removed APIs

These were removed in v14 (the deprecated-API removal PR). Each was marked deprecated in v13.

| Removed | Use instead |
| --- | --- |
| `keepTrackApi.analytics.track(event, params)` | `trackEvent(event, params)` from `@keeptrack/plugin-api` |
| `KeepTrackPlugin.singletonValue` | Nothing. The field was never read; delete it |
| `settingsManager.touchCameraDecayFactor` | `settingsManager.momentumDamping` or `touchMomentumDamping` |
| `WebGLRenderer.resizePostProcessingTexture()` | Nothing. The renderer reallocates its own targets |
| `BufferGeometry.lookAt()` | `mat4.lookAt` from `gl-matrix` on `geometry.localMvMatrix` |
| `SatMath.pow2db(power)` | `pow2db(power)` from `ootk`. It throws for `power <= 0`; the old version returned `NaN` |
| `SatMath.distance(a, b)` | `linearDistance(a, b)` from `ootk` |
| `SatMath.findClosestApproachTime(...)` | `sat1.findClosestApproach(sat2, startDate, duration, stepSize)` |
| `SatMath.getAngleBetweenTwoSatellites(sat1, sat2)` | `sat1.angleTo(sat2, date)`. It propagates to `date`; the old version used stored positions |
| `SatMath.getDirection(sat, date)` | `sat.getDirection(date)` |
| `SatMath.getSunDirection(jd)` | `Sun.position(epoch)` from `ootk` (returns a `Vector3D`) |
| `SatMath.getNodalPrecessionRate(sat)` | `sat.getNodalPrecessionRate()` |
| `StringPad.pad`, `padEmpty`, `trail0` | `String.prototype.padStart` and `padEnd` |

### Still present in v14, planned for removal in v15

Twelve deprecated APIs stay in v14 because code still calls them and the replacement does not behave
identically. They are tracked as four v15 issues (numbers 693 to 696):

- Issue 693: `ReportsCore` fields `body`, `columns`, `isHeaders`. Move to the report definition API in the
  reports README.
- Issue 694: `settingsManager.isSatLabelModeOn` (use `satLabelMode`) and `earthPoliticalTextureQuality`.
- Issue 695: `SensorMath.getTearData`, `SensorMath.getTearr`, `SatMath.getAngleBetweenSatellitesAndSun`,
  and the legacy FOV check on `DetailedSensor` (use `isRaeInFov`).
- Issue 696: `CatalogManager.starName2Id`, the `sensorGroups` constant (use `fetchSensorGroups`), and the
  legacy breakup element-variation fields.

You can keep using them in v14. Plan to move off them before v15.

## keepTrackApi getters

`keepTrackApi` itself is unchanged and stays in the facade. Its manager getters are the way to reach a
service when no helper exists:

```ts
import { keepTrackApi } from '@keeptrack/plugin-api';

const catalog = keepTrackApi.getCatalogManager();
const sensors = keepTrackApi.getSensorManager();
const time = keepTrackApi.getTimeManager();
```

Other getters include `getGroupsManager`, `getOrbitManager`, `getColorSchemeManager`, `getDotsManager`,
`getLineManager`, `getMainCamera`, `getUiManager`, `getInputManager`, `getSoundManager` and `getScene`.
Prefer a helper (`getSimTime`, `getSensor`, `selectSat`, `toast`) when one exists, because helpers keep
working when the manager behind them is refactored. Do not import `ServiceLocator` in a plugin; built-in
code uses it, but it is not part of the plugin contract.

## Using another plugin

Do not import another plugin's class to pass to `PluginRegistry.getPlugin`. Declare the dependency by id
and ask for it through the base class:

```ts
import { KeepTrackPlugin } from '@keeptrack/plugin-api';

export class MyPlugin extends KeepTrackPlugin {
  readonly id = 'MyPlugin';
  dependencies_ = ['SelectSatManager'] as const;           // must be loaded
  optionalDependencies_ = ['Watchlist'] as const;          // used when present

  private doWork_(): void {
    const ssm = this.requirePlugin_('SelectSatManager');   // throws if undeclared or missing
    const wl = this.optionalPlugin_('Watchlist');          // null when not loaded

    if (wl) {
      // use the watchlist
    }
    ssm.selectSat(0);
  }
}
```

- Ids are typed through `PluginApiMap`. A plugin that others use declares itself next to its class:

  ```ts
  declare module '@app/engine/plugins/plugin-api-map' {
    interface PluginApiMap {
      MyPlugin: MyPlugin;
    }
  }
  ```

- Import another plugin's types with `import type` only. A value import bundles that plugin into yours.
- Look up optional plugins when you use them. Do not cache the result in `init()`.
- Test your plugin with each optional dependency absent.
- Required dependencies load first. An optional dependency loads before yours when it is present.

The set of ids you can ask for grows as built-in plugins move to this pattern. Check `src/engine/plugins/plugin-api-map.ts` and the plugins' `declare module` blocks on your target version. (arrives with the plugin API boundary PR)

## Example plugin

[`examples/brightest-satellites`](examples/brightest-satellites/README.md) is a complete small plugin
written against this API. It uses `@keeptrack/plugin-api` and `@keeptrack/plugin-api/analysis`, so it
builds once the plugin API boundary PR is merged.
