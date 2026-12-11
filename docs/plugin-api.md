# KeepTrack Plugin API (`@keeptrack/plugin-api`)

External plugins (installed with `npm run plugin -- add` into `src/plugins-external/<name>`) build against one
versioned module, `@keeptrack/plugin-api`, instead of KeepTrack's internal paths. Internal code can then be
refactored without breaking your plugin, and `plugin add` can tell a user up front whether your plugin fits
their KeepTrack.

Writing a plugin? Read the [plugin style guide](plugin-style-guide.md). The reference community plugin is
**Most Tracked** ([`src/plugins/most-tracked/`](../src/plugins/most-tracked/)): all of its code and tests import only from
`@keeptrack/plugin-api`. Moving from API 1.x? See the [migration guide](plugin-api-migration.md).

Source: [`src/plugin-api/index.ts`](../src/plugin-api/index.ts) (every export carries a doc comment).

## Import rule

A plugin's files may import only:

| Specifier | Use |
| --- | --- |
| `@keeptrack/plugin-api` | everything app-related (below) |
| `@keeptrack/plugin-api/catalog` | the object catalog: `CatalogManager`, the sensor catalog, `GroupType`, `WatchlistStore`, `OemSatellite`, `MissileObject`, country, launch-site and time-zone data |
| `@keeptrack/plugin-api/analysis` | orbital maths and analysis: `SatMath`, `SunStatus`, `SensorMath`, DOP, magnitude and RCS estimates, pass edges, conjunction results |
| `@keeptrack/plugin-api/rendering` | EXPERIMENTAL WebGL building blocks: `Scene`, `DepthManager`, `BufferAttribute`, `WebGlProgramHelper`, `CustomMesh`, `Line`/`LineColors`, celestial bodies, GLSL snippets, `WebWorkerThreadManager`. Tracks the renderer and may change in a minor release |
| `@keeptrack/plugin-api/storage` | `PersistenceManager` and `StorageKey` (the app's persisted settings; key values are saved user data) |
| `@keeptrack/plugin-api/testing` | unit tests only |
| `ootk` | astrodynamics classes and math (`Satellite`, `CatalogSource`, `Degrees`, ...) |
| `vitest` | tests |
| `./...`, `../...` | your own files and assets (icons, CSS), inside the plugin folder |

Anything else (`@app/*`, `@engine/*`, `@ootk/*`, `@public/*`, `@test/*`, a relative path that climbs out of
the plugin folder, a non-literal `import()`) is rejected. The rule is the Biome grit plugin
`biome-plugins/plugin-api-imports.grit`, run by:

- `npm run plugin -- doctor <name>`: reports each offending import with the facade replacement.
- `npm run plugin -- add` / `update`: refuses the install (override with `--force`).

`ootk` resolves to the copy inside KeepTrack, so your plugin and the app share one instance (`instanceof`
works across the boundary). Ship your own icon: copy the PNG into your plugin and import it relatively.

## First-party boundary (enforced)

Built-in plugins (`src/plugins`, and Pro `src/plugins-pro`) follow the same import rule as external ones: only
`@keeptrack/plugin-api` (and its subpaths), `ootk`, `vitest` in tests, and the plugin's own folder. It is a
release gate, not a guideline:

- Biome grit rule `biome-plugins/first-party-plugin-api-imports.grit` (severity `error`, runs in `npm run lint` and `npm run lint:pro`).
- `node scripts/check-plugin-api-boundary.mjs` also resolves relative escapes (`../other-plugin/x`) and `@app/*` aliases. It exits 1 on any
  violation and is part of `npm run lint` and `release:check` (`gate.pluginApiBoundary`, next to `gate.engineBoundary`).

### Add a facade export

If a plugin needs something the facade lacks, do not import the internal path. Export it from `src/plugin-api/index.ts`
(or the matching subpath file: `catalog`, `analysis`, `rendering`, `storage`) with a doc comment, then import it from
`@keeptrack/plugin-api`. Add it to the table under "What is exported" and note it in the versioning section (new export = minor bump).

### Request an exception

Only for code that cannot use the facade (npm packages the host already bundles, static assets, host registries).
Add an entry to `biome-plugins/first-party-plugin-api-exceptions.json` under `exemptPaths`, `exemptSpecifiers` or
`exemptImports` (narrowest wins: prefer a file plus pattern over a whole path). Every entry needs a non-empty `reason`; the
script refuses the file otherwise. Mirror a new npm specifier in the grit rule's exclusion list so lint stays quiet.
Exceptions are reviewed in the PR; "needed it quickly" is not a reason.

### Migrating an existing plugin

See [plugin-api-migration.md](plugin-api-migration.md) for the import-by-import mapping from internal paths to facade exports
and the codemod. Short version: run `node scripts/check-plugin-api-boundary.mjs --summary`, replace each reported import with
its facade export, and add missing exports as above.

## What is exported

**Plugin base:** `KeepTrackPlugin`, `TopMenuPlugin`, `MenuMode`, `IconPlacement`, `UtilityGroup`, and the
capability config types `IBottomIconConfig`, `ISideMenuConfig`, `ISecondaryMenuConfig`, `IDragOptions`,
`ClickDragOptions`, `IContextMenuConfig`, `RmbMenuContext`, `IHelpConfig`, `IHelpSection`, `IHelpImage`,
`IHelpShortcut`, `IKeyboardShortcut`, `ICommandPaletteCommand`, `ISettingsContribution`, `ISettingControl`
(+ `ISettingToggleControl`, `ISettingNumberControl`, `ISettingSelectControl`, `ISettingButtonControl`).

**Events:** `EventBus`, `EventBusEvent`, `EngineEventMap` (payload types).

**Services and settings:** `trackEvent` (product analytics), `keepTrackApi` (toast, event shortcuts, `getPlugin`, manager getters), its type
`KeepTrackApi`, and `settingsManager`.

**Helpers** (thin wrappers over the managers; same behaviour as the built-in plugins get):

| Area | Exports |
| --- | --- |
| Selection | `getSelectedSat()`, `selectSat(id)`, `selectSatByNorad(norad)`, `findObjectIdByNorad(norad)`, `getSatByNorad(norad)`, `isCurrentSelection(obj)` |
| Time | `getSimTime()` (a copy of the sim clock), `jumpToTime(dateOrMs)` (keeps play/pause) |
| Sensor | `getSensor()` |
| Toast | `toast(message, type?, isLong?, action?)`, `ToastMsgType`, `ToastAction` |
| Info box | `addSatInfoBoxSection({ html, order, collapsibleSectionId?, onReady? })` |
| Tooltips | `createTooltip(el)` for DOM you add after the menu is built |

**DOM/UI:** `getEl`, `html`, `showLoading`, `hideLoading`, `initMaterialSelects`, `buildSideMenuTabsHtml`,
`initSideMenuTabs`, `SideMenuTabDef`, `openColorbox`, `closeColorbox`.

**Files:** `saveCsv`, `saveXlsx`, `saveVariable`, `copyTsvToClipboard`, `createBrandedCsvBlob`.

**Also exported (leaf helpers and enums):** `SatSelection`, `FocusTarget`, `SoundNames`, `CameraType`, `GetSatType`,
`SolarBody`, `lookanglesRow`, `PluginRegistry`, `KeyboardShortcutRegistry`, `ModalConfirm`,
`ICommandPaletteCapable`, `ISettingsContributor`, `fileExcelPng`, `escapeHtml`, `dateFormat`, `glsl`, `showEl`,
`hideEl`, `setInnerHtml`, `refreshMaterialSelect`, `setMaterialSelectItems`, `updateSideMenuTabIndicator`, the
export-branding helpers (`withBrandComment`, `brandJsonMeta`, `brandHtmlDocument`, `brandedCanvasDataUrl`,
`brandImageDataUrl`, `drawBrandUrl`), and `DetailedSensor` as a value (use it with `instanceof`).

**Errors/logging:** `errorManagerInstance`, `LogLevel`.

**Persistence:** `createPluginStorage(configKey)` returns `getItem`/`setItem`/`removeItem`/`getJson`/`setJson`/
`keys`/`clear`, namespaced to your plugin. It is device-local, honours `isBlockPersistence`, and is cleared
along with the rest of the app's saved state when a new KeepTrack version wipes storage.

**Locales:** `t7e(key)` for host keys (e.g. `help.overview`), `pluginT7e(configKey)` for your own
`plugins.<configKey>.*` keys (plain strings, no casts), `TranslationKey`.

**Types:** `BaseObject`, `Satellite` (types only; import the classes from `ootk`), `DetailedSensor`,
`FilterPluginSettings` (1.2.0, the `settingsManager.filter` shape).

**Version:** `PLUGIN_API_VERSION`.

**Other plugins (1.1.0):** declare ids in `dependencies_` (must be loaded) or `optionalDependencies_`, then call
`this.requirePlugin_('Id')` (throws if undeclared or missing) or `this.optionalPlugin_('Id')` (`null` when absent;
look it up at use time, do not cache it). Lookups are typed through `PluginApiMap`; a plugin that others use adds
`declare module '@app/engine/plugins/plugin-api-map' { interface PluginApiMap { Id: MyPlugin } }` next to its class.
Import other plugins' types only, never their values.

Missing something? Open an issue naming the plugin that needs it. The facade grows by demand, one deliberate
export at a time; it never re-exports internals in bulk.

## Versioning

`PLUGIN_API_VERSION` is semver (currently `2.1.0`), separate from the app version. 2.1.0 added `ModelResolver.setObjectModelOverride` and `getObjectModelOverride` (rendering subpath) for drawing one catalog object with another mesh.

- **Major:** an export is removed or renamed, or its signature or behaviour changes incompatibly.
- **Minor:** an export (or an optional parameter or field) is added.
- **Patch:** docs or a fix with no contract change.

Declare the range you build against in `keeptrack-plugin.json` (the scaffold writes it for you):

```json
{
  "engine": ">=13.0.0 <14.0.0",
  "pluginApi": "^1.0.0"
}
```

`plugin add` and `update` refuse a host whose `PLUGIN_API_VERSION` is outside `pluginApi` (unless `--force`),
and `doctor` reports it. There is no "same major, warn" tier as there is for `engine`: needing `^1.3.0` on a
`1.2.0` host means you use an export that host lacks. `pluginApi` is optional (older plugins omit it; `doctor`
warns). The build itself never blocks on it. `engine` stays as the coarse app-version gate.

## Testing kit

`@keeptrack/plugin-api/testing` re-exports the host's jsdom environment and the standard suites, so tests
never import `@test/*`:

- `setupStandardEnvironment(deps?)`: fresh app environment (settings, event bus, mocked managers with a
  sample catalog). Call in `beforeEach`.
- `setupDefaultHtml()`: rebuild just the default DOM skeleton.
- `standardPluginSuite(Plugin, configKey)`, `standardPluginSmokeSuite(...)`,
  `standardPluginMenuButtonTests(...)`: the lifecycle and drawer-icon tests every built-in plugin runs.
- `websiteInit(plugin)`: boot a minimal engine, init the plugin, and emit the UI lifecycle events.

```ts
import { EventBus, EventBusEvent } from '@keeptrack/plugin-api';
import { setupStandardEnvironment, standardPluginSuite } from '@keeptrack/plugin-api/testing';
import { MyPlugin } from '../src/plugin';

describe('MyPlugin', () => {
  beforeEach(() => setupStandardEnvironment());
  standardPluginSuite(MyPlugin, 'MyPlugin');
});
```

Run them with `npm run plugin -- test <name>`.

## v14 removals (migration table)

These deprecated symbols are gone in v14. They were never part of the `@keeptrack/plugin-api` facade, but
plugins reached them through `window.keepTrack`, `window.satellite` (`SatMath`) or deep `@app/*` imports.

| Removed | Use instead |
| --- | --- |
| `SatMath.pow2db(power)` | `pow2db(power)` from `ootk` (throws for `power <= 0`; the old shim returned `NaN`) |
| `SatMath.distance(a, b)` | `linearDistance(a, b)` from `ootk` |
| `SatMath.findClosestApproachTime(sat1, sat2, propLength)` | `sat1.findClosestApproach(sat2, startDate, duration, stepSize)` |
| `SatMath.getAngleBetweenTwoSatellites(sat1, sat2)` | `sat1.angleTo(sat2, date)` (propagates to `date`; the shim used stored positions) |
| `SatMath.getDirection(sat, date)` | `sat.getDirection(date)` |
| `SatMath.getSunDirection(jd)` | `Sun.position(epoch)` from `ootk` (returns a `Vector3D`) |
| `SatMath.getNodalPrecessionRate(sat)` | `sat.getNodalPrecessionRate()` |
| `StringPad.pad`, `padEmpty`, `trail0` | `String.prototype.padStart` / `padEnd` |
| `keepTrackApi.getUiManager()`, `getMainCamera()`, `getLineManager()` call sites inside built-in plugins | `ServiceLocator.getUiManager()` etc.; `keepTrackApi` itself is unchanged |

## Removed in v14 (plugin API 2.0.0)

`PLUGIN_API_VERSION` is `2.0.0`. Plugins built against `^1.x` must update `pluginApi` in `keeptrack-plugin.json`.

| Removed | Use instead |
| --- | --- |
| `keepTrackApi.analytics` (and `keepTrackApi.analytics.track(event, params)`) | `trackEvent(event, params)` from `@keeptrack/plugin-api` (no-op until telemetry is initialized) |
| `KeepTrackPlugin.singletonValue` | Nothing; the field was never read. Delete it from your plugin |
| `settingsManager.touchCameraDecayFactor` | `settingsManager.momentumDamping` / `touchMomentumDamping` (the old value was already ignored) |
| `WebGLRenderer.resizePostProcessingTexture()` | Nothing; the renderer reallocates post-processing targets itself |
| `BufferGeometry.lookAt()` | `mat4.lookAt` from `gl-matrix` on `geometry.localMvMatrix` |
| `UserProfile` (Pro `user-account/auth`) | `LegacyUserProfile` from `user-account/types` (same fields) |

Still present, no longer tagged as deprecated because they are not API deprecations: `settingsManager.fieldOfViewMax` / `fieldOfViewMin` (in use by the camera), `CatalogEntry.JCAT` (internal marker), `PluginRegistry.getPluginByName` (console debug helper, also on `keepTrackApi`).

Still deprecated and kept (v15 issues 693 to 696, linked from each `@deprecated` tag in source), with the reason: `ReportData.body` / `columns` / `isHeaders` (externally registered reports build on them), `settingsManager.isSatLabelModeOn` and `earthPoliticalTextureQuality` (saved settings and URLs reference them), `SensorMath.getTearData` / `getTearr`, `SatMath.getAngleBetweenSatellitesAndSun`, `DetailedSensor` legacy FOV bounds, `CatalogManager.starName2Id`, `sensorGroups`, breakup legacy element-variation fields (each has live callers and no behaviour-identical replacement).
