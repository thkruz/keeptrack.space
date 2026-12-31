# KeepTrack Plugin API (`@keeptrack/plugin-api`)

External plugins (installed with `npm run plugin -- add` into `src/plugins-external/<name>`) build against one
versioned module, `@keeptrack/plugin-api`, instead of KeepTrack's internal paths. Internal code can then be
refactored without breaking your plugin, and `plugin add` can tell a user up front whether your plugin fits
their KeepTrack.

Writing a plugin? Read the [plugin style guide](plugin-style-guide.md). The reference community plugin is
**Most Tracked** ([`src/plugins/most-tracked/`](../src/plugins/most-tracked/)): its source and unit tests import only from
`@keeptrack/plugin-api` (and its `catalog` and `testing` subpaths) and its own files. Its Playwright spec
(`__tests__/most-tracked.spec.ts`) imports the host's `@test/e2e/*` fixtures, which community plugins do not have. Moving from API 1.x? See the [migration guide](plugin-api-migration.md).

Source: [`src/plugin-api/index.ts`](../src/plugin-api/index.ts) (every export carries a doc comment).

## Import rule

A plugin's files may import only:

| Specifier | Use |
| --- | --- |
| `@keeptrack/plugin-api` | everything app-related (below) |
| `@keeptrack/plugin-api/catalog` | the object catalog types, orbit confidence helpers (`getConfidence`, `confidenceBand`, `CONFIDENCE_THRESHOLDS`, `CONFIDENCE_BAND_CSS_COLOR` since 2.1.0), the sensor catalog, `GroupType`, `WatchlistStore`, `SensorNetworks` (the user's own sensor networks, since 3.1.0), `OemSatellite`, `MissileObject`, country, launch-site and time-zone data |
| `@keeptrack/plugin-api/analysis` | orbital maths and analysis: `SatMath`, `SunStatus`, `SensorMath`, DOP, magnitude and RCS estimates, the position of the Sun in TEME (`sunTeme`), pass edges, conjunction results |
| `@keeptrack/plugin-api/rendering` | EXPERIMENTAL drawing handles and constants: the line classes (`SurfaceLine`, `SatToRefLine`, `RefToRefLine`, `LineColors`), celestial-body registration. No WebGL context, mesh, buffer or program types: those are first-party only. Tracks the renderer and may change in a minor release |
| `@keeptrack/plugin-api/three` | EXPERIMENTAL, since 2.9.0. Connects three.js graphics: `registerThreeEffect`, `registerSceneryLook`, `registerWorldLook` (since 3.0.0, changes how a planet, moon or asteroid is drawn), `registerDotExtension`, the layers that draw them, and their types |
| `@keeptrack/plugin-api/three-fx` | EXPERIMENTAL, since 2.9.0. The shared base of three.js effects (`ThreeEffect`, `Picture`, `FullPass`, `SceneDepth`, `pickByQuality`) and the effects of the app (`Bloom`, `DepthOfField`, ...). It has no app code, so an effect that uses only this and three.js works in other projects. Rules: `src/engine/rendering/three/fx/README.md` |
| `three/webgpu`, `three/tsl` | since 2.9.0. The app's copy of three.js. Import them only in the file that your register function loads, never in the main file of the plugin |
| `@keeptrack/plugin-api/storage` | `PersistenceManager` and `StorageKey` (the app's persisted settings; key values are saved user data) |
| `@keeptrack/plugin-api/worker` | code that runs inside a Web Worker: `jday`, `DetailedSensor`, `findPassesForSat` and its option and result types, `workerGetRae`, `workerCheckIsInViewMasked`, `findTca`, `findApproachMinima`, `sunTeme`. Stable, additive only. Pure functions, classes and types: it loads no DOM, `window`, ServiceLocator or plugin class, so a worker bundle stays small. Never import the other entries from worker code |
| `@keeptrack/plugin-api/testing` | unit tests only |
| `ootk` | astrodynamics classes and math (`Satellite`, `CatalogSource`, `Degrees`, ...) |
| `vitest` | tests |
| `./...`, `../...` | your own files and assets (icons, CSS), inside the plugin folder |

Anything else (`@keeptrack/plugin-api/internal`, any other subpath, `@app/*`, `@engine/*`, `@ootk/*`, `@public/*`, `@test/*`, a relative path that climbs out of
the plugin folder, a non-literal `import()`) is rejected. The rule is the Biome grit plugin
`biome-plugins/plugin-api-imports.grit`, run by:

- `npm run plugin -- doctor <name>`: reports each offending import with the facade replacement.
- `npm run plugin -- add` / `update`: refuses the install (override with `--force`).

`ootk` resolves to the copy inside KeepTrack, so your plugin and the app share one instance (`instanceof`
works across the boundary). Ship your own icon: copy the PNG into your plugin and import it relatively.
Do not name one of the app's icons as text, such as `'img/icons/flag.png'`: a built app has no `img/icons` folder, so the picture
is broken. `doctor`, `add`, `update` and the `sync` step before each build stop on it. Give your file a name of its own
(`my-plugin-icon.png`), because the build puts all pictures in one folder.

## First-party boundary (enforced)

Built-in plugins (`src/plugins`, and Pro `src/plugins-pro`) follow the same import rule as external ones: only
`@keeptrack/plugin-api` (and its subpaths), `ootk`, `vitest` in tests, and the plugin's own folder. Pro plugins may also import `@klgs/passes/*`, the ground
segment logic in the `vendor/klgs` submodule; OSS plugins may not, because OSS checkouts do not fetch it.
`@keeptrack/plugin-api/internal` is not part of the plugin contract. It is a release gate, not a guideline:

- Biome grit rule `biome-plugins/first-party-plugin-api-imports.grit` (severity `error`, runs in `npm run lint` and `npm run lint:pro`).
- `node scripts/check-plugin-api-boundary.mjs` also resolves relative escapes (`../other-plugin/x`) and `@app/*` aliases. It exits 1 on any
  violation and is part of `npm run lint` and `release:check` (`gate.pluginApiBoundary`, next to `gate.engineBoundary`).

### First-party renderer information

Use `getMainGraphics()` from `@keeptrack/plugin-api/internal` for live canvas dimensions, loss state, memory checks and the device profile. WebGPU reports its enabled features and limits. The WebGL2 profile includes context attributes and extensions. Use the scenery layer's `measurePass` for optional GPU timings.

### First-party terrain textures

Built-in graphics plugins use `createTileTexture` for color and height bitmaps and `createGroundDetailTexture` for packed RGBA data from `@keeptrack/plugin-api/internal`. Submit each texture through `getSceneryLayer()?.uploadTextures` before closing its bitmap. The cache owns the textures and disposes them on eviction or renderer replacement. Coverage masks use `createCoverageTexture`.

### Composition rules (decided 2026-12-16)

These rules are permanent; none has a review date.

1. Host code never imports a plugin implementation. `src/app`, `src/webworker`, `src/settings`, `src/embed`, the facade
   (`src/plugin-api`) and the root modules reach plugins only through registrations, events and host services; only the
   composition roots (`src/main.ts`, `src/keeptrack.ts`, `src/settings/default-plugins.ts`, `src/embed/embed-install.ts`)
   import the plugin manifest. Checked by `npx tsx scripts/gates/deps.ts --all --strict` (rule
   `host-never-imports-plugins`, an error); the remaining edges are listed in `scripts/gates/deps-tracked-edges.json`
   and are removed before Plugin API 2.0 ships.
2. `@keeptrack/plugin-api/internal` is allowed only as exact (file, symbol) pairs under `internalImports` in the
   exceptions file. `firstParty` holds permanent first-party commands (for example `reinitEarth`), each with a `kind` from a closed
   list: `earth-shader`, `cloud`, `graphics-hook`, `pro-shared` (files in Pro `shared/` only), `pro-extends-oss` (a Pro plugin
   extending the OSS plugin of the same feature, including the type-only `PluginApiMap` augmentation),
   `composition-root` (host wiring a first-party feature owns, such as the one analytics sink or the QA snapshot
   `main.ts` installs), `account-host` (the login gate and account host) or `host-control` (first-party switches
   that change host behaviour for every plugin; its closed symbol list is empty, so no row may use it). Every other kind
   lists the files that use it, and `store-owner` has its own closed list: `HostEventBus`, `SatSelection`,
   `ScenarioWindow`, `WatchlistStore`). Operations that used to need a row (catalog replacement, the settings purge,
   shortcut rebinding, notification history, clearing simulations, debug picking, the tooltip layer, the login-gate
   re-check) are owner-bound public commands, and the checker fails any row that names their old internal symbols
   (`CatalogLoader`, `NotificationHistoryStore`, `ShortcutOverrides`, `SimulationCleaners`, `Tooltips`,
   `setDebugMobilePicking`, `setDebugPickingOverlay`, `resetFrameTimeHistory`, `enforceLoginGatesAfterNextUpdate`). Worker message protocols are a rule, not a kind: a first-party plugin may import the closed list of host worker protocol types from `/internal` as types only (`import type`, or `type` per name, read from the syntax tree) with no row; a value import fails, community plugins never get it, and a row that names such a type fails. The list is generated from the type exports of `src/plugin-api/internal.ts`. There is no `scene-reset` kind: a plugin clears only what it owns (`createOwnedLines()`), and a camera mode declares what the host does to orbits when the mode is entered or left (`clearsInViewOrbits`, `rebuildsSelectedOrbits`). An entry with no kind or any other kind fails
   the gate. `ServiceLocator`, `PluginRegistry` and `keepTrackApi` are never first-party. There is no debt list: a
   `migrationDebt` key in the exceptions file is rejected. A listed pair that the file no longer imports fails the gate, so the list only shrinks.
   `@keeptrack/plugin-api/testing` is the test kit: plugin source that is not a test file may not import it (violation `testing-kit-outside-tests`). First-party status is granted only while the host loader constructs a plugin class, so a first-party class constructed anywhere else is a community plugin. A community plugin can never act under a first-party plugin id, loaded or not, and a duplicate plugin id is refused before the plugin registers anything. The test `scripts/plugin/__tests__/facade-instance-reach.test.ts` walks every declared type of the public entry and subpaths and fails on a plugin instance, a manager class, a Worker, a WebGL context or the app object that is not on `api-instance-reach.allowlist.txt` with a reason.
3. Pro `shared/` is a library: it never imports a plugin folder and holds no plugin state. No exception can cover a
   shared-to-plugin import.
4. A Pro plugin extends an OSS plugin only as an exact pair in `proToOss.sameFeature`; a matching folder name alone is
   not enough. Any other plugin-to-plugin import must also be a declared plugin dependency.
5. An OSS plugin never imports another OSS plugin's folder. Helpers two OSS plugins share live in `src/plugins/shared/`
   (`ossShared` in the exceptions file), a library that holds no plugin state and never imports a plugin folder. A plugin
   that offers modules to other plugins declares them in its public index `src/plugins/<plugin>/public-api.ts`, the only
   file of another plugin the gate accepts (today: `sensor` saved-site activation, `missile` missile manager,
   `simulation-cleaners` cleaner registration).

### Add a facade export

If a plugin needs something the facade lacks, do not import the internal path. Export it from `src/plugin-api/index.ts`
(or the matching subpath file: `catalog`, `analysis`, `rendering`, `storage`) with a doc comment, then import it from
`@keeptrack/plugin-api`. Add it to the table under "What is exported" and note it in the versioning section (new export = minor bump).

### Request an exception

Only for code that cannot use the facade (npm packages the host already bundles, static assets, host registries).
Add an entry to `biome-plugins/first-party-plugin-api-exceptions.json` under `exemptPaths`, `exemptSpecifiers` or
`exemptImports` (narrowest wins: prefer a file plus pattern over a whole path). A new first-party command from
`/internal` goes under `internalImports.firstParty` as an exact file and symbol list. Every entry needs a non-empty `reason`; the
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

**Events:** `EventBus` (subscribe and emit only, see "Event bus"), `EventBusEvent`, `EngineEventMap` (payload types).
A click on a star, planet, moon or far spacecraft emits `skyObjectClicked` with a `SkyObject` (`SkyStar`, `SkyBody` or
`SkySpacecraft`) and leaves the camera where it is; a click on nothing emits `emptySkyClicked` with an `EmptySkyClick`.
Both since 2.3.0. `drawSceneryModels` (2.4.0) is the place to draw solid models that the haze of the Earth must not cover.

**Boot state:** `isAppInitialized()`, `isAppReady()`.

**Services and settings:** `trackEvent` (product analytics), `keepTrackApi` (a frozen object built from a fixed member list: toast, event shortcuts, `isPluginLoaded`, `checkIfLoaded`, renderer and UI getters), its type
`KeepTrackApi`, and `settingsManager` (read-only, see "Settings, camera and time"). Which manager members are a contract: [plugin-api-compatibility.md](plugin-api-compatibility.md).

**Helpers** (thin wrappers over the managers; same behaviour as the built-in plugins get):

| Area | Exports |
| --- | --- |
| Selection | `getSelectedSat()`, `selectSat(id)`, `selectSatByNorad(norad)`, `findObjectIdByNorad(norad)`, `getSatByNorad(norad)`, `isCurrentSelection(obj)` |
| Time | `getSimTime()` (a copy of the sim clock), `jumpToTime(dateOrMs)` (keeps play/pause; the app raises `updateDateTime` itself, do not emit it) |
| Settings menus | `requestSettingsMenuRefresh()` asks the Settings and Graphics menus to re-render (no arguments; calling it twice re-renders twice) |
| Sensor | `getSensor()` |
| Toast | `toast(message, type?, isLong?, action?)`, `ToastMsgType`, `ToastAction` |
| Info box | `addSatInfoBoxSection({ html, order, collapsibleSectionId?, onReady? })` |
| Tooltips | `createTooltip(el)` for DOM you add after the menu is built |

**DOM/UI:** `getEl`, `html`, `showLoading`, `hideLoading`, `initMaterialSelects`, `buildSideMenuTabsHtml`,
`initSideMenuTabs`, `SideMenuTabDef`, `openColorbox`, `closeColorbox`.

**Files:** `saveCsv`, `saveXlsx`, `saveVariable`, `saveText` (a string saved as a UTF-8 text file, unchanged), `copyTsvToClipboard`, `createBrandedCsvBlob`. STK `.e` ephemeris writer: `formatStkEphemeris(rows, options)`, `formatStkEpoch(date)`, `StkEphemerisRow`, `StkEphemerisExportOptions`.

**Also exported (leaf helpers and enums):** `SatSelection`, `FocusTarget`, `SoundNames`, `CameraType`, `GetSatType`,
`SolarBody`, `lookanglesRow`, `KeyboardShortcutRegistry`, `ModalConfirm`,
`ICommandPaletteCapable`, `ISettingsContributor`, `fileExcelPng`, `escapeHtml`, `dateFormat`, `showEl`,
`hideEl`, `setInnerHtml`, `readPositiveNumberInput` (validate a numeric settings field), `shake` (shake an element to refuse a click), `refreshMaterialSelect`, `setMaterialSelectItems`, `updateSideMenuTabIndicator`, the
export-branding helpers (`withBrandComment`, `brandJsonMeta`, `brandHtmlDocument`, `brandedCanvasDataUrl`,
`brandImageDataUrl`, `drawBrandUrl`), and `DetailedSensor` as a value (use it with `instanceof`).

**Teardown and lifecycle:** `Disposable` (`{ dispose(): void }`, safe to call twice), `toDisposable(fn)`,
`NOOP_DISPOSABLE`, `DisposableStore`, `PluginScope`. `EventBus.on` and `once` return a `Disposable`, and so does every
public `register*` call on the facade (body providers, planet systems, context-menu groups, surface overlays, search alias
sources, simulation cleaners, share-URL providers, camera mode delegates, shader providers, account merge hooks).
`KeyboardShortcutRegistry.register` and `ModelResolver.registerModelPack` / `registerVariantPack` do not return one yet.

Inside a plugin, register through `this.scope_` (a `PluginScope`): `this.scope_.on(event, cb)`, `once`,
`listen(target, type, listener, options?)` for DOM listeners, `setTimeout`, `setInterval`, `requestAnimationFrame`, and
`track(disposableOrFn)` for anything else. Override `protected onDestroy(): void` for teardown the scope cannot see
(workers, charts, meshes, overlays). A plugin that inserts DOM outside its own side menu lists the element ids in
`protected override readonly ownedElementIds_ = ['my-id']`; `destroy()` removes them (children go with them). The host destroys a plugin by calling `plugin.destroy()`; it runs once (a second
call does nothing), in this order: close the plugin's menus, `onDestroy()`, dispose the scope, remove every `EventBus`
listener the plugin registered (registrations made during `init()` or from inside the plugin's own listeners are
attributed to it even without the scope), remove its bottom icon, side menus, context menu, help and shortcuts, put back
any feature-provider slot it set, and drop it from the registry. Each step runs even if an earlier one throws; errors
are logged as warnings. A destroyed plugin cannot be initialised again (`isDestroyed` is `true`).

**Reading the plugin list:** `listPlugins(): readonly PluginInfo[]` returns `{ id, name, version?, state }` for each
loaded plugin, in load order (`state` is `'loaded'` or `'destroyed'` and stays current on an entry you keep).
`isPluginLoaded(id)` says whether a plugin with that id is loaded. There is no way to obtain another plugin's instance from
the public entry: use the capability helpers and views (`getSelectedSat`, `selectSat`, `WatchlistStore`, ...). Community
plugins cannot call `requirePlugin_` / `optionalPlugin_` (they throw); first-party plugins use them for their declared
dependencies. `getLoadedPlugins()` returns a frozen list of `{ id, name, enabled, state }` descriptors, never instances.

**Errors/logging:** `errorManagerInstance`, `LogLevel`.

**Persistence:** `createPluginStorage(configKey)` returns `getItem`/`setItem`/`removeItem`/`getJson`/`setJson`/
`keys`/`clear`, namespaced to your plugin. It is device-local, honours `isBlockPersistence`, and is cleared
along with the rest of the app's saved state when a new KeepTrack version wipes storage.

**Locales:** `t7e(key)` for host keys (e.g. `help.overview`), `pluginT7e(configKey)` for your own
`plugins.<configKey>.*` keys (plain strings, no casts), `TranslationKey`.

**Types:** `BaseObject`, `Satellite` (types only; import the classes from `ootk`), `DetailedSensor`,
`FilterPluginSettings` (the `settingsManager.filter` shape).

**Version:** `PLUGIN_API_VERSION`.

**Other plugins:** declare ids in `dependencies_` (must be loaded) or `optionalDependencies_`, then call
`this.requirePlugin_('Id')` (throws if undeclared or missing) or `this.optionalPlugin_('Id')` (`null` when absent;
look it up at use time, do not cache it). Typed lookups through `PluginApiMap` are for first-party plugins only (`@keeptrack/plugin-api/internal`). A community plugin reaches another plugin through a capability (see "Reaching another plugin: capabilities" below) and never imports another plugin's class. Ids are the plugins' stable `id` strings (for example
`'SelectSatManager'`, `'WatchlistPlugin'`), not class names.

Missing something? Open an issue naming the plugin that needs it. The facade grows by demand, one deliberate
export at a time; it never re-exports internals in bulk.

### Search, drawer and language

Search, the plugin drawer, held keys, colour-scheme legends and the UI language have commands of their own
(`runSearch`, `searchForIds`, `getDrawerItems`, `openDrawer`, `releaseHeldKeys`, `registerColorSchemeLegend`,
`getLanguage`, `setLanguage`, `onLanguageChange`). Their availability rules are in
[plugin-api-compatibility.md](plugin-api-compatibility.md); the old calls they replace are in
[plugin-api-migration.md](plugin-api-migration.md).

## Moving the camera and knowing when it is there

`moveCamera({ pitch, yaw, distance }, { duration })` goes to a direction (radians) and a distance (km from the center
body) and holds them. It returns a promise that always resolves: `'arrived'`, or `'interrupted'` when the user or
another move took the camera. `whenCameraArrives()` waits in the same way for a flight that something else started, and
`finishCameraMove()` goes to the end at once.

```ts
goToTheWorld();
moveCamera({ pitch, yaw, distance }); // where the flight ends
if ((await whenCameraArrives()) === 'arrived') {
  showLabels();
}
```

Prefer it over `setCameraOrientation`, which eases for many seconds and leaves auto-rotate on.

## Settings, camera and time

Plugins read these three through read-only views and change them through commands (plugin API 2.0.0):

- `settingsManager` (or `settings`): `SettingsView`. Nested objects are read-only; `Set`, `Map` and `Date` values are
  copies. Change settings with the group commands (`updateDisplaySettings`, `updateGraphicsSettings`,
  `updateSearchSettings`, `updateCameraSettings`, `updateObserverSettings`, `updateBehaviorSettings`,
  `updateFilterSettings`, `updateObjectColors`, `updateObjectSizeSettings`). A control whose key is chosen at runtime
  uses `updateSetting(key, value)`, which accepts only `UpdatableSettingKey`.
- `getCamera()` (and `keepTrackApi.getMainCamera()`): `CameraView`. Change it with `setCameraMode`, `setCameraZoom`,
  `setCameraOrientation`, `lookAtLatLon` and the other camera commands; add a mode with `registerCameraMode`.
  A mode may set `clearsInViewOrbits` (the host drops the in-view orbit paths when the mode is entered) and `rebuildsSelectedOrbits` (the host rebuilds the selected and secondary orbit paths on enter and on leave), so a view that replaces the orbit overlay needs no command that clears another plugin's overlay.
- `createOwnedLines()`: an `OwnedLines` set. `capture(create)` records the lines a line command drew, `add(line)` draws and records one, `count` reads how many are still drawn, and `clear()` removes only the recorded lines. There is no command that clears the whole line overlay.
- `getTime()` (and `keepTrackApi.getTimeManager()`): `TimeView`. Change it with `jumpToTime` (keeps play or pause),
  `setTimeRate`, `pauseTime`, `resumeTime`.

There is no generic setter. `test/type-tests/plugin-api/read-only-managers.ts` (run by `npm run typecheck`) fails if a
write compiles, and `node scripts/check-plugin-api-boundary.mjs` fails on a deep import of the manager modules or on
plugin code that uses the `settingsManager` global instead of the facade import.

## Read-only views, the event bus and input checks

### Catalog, sensor, group and input views

`getCatalog()`, `getSensors()`, `getGroups()` and `getInput()` return frozen objects: a plugin cannot add, replace or
delete a member (strict-mode code gets a `TypeError`). Each member is either a frozen copy or a live reference typed
read-only. Copies are used for small values, so a plugin can keep them without seeing later changes and cannot write
through them. Live references are used for large values or values read every frame, where a copy per read would
cost too much; the compiler rejects writes to them, and a plugin must not cast the type away. Change the app with
the commands, never through a view.

| View member | Kind | Notes |
| --- | --- | --- |
| `getCatalog().objectCache` | Live, `readonly BaseObject[]` | The whole catalog; read per frame by several plugins |
| `getCatalog().sccIndex` | Live, `Readonly<Record<string, number>>` | Catalog number to index |
| `getCatalog().launchSites` | Live, `Readonly<Record<string, LaunchSiteInfo>>` | |
| `getCatalog().sensorMarkerArray` | Live, `readonly number[]` | |
| `getCatalog().numObjects`, `numSatellites`, `orbitalSats`, `missileSats`, the `is...Loaded` flags | Value read at access | |
| `getCatalog().getSats()` | New array per call | The satellites themselves are the catalog's objects |
| `getCatalog().getLinkConstellationIds(name)` | Frozen copy | Replaces `satLinkManager`; `RangeError` for an unknown name |
| `getSensors().currentSensors`, `secondarySensors`, `stfSensors` | Frozen copy of the list per read | Change them with `selectSensor`, `addSecondarySensor`, `addStfSensor` and the other sensor commands |
| `getSensors().getAllSensors()`, `getAllActiveSensors()` | New array per call | |
| `getGroups().groupList` | Frozen copy of the name table per read | The groups in it are live (next row) |
| `getGroups().selectedGroup`, groups from `createGroup` and `groupList` | Live, `ObjectGroupView` | `ids` is a live `readonly number[]` (groups can hold thousands of ids). Change a group with `filterGroupIds(group, keep)` and `setGroupOverlayHidden(group, hidden)`; `selectGroup(group)` redraws its orbits |
| `getInput().mouse` | Frozen snapshot per read | Only `latLon` and `dragPosition` |

### Manager services

The `keepTrackApi` manager getters return service interfaces, not the app's manager classes (`src/plugin-api/services.ts`).
A wrapped service is a frozen object with no prototype whose members call the manager when used; a member left off
the interface reads `undefined`. A live service is the manager itself typed as the interface, used where the
plugin reads it every frame; the compiler rejects other members and writes, and a plugin must not cast the type away.

| Getter | Returns | Kind | Stability | Availability |
| --- | --- | --- | --- | --- |
| `getUiManager()` | `UiService` (7 members, `searchManager` is `SearchService` with 5) | Wrapped | Stable 2.0.0 | Before the UI is built `toast` logs a warning, the rest do nothing, `isResultsOpen` reads false |
| `getSoundManager()` | `SoundService \| null` (2) | Wrapped, one object per manager | Stable 2.0.0 | null when sound is not built |
| `getHoverManager()` | `HoverService` (2) | Wrapped | Stable 2.0.0 | `hoveringSat` reads -1 before hover starts |
| `getDotsManager()` | `DotsService` (7) | Live (typed arrays read per frame) | Stable member list 2.0.0 | After the renderer starts |
| `getOrbitManager()` | `OrbitService` (15, with `setEcfOrbitCount`) | Live | Stable member list 2.0.0 | After the renderer starts |
| `getLineManager()` | `LineService` (22, with `updateOrbitPath`) | Live (`lines` read per frame) | Stable member list 2.0.0 | After the renderer starts |
| `getColorSchemeManager()` | `ColorSchemeService` (12) | Live (`colorData` read per frame) | Stable member list 2.0.0 | After the colour schemes load (`isReady`) |
| `getRenderer()` | `RendererService` (4) | Live sensor position, projection-camera matrix, capture flag and frame time | Stable member list 3.0.0 | After the renderer starts |
| `getScene()` | `SceneService` (5: `sun`, `averageDrawTime`, `worldShift`, `getBody`, `getDeepSpaceSatelliteIds`) | Wrapped; `sun.eci`, `sun.position`, body `position` and `worldShift` are typed-readonly live references read per frame | Stable 2.0.0 | Before the scene exists `sun.eci` reads zero, `getBody` returns null, `worldShift` reads `[0, 0, 0]` |

### Scene

`keepTrackApi.getScene()` returns `SceneService`, a frozen object with a `null` prototype. The earth, the mesh
factories, the covariance bubbles, the search box and the planet objects are not on it; plugins change them with
commands. Readers:

- `sun`: `SunView` with `eci` (km, TEME), `position` (draw position) and `getEci(date)` (throws `TypeError` for an
  invalid `Date`). The host updates both positions at the start of every frame.
- `getBody(id)`: `CelestialBodyView` (`id`, `parentId`, `radiusKm`, `zoomFloorRadiusKm`, `position`,
  `isOrbitPathVisible`) for a planet, moon, dwarf planet, asteroid or deep-space probe; null for Earth, the sun and
  bodies that are not loaded. `getDeepSpaceSatelliteIds()` lists the loaded probes.
- `worldShift`: the offset the current camera pass subtracts from world positions. Read it each frame.
- `averageDrawTime`: mean draw time of the recent frames, ms.

Commands (all from `@keeptrack/plugin-api`):

| Command | Does | Errors |
| --- | --- | --- |
| `setBodyOrbitPathVisible(id, isVisible)` | Shows or hides a body's full orbit path; false when the body is not loaded | `TypeError` for a non-string id |
| `showMoonOrbitAroundEarth()` | Draws the Moon's orbit relative to Earth | none |
| `useHighestQualityBodyTexture(id)` | Loads the body's best texture (Earth included) | `TypeError` for a non-string id |
| `setBodyDotSize(id, size)` | Size of the dot that marks a far body (Earth included) | `RangeError` for a negative or non-finite size |
| `setSearchBoxSize(u, v, w)` | Search box around the primary object, km (all 0 hides it) | `RangeError` for a negative or non-finite size |
| `setCovarianceBubbleRadii(target, radii)` | Radii of the `'primary'` or `'secondary'` covariance bubble, km; the host builds the bubble when it first draws | `TypeError`, `RangeError`, `PluginApiUnavailableError` before the renderer |
| `setFovCone(sourceId, options?)` | Adds a field-of-view cone to an object, or changes the one it has for the same target; no options uses the defaults | `RangeError` for an unknown object or an angle outside (0, 180] |
| `setFovFrustum(sourceId, options)` | Same for a frustum, keyed on target and `azimuthOffset` / `elevationOffset` | `RangeError` (also when `farDistance <= nearDistance`) |
| `findFovMesh(shape, key)`, `listFovMeshes(shape?)` | Frozen `FovMeshView` copies | `TypeError` for a bad shape |
| `removeFovMesh(shape, key)`, `clearFovMeshes(shape?)` | Removes one mesh (true when found) or all of them (returns the count) | `RangeError` for a bad id |
| `setDefaultFovConeOptions(options)` | Field of view and colour new cones get when created without options | `RangeError` |

First-party graphics hooks on the earth and skybox (`reinitEarth`, `reinitSkybox`, `setEarthTextureStyle`,
`setEarthCoverageOverlay`, `registerEarthSurfaceOverlay`, `getEarthMapTextures`, `renderHostFrame`) are in
`@keeptrack/plugin-api/internal`, listed pair by pair in `biome-plugins/first-party-plugin-api-exceptions.json`.

First-party satellite symbology uses `registerDotExtension(load)` from `@keeptrack/plugin-api/internal`.
The loader returns a Three.js dot extension. Dispose the registration when the plugin unloads.

`getSensors().currentSensors` stays a frozen copy of the list. The `DetailedSensor` objects in it are the live ones, because plugins compare them by identity and call
their methods, and a deep copy per read would break both.

The settings, camera and time views are described above; they follow the same rule (frozen, with copies of `Date`,
`Set` and `Map` values). `test/type-tests/plugin-api/read-only-views.ts` fails `npm run typecheck` when a write
compiles, and `src/plugin-api/__tests__/read-only-views.test.ts` checks the run-time freezing and copies.

### Event bus

`EventBus.getInstance()` returns a frozen object with `on`, `once`, `unregister`, `emit`, `emitAsync` and
`isSubscribed(event, cb)` (true while that function is subscribed; it turns false after the host clears listeners, so a
module that subscribes lazily can subscribe again). Each call
goes to the app's bus, so a listener added during `init()` belongs to the plugin and is removed when the plugin is
destroyed. The host operations (`unregisterAllEvents`, `disposeOwner`, `runAs`, `init`, the raw `events` table, the
hook queries in `methods` and `listenerCount`) are first-party only, on `HostEventBus` from
`@keeptrack/plugin-api/internal`. A plugin that subscribes outside `init()` tracks the handle in its scope:
`this.scope_.track(EventBus.getInstance().on(...))`.

### Boot state

`isAppInitialized()` is true once the app object has finished its constructor work; `isAppReady()` is true once every
plugin has loaded and the start-up callbacks ran. Neither throws. They replace reading `currentKeepTrack`, which is
first-party only (`@keeptrack/plugin-api/internal`).

### Product analytics

`trackEvent(name, params?)` is public and does nothing until telemetry is installed. `setAnalyticsSink` is first-party
only (`/internal`): the sink receives every plugin's events, and a second caller would replace the first.

### Input checks

Commands check their arguments before they touch the app. A number that is not finite or is out of range throws
`RangeError`; a value of the wrong kind throws `TypeError`; a call before the app has the service throws
`PluginApiUnavailableError`. In addition to the commands in the next section and the settings, time and colour
commands, these now check their input:

| Function | Checks |
| --- | --- |
| `setCameraZoom(zoom)` | finite, 0 to 1 |
| `zoomCameraToDistance(km)`, `setCameraOrientation(pitch, yaw)` | finite |
| `moveCamera(target, { duration }?)` | `pitch` and `yaw` finite, `distance` positive, `duration` 0 to 10000; `PluginApiUnavailableError` in a view that does not orbit the center body |
| `lookAtLatLon(lat, lon, zoom?, date?)` | `lat` -90 to 90, `lon` finite, `zoom` 0 to 1, `date` a valid `Date` |
| `setCameraFieldOfView(fov)` | finite, between 0 and pi |
| `setCameraAutoRotate(isOn?)` | boolean or omitted (`TypeError`) |
| `restoreCameraView(snapshot)` | an object with finite targets and a zoom of 0 to 1 |
| camera commands | `PluginApiUnavailableError` before the camera exists (was a plain `Error`) |
| `selectSat(id)` | integer of at least -1 |
| `findObjectIdByNorad`, `getSatByNorad`, `selectSatByNorad` | integer or non-empty string; `PluginApiUnavailableError` before the catalog loads |
| `getSimTime()`, `jumpToTime(time)` | `time` finite or a valid `Date`; `PluginApiUnavailableError` before the clock exists |
| `getSensor()` | `PluginApiUnavailableError` before the sensor manager exists |
| `searchForIds`, `searchStringForIds`, `showSearchResults` | an array of non-negative integer indices |
| `runSearch(query)`, `highlightSearchGroup(query)` | `query` is a string (`TypeError`) |
| `addSearchEntrySource(source)` | `source` is a function (`TypeError`) |
| `goToWorld(id)` | `id` is a string (`TypeError`); an unknown id is a result, not an error |
| `getEarthScreenPoint(x, y)` | finite |
| `selectGroup`, `filterGroupIds`, `setGroupOverlayHidden` | a group (`TypeError`), a function, a boolean |
| `getLinkConstellationIds(name)` | a known constellation (`RangeError`) |


### Worlds and search entries

`listWorlds()` gives the sun, planets, dwarf planets, asteroids and moons of this build with their name, kind, parent
and mean radius. `goToWorld(id)` centers the view on one and says why when it does not go (`unknown`,
`not-in-this-build`, `not-loaded` or `unavailable`).

`addSearchEntrySource(source)` puts your own entries in the search box, above the satellites:

```ts
this.scope_.track(
  addSearchEntrySource(() =>
    listWorlds()
      .filter((world) => world.canVisit)
      .map(({ id, name }) => ({
        id,
        label: name,
        badge: 'World',
        onSelect: () => (goToWorld(id).went ? undefined : `${name} is not available`),
      }))
  )
);
```

The host does the matching (exact, start of the name, start of a word, inside a word; then `aliases`), Enter picks the
first entry, and a text returned by `onSelect` is shown as a message. Call `refreshSearchResults()` when the entries
change while the list is open. The search also lists the planets of the catalog; when
your entries replace them, call
`updateSearchSettings({ searchableTypes: { ...settingsManager.searchableTypes, planet: false } })`.

## Catalog, colour scheme, capture and readout commands

Plugin API 2.0.0 adds command functions for the manager writes plugins used to make directly, and replacements for
deprecated helpers. "Availability" says what happens when the host service is not there yet (an embed page before
load, a unit test without the app). `PluginApiUnavailableError` is exported from `@keeptrack/plugin-api`; call these
functions from `init()` hooks, event handlers and menu actions, never at module load.

Commands marked "Owner only" act for one built-in plugin per operation, named in the command owner table
(`src/plugin-api/command-owners.ts`). A call succeeds only with the scope of the plugin instance the registry has loaded
under an owner's id: another built-in plugin, a second instance under the owner's id, a community plugin, a hand-made,
proxied, copied or destroyed scope all throw `PluginApiUnavailableError` and change nothing. The table is pinned by a
unit test, and the same test fails when a file outside an owner's folder calls one of these commands, so adding an
owner is a reviewed change.

| Function | Import from | Availability | Errors and notes |
| --- | --- | --- | --- |
| `getNextAnalystSlot(range?)` | `@keeptrack/plugin-api` | Needs the catalog; throws `PluginApiUnavailableError` before it loads | Returns `null` when every slot is in use. Reserves nothing |
| `addAnalystObject(init)` | `@keeptrack/plugin-api` | Same | Returns `null` when the elements do not propagate. Throws on a TLE line that is not 69 characters or a bad id |
| `replaceCatalogObject(id, next, options?)` | `@keeptrack/plugin-api` | Same | `RangeError` for a bad slot, `TypeError` for `next.id !== id`. Returns a `Disposable` that puts the old object back |
| `setDotPosition(id, position)` | `@keeptrack/plugin-api` | Same | Writes one ECI position (km) into the dots buffer. The position keeps its full precision, so a craft at another planet stays in place. Returns `false` when the buffer is missing or `id` is past its end; `RangeError` for a bad id, `TypeError` for a position that is not three finite numbers |
| `setDotSensorFrame(sensorEcef, ecefToEnu)` | `@keeptrack/plugin-api` | Same | Sets the sensor ECEF position (3 numbers) and the ECEF-to-ENU matrix (9 numbers) the dot shader reads. Call it when the sensor changes. `RangeError` for a wrong length or a non-finite value |
| `replaceActiveSensors(primary, secondaries)` | `@keeptrack/plugin-api` | Same | Makes `primary` the current sensor with exactly these secondaries, in one step (secondaries are set before the sensor change event). `TypeError` for a non-sensor, `RangeError` for a sensor listed twice, `PluginApiUnavailableError` before the sensor manager exists |
| `seedCatalogPositions(ids)` | `@keeptrack/plugin-api` | Same | One colour refresh per call |
| `notifyCatalogChanged()` | `@keeptrack/plugin-api` | Same | One colour refresh per call; call once after a batch |
| `applySatelliteTle(id, tle1, tle2, { country? })` | `@keeptrack/plugin-api` | Same | Gives an existing catalog satellite a new TLE (position cruncher, orbit buffer, the object, its dot). Returns `'applied'`, `'satrec-error'` or `'too-low'`; nothing changes unless applied. Throws `PluginApiUnavailableError` before the catalog loads and `RangeError` for a bad id |
| `listAnalystSats(kind?)`, `classifyAnalystSat(sat)` | `@keeptrack/plugin-api` | Same | Read-only view of the active analyst satellites (`breakup`, `maneuver` or `created`), skipping reserved slots. Empty when the analyst block is missing |
| `releaseAnalystSlots(ids)` | `@keeptrack/plugin-api` | Same | Turns each slot back into an inactive payload placeholder. `RangeError` for a bad id; ids without a satellite are skipped |
| `clearAnalystSats(ids)` | `@keeptrack/plugin-api` | Same | Deselects them, releases the slots, clears the search and refreshes colours once. No-op for an empty list |
| `replaceStaticObjects(remove, add?)` | `@keeptrack/plugin-api` | Same | Call before the catalog is built (`beforeFilterTLEDatabase`). Returns a `Disposable` |
| `exportCatalog(format, ids?, options?)` | `@keeptrack/plugin-api` | Same | `ids` are catalog indices; leave them out for the whole catalog. Input errors throw synchronously (`RangeError`, `TypeError`); the promise settles when the file is handed to the browser |
| `parseTleText(text)`, `tryParseTleText(text)`, `isTleText(text)`, `canonicalSccKey(scc)` | `@keeptrack/plugin-api/catalog` | Always (pure) | Parse 2-line or 3LE text into new `AsciiTleSat` records without touching the catalog. `parseTleText` throws on an unreadable layout; `tryParseTleText` returns `null` instead, and `null` for text with no element set. `canonicalSccKey` folds alpha-5 and leading zeros into the key the catalog uses (`null` for a non-number or a string over 16 characters). Input is bounded: text over 64 Mi characters makes `parseTleText` throw `RangeError`, `tryParseTleText` return `null` and `isTleText` return `false` |
| `replaceCatalog(scope, source)` | `@keeptrack/plugin-api/catalog` | Owners only: `CatalogBrowserPlugin`, `CatalogManagementPlugin`, `HistoricCatalogPlugin`, `ScenarioManagementMenu` | Replaces the whole catalog from `{ kind: 'default' }`, `{ kind: 'tle', text, merge?, vimpel? }`, `{ kind: 'records', records, vimpel? }` or `{ kind: 'vimpel', vimpel }`. Pass `this.scope_`: any scope but a loaded owner's (another first-party plugin, a community plugin, a hand-made or destroyed scope) rejects with `PluginApiUnavailableError`, because a replacement rebuilds ids, selection and buffers for every plugin. A malformed source rejects with `TypeError` before the loader runs: `text` must be a string (empty only when `vimpel` holds objects), `records` entries need string `tle1` and `tle2`, `vimpel` entries need string `TLE1` and `TLE2`. Text over 64 Mi characters or more than 500,000 objects rejects with `RangeError`. Arrays are copied. The promise settles when the loader finishes; `catalogReloaded` fires once the new positions exist. The loader itself is not exported |
| `clearAllPersistedSettings(scope)` | `@keeptrack/plugin-api` | Owner only: `DebugMenuPlugin` | Erases every persisted setting (the debug panel's settings purge). Pass `this.scope_`: any other scope throws `PluginApiUnavailableError` and erases nothing |
| `setShortcutOverride(scope, id, binding)`, `resetShortcutOverride(scope, id)`, `resetAllShortcutOverrides(scope)` | `@keeptrack/plugin-api` | Owner only: `ShortcutEditor` | Rebinds, resets one or resets every keyboard shortcut and persists the result. `TypeError` for an empty or over-long id, a key or code over 32 characters, or a binding without a key or boolean modifiers. `RangeError` when the id is not a registered rebindable shortcut (a reset also accepts an id with a stored override), the key is a bare modifier, or the combination belongs to another shortcut, including keys the host dispatches itself. Any scope but the loaded owner's throws `PluginApiUnavailableError`. `ShortcutOverrides` stays read-only |
| `markAllNotificationsRead(scope)`, `clearNotificationHistory(scope)` | `@keeptrack/plugin-api` | Owner only: `NotificationHistory` | Marks the notification history read or empties it. Any scope but the loaded owner's throws `PluginApiUnavailableError`. `NotificationHistoryStore` stays read and subscribe only |
| `clearAllSimulations(scope)` | `@keeptrack/plugin-api` | Owner only: `MissileSimulatorPlugin` | Runs every registered simulation cleaner and returns a frozen `SimulationClearCount[]` (`id`, `label`, `count`). Any scope but the loaded owner's throws `PluginApiUnavailableError` and no cleaner runs |
| `setDebugPicking(scope, { mobile?, overlay? })` | `@keeptrack/plugin-api` | Owner only: `DebugMenuPlugin` | Switches the mobile picking path and the picking-buffer overlay for the debug panel; a key left out keeps its value. `TypeError` for a non-object or a non-boolean value. Any scope but the loaded owner's throws `PluginApiUnavailableError` |
| `startTooltips(scope)` | `@keeptrack/plugin-api` | Owner only: `TooltipsPlugin` | Starts the shared tooltip layer once and removes it when the owner's scope is disposed. Other plugins attach tooltips through the `Tooltips` view. Any scope but the loaded owner's throws `PluginApiUnavailableError` |
| `reapplyLoginGates(scope, { notify? })` | `@keeptrack/plugin-api` | Owner only: `ScenarioManagementMenu` | Applies the login gates now and after the next update: closes every gated plugin the user may not use and, with `notify: true`, shows the login prompt. It never opens or unlocks anything. `TypeError` for a non-boolean `notify`. Any scope but the loaded owner's throws `PluginApiUnavailableError` |
| `registerColorScheme(id, scheme)` | `@keeptrack/plugin-api` | Needs the colour scheme manager; throws `PluginApiUnavailableError` before it exists | `RangeError` for an id in use. Returns a `Disposable` |
| `applyColorScheme(scheme, options?)` | `@keeptrack/plugin-api` | Same | `RangeError` for an unknown id. Emits `colorSchemeLayerChange` once |
| `setGroupColoring(useGroup, options?)` | `@keeptrack/plugin-api` | Same | Recomputes the colour buffers once unless `recalculate: false` |
| `setColorThemeEntry(key, color, options?)` | `@keeptrack/plugin-api` | Same | Does not recolour; follow with `refreshColors(true)` after a batch |
| `setObjectTypeFlag(flag, visible)` | `@keeptrack/plugin-api` | Same | Throws for an unknown flag or a non-boolean value |
| `refreshColors(force?)` | `@keeptrack/plugin-api` | Same | |
| `hideTransparentObjects()` | `@keeptrack/plugin-api` | Needs the orbit manager; throws `PluginApiUnavailableError` before it exists | Returns a `Disposable` that restores the transparent colour |
| `prepareMainViewCapture()` | `@keeptrack/plugin-api` | Needs the renderer, scene and dots manager; throws `PluginApiUnavailableError` before the app has started | Returns a `MainViewCapture` handle (`begin`, `restoreCanvasSize`, `dispose`) |
| `getCurrentTearr()` | `@keeptrack/plugin-api` | Returns `null` before the sensor manager exists | A frozen copy of the readout the sensor info box shows |
| `setCurrentTearr(tearr)` | `@keeptrack/plugin-api` | Returns `false`, and stores nothing, before the sensor manager exists | `TypeError` for a bad `time`, `az`, `el` or `rng`. Stores a copy; emits no event |
| `computeTearr(sat, sensor, date?)` | `@keeptrack/plugin-api/analysis` | Always available. `date` defaults to the simulation clock, or now before the clock exists | Pure: reads no selection, writes nothing. `TypeError` for a missing satellite or sensor, `RangeError` for an invalid date. Look angles are `null` when the object cannot be propagated |
| `fetchSensorGroups()` | `@keeptrack/plugin-api/catalog` | Always available; needs the network | Falls back to the built-in list when the API returns none. Rejects when the request fails |

`@keeptrack/plugin-api/rendering` also exports two type-only views, `DotsService` (`positionData`, `inViewData`,
`inSunData`, `getCurrentPosition`) and `OrbitService` (the orbit line operations), for annotating a parameter that
receives `keepTrackApi.getDotsManager()` or `getOrbitManager()`. They have no run-time value; the manager classes stay
internal (`test/type-tests/plugin-api/dots-orbit-services.ts` checks both).

First-party plugins that install engine hooks (atmosphere, clouds, high-quality surface, graphics quality and the
satellite swath) use the graphics commands in `@keeptrack/plugin-api/internal` (`setEarthAtmosphere`,
`setEarthCloudLayerHook`, `setSceneryTargetHook`, `setSkyBackgroundHook`, `setStreamedMapHook`, `getEarthSurface`, `getMainGlContext`, `reinitEarth`,
`reinitSkybox`, the texture checks and the swath commands). They tolerate a missing scene:
setters return `false`, queries return neutral values and actions do nothing. They are not part of the public
contract.

## Web workers

A plugin that needs a worker starts one it owns with `startPluginWorker(scope, script, options?)` from
`@keeptrack/plugin-api`. The worker belongs to the plugin's `PluginScope`: it is terminated when the plugin is
destroyed, whatever else happens, and the disposal audit counts the call as a scoped release. The handle posts typed
messages and hands out listeners that return a `Disposable`.

```ts
// src/plugins/my-plugin/my-plugin.ts (main thread)
import { KeepTrackPlugin, type PluginWorker, startPluginWorker } from '@keeptrack/plugin-api';

type ToWorker = { runId: number; values: Float64Array };
type FromWorker = { runId: number; total: number };

export class MyPlugin extends KeepTrackPlugin {
  readonly id = 'MyPlugin';
  dependencies_ = [];
  private worker_: PluginWorker<ToWorker, FromWorker> | null = null;

  private sum_(values: Float64Array): void {
    // Start lazily, on first use. The scope terminates the worker when the plugin is destroyed.
    this.worker_ ??= startPluginWorker<ToWorker, FromWorker>(this.scope_, 'js/myPluginWorker.js');
    const off = this.worker_.onMessage((msg) => {
      off.dispose();
      this.showTotal_(msg.total);
    });

    this.worker_.onError((err) => this.showError_(err.message));
    // The buffer is transferred, not copied. post() returns false once the worker is terminated.
    this.worker_.post({ runId: 1, values }, [values.buffer]);
  }

  private showTotal_(total: number): void { /* ... */ }
  private showError_(message: string): void { /* ... */ }
}
```

```ts
// src/plugins/my-plugin/my-plugin.worker.ts (worker thread)
onmessage = (e: MessageEvent<{ runId: number; values: Float64Array }>) => {
  const total = e.data.values.reduce((a, b) => a + b, 0);

  postMessage({ runId: e.data.runId, total });
};
postMessage('ready'); // Optional handshake: the handle consumes it and sets isReady.
```

| Member | Behaviour |
| --- | --- |
| `startPluginWorker<TIn, TOut>(scope, script, options?)` | Returns a frozen `PluginWorker<TIn, TOut>`. `options.type` is `'classic'` (default) or `'module'`. `options.readySignal` (default `true`) consumes a `'ready'` message and sets `isReady`; with `false` the worker counts as ready at once and `'ready'` is passed to listeners |
| `post(message, transfer?)` | Posts with optional transferables. Returns `false` after `terminate()` |
| `onMessage(listener)`, `onError(listener)` | Return a `Disposable` that unsubscribes. `onError` receives a frozen `PluginWorkerError` (`message`, `filename`, `lineno`, `colno`) for script errors and for messages that cannot be deserialised. Errors are also reported to the app's error log |
| `isReady`, `isTerminated` | Read-only state |
| `terminate()`, `dispose()` | Idempotent. Terminate the worker and drop every listener |
| `isPluginWorkerAvailable()` | `false` when the environment has no `Worker` (Node unit tests, some embeds) |

Validation and availability:

- `script` must be a non-empty relative path without a `..` segment, a same-origin URL or a `blob:` URL. Anything
  else, a missing scope or a bad `options.type`, throws `TypeError`. Cross-origin scripts are refused.
- A relative path is resolved against the app (`./js/name.js`) and gets the app's version and cache-bust query.
- `PluginApiUnavailableError` is thrown when there is no `Worker` constructor or the scope is already disposed.
  Check `isPluginWorkerAvailable()` first when a plugin can run without its worker.
- When the app runs the WebAssembly SGP4 backend, the handle sends the same backend handshake the app's own workers
  get; worker code answers it with `handleSgp4WasmBackendMsg` from `@keeptrack/plugin-api/worker`.

Bundling the worker script. First-party plugins ship their workers as webpack entries emitted to `js/<name>Worker.js`
and pass that path. A community plugin cannot add an entry to the app build, so it bundles its worker itself and
either serves the file from the same origin as the app (a relative path or same-origin URL) or builds the code into a
`Blob` and passes `URL.createObjectURL(blob)`. A worker on another origin is not supported: browsers block it, and
`startPluginWorker` refuses it up front. Worker code may import the pure helpers in `@keeptrack/plugin-api/worker`
(pass finding, TCA search, `DetailedSensor`) when the plugin's bundler includes them.

## Versioning

`PLUGIN_API_VERSION` is semver (currently `2.0.0`), separate from the app version. Version 2.0.0 is the first release of this
facade in the v14 line; it includes `ModelResolver.setObjectModelOverride` and `getObjectModelOverride` (rendering subpath) for
drawing one catalog object with another mesh.

- **Major:** an export is removed or renamed, or its signature or behaviour changes incompatibly.
- **Minor:** an export (or an optional parameter or field) is added.
- **Patch:** docs or a fix with no contract change.

Declare the range you build against in `keeptrack-plugin.json` (the scaffold writes it for you):

```json
{
  "engine": ">=14.0.0 <15.0.0",
  "pluginApi": "^3.0.0"
}
```

`plugin add` and `update` refuse a host whose `PLUGIN_API_VERSION` is outside `pluginApi` (unless `--force`),
and `doctor` reports it. There is no "same major, warn" tier as there is for `engine`: needing `^2.3.0` on a
`2.2.0` host means you use an export that host lacks. `pluginApi` is required in a community manifest: `plugin add`
refuses a manifest without it, and the app refuses to load a plugin that declares none, an unreadable range or another
major, before it downloads the plugin code. `~2.3` pins the minor. `sync` warns about a range this host does not satisfy; the
build itself never blocks on it. `engine` stays as the coarse app-version gate.

## Testing kit

`@keeptrack/plugin-api/testing` re-exports the host's jsdom environment and the standard suites, so tests
never import `@test/*`:

- `setupStandardEnvironment(deps?)`: fresh app environment (settings, event bus, mocked managers with a
  sample catalog). Call in `beforeEach`.
- `setupDefaultHtml()`: rebuild just the default DOM skeleton.
- `standardPluginSuite(Plugin, configKey)`, `standardPluginSmokeSuite(...)`,
  `standardPluginMenuButtonTests(...)`: the lifecycle and drawer-icon tests every built-in plugin runs.
- `websiteInit(plugin)`: boot a minimal engine, init the plugin, and emit the UI lifecycle events.
- `builtInPlugin(id)`: the class of a built-in plugin your plugin depends on, looked up by plugin id, so the test
  can register it without importing host internals: `setupStandardEnvironment([builtInPlugin('SelectSatManager')])`.
  The class is typed `BuiltInPluginClass<K>`, whose instances are typed through `PluginApiMap`; the testing entry never
  names a plugin class. Check the registered plugin with `isPluginLoaded('WatchlistPlugin')` from
  `@keeptrack/plugin-api`, which is `false` when the plugin was left out. Ids available
  (`TestableBuiltInPluginId`): `SelectSatManager`, `WatchlistPlugin` (more on request). Any other id throws a
  `RangeError`. A plugin with a required dependency must register it, or `init()` throws "depends on SelectSatManager".
- `setTestSettings(initial)`: test-only. Sets boot settings a plugin cannot change at runtime (`isEmbedMode`, `offlineMode`,
  `offlineIconBehavior`, and any other `SettingsView` key) on the test environment. Call it after `setupStandardEnvironment()`.

The sample catalog is `getCatalog().objectCache` (two satellites); `getSats()` is empty in the
test environment.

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
| `SatMath.findClosestApproachTime(sat1, sat2, propLength)` | `sat1.findClosestApproach(sat2, startDate, duration, stepSize)`; `duration` and `stepSize` are in seconds, and the result is `{ offset, distance, ric, date }` (the old field `dist` is now `distance`) |
| `SatMath.getAngleBetweenTwoSatellites(sat1, sat2)` | `sat1.angleTo(sat2, date)` (same `{ az, el }` result; it propagates to `date`, the shim used stored positions) |
| `SatMath.getDirection(sat, date)` | `sat.getDirection(date)` (returns `'N'` or `'S'`) |
| `SatMath.getSunDirection(jd)` | `Sun.eci(date)` from `ootk` (takes a `Date`, returns a J2000 `Vector3D` in km) |
| `SatMath.getNodalPrecessionRate(sat)` | `sat.getNodalPrecessionRate()` |
| `StringPad.pad`, `padEmpty`, `trail0` | `String.prototype.padStart` / `padEnd` |
| `keepTrackApi.getUiManager()`, `getMainCamera()`, `getLineManager()` call sites inside built-in plugins | Nothing for community plugins: built-in code moved to `ServiceLocator` internally, and the `keepTrackApi` getters are unchanged |

## Removed in v14 (plugin API 2.0.0)

For later hosts, see the [plugin API 3 migration guide](plugin-api-migration.md#plugin-api-300).

| Removed | Use instead |
| --- | --- |
| `keepTrackApi.analytics` (and `keepTrackApi.analytics.track(event, params)`) | `trackEvent(event, params)` from `@keeptrack/plugin-api` (no-op until telemetry is initialized) |
| `KeepTrackPlugin.singletonValue` | Nothing; the field was never read. Delete it from your plugin |
| Writes to `settingsManager`, `keepTrackApi.getMainCamera()` and `keepTrackApi.getTimeManager()` | The command functions (`updateDisplaySettings`, `setCameraMode`, `jumpToTime`, ...); see "Settings, camera and time" below and the table in [plugin-api-migration.md](plugin-api-migration.md) |
| `SettingsManager`, `TimeManager` (from `@keeptrack/plugin-api`), `Camera`, `ICameraModeDelegate` (from `/rendering`) | `SettingsView`, `TimeView`, `CameraView`; `registerCameraMode(definition)` for a camera mode |
| `applyPersistedSetting(settings, key, value)` | `reloadPersistedSetting(key)` |
| `ColorSchemeManager`, `Earth`, `CelestialBody` (from `/rendering`) | `ColorSchemeService`, the scene commands, `CelestialBodyView`; `registerBodyProvider` and `ProvidedBody` are first-party only (`/internal`) |
| `LineManager` as the `onLineAdded` / `onLinesCleared` payload | `LineOverlayState` (`lines`) |
| `TimeManager.currentEpoch(date)` | `getTleEpochFields(date)` |
| `settingsManager.touchCameraDecayFactor` | `settingsManager.momentumDamping` / `touchMomentumDamping` (the old value was already ignored) |
| `WebGLRenderer.resizePostProcessingTexture()` | Nothing; the renderer reallocates post-processing targets itself |
| `BufferGeometry.lookAt()` | `mat4.lookAt(mesh.geometry.localMvMatrix, eye, center, up)` with `mat4` (and `vec3`) from `@keeptrack/plugin-api/rendering` (experimental). `Mesh` and `CustomMesh` are on that subpath; do not import `gl-matrix` directly |
| `UserProfile` (Pro `user-account/auth`) | `LegacyUserProfile` from `user-account/types` (same fields) |

Still present, no longer tagged as deprecated because they are not API deprecations: `settingsManager.fieldOfViewMax` / `fieldOfViewMin` (in use by the camera), `CatalogEntry.JCAT` (internal marker).

Removed from `@keeptrack/plugin-api` in 2.0.0 (first-party only now, in `@keeptrack/plugin-api/internal`): `PluginRegistry`, `ServiceLocator`, and the `keepTrackApi` members `getPluginByName`, `getPluginList` and `unregisterAllPlugins`. Use `requirePlugin_` / `optionalPlugin_` for other plugins, `getPlugin(id)` / `listPlugins()` to look one up or list them, `keepTrackApi.checkIfLoaded(id)` to test whether one is loaded, and the helpers or `keepTrackApi` getters instead of `ServiceLocator`.

Still deprecated and kept in v14. Each has live callers or saved data that still names it, or is kept so existing plugin code keeps compiling, and has no behaviour-identical replacement, so it is removed in v15 at the earliest. What to use instead:

- `ReportData.body`, `columns`, `isHeaders` (reports plugin): use the structured `table` field of the report definition (see `src/plugins/reports/README.md`). The old fields stay because externally registered reports still build on them.
- `settingsManager.isSatLabelModeOn`: use `settingsManager.satLabelMode`. The old flag is still read from saved settings and URLs.
- `settingsManager.earthPoliticalTextureQuality`: no replacement; the value is ignored (borders are drawn from GeoJSON). It stays so saved settings and URLs that name it keep loading. Stop writing it.
- `settingsManager.hqOceanGlint`: use `oceanQuality` (`'off'`, `'low'` or `'high'`). The old value is ignored.
- `SensorMath.getTearData` and `SensorMath.getTearr`: use `computeTearr(sat, sensor, date)` from `@keeptrack/plugin-api/analysis`. It takes one sensor and does not read the selection; the old methods stay until v15.
- `SatMath.getAngleBetweenSatellitesAndSun(sat1, sat2, sunVec)`: `sat1.sunAngleTo(sat2, sunPosition, date)` from `ootk`. It propagates to `date`; the old method used the stored positions, so results differ slightly. The old method stays until v15.
- `DetailedSensor` legacy FOV bounds (`checkFovBoundsLegacy_`, a private method): call `sensor.isRaeInFov(az, el, rng)`.
- `sensorGroups` (`@keeptrack/plugin-api/catalog`): `await fetchSensorGroups()` from the same subpath. It loads the current list from the KeepTrack API and falls back to the built-in list when the API returns none. The const stays until v15.
- `PersistenceManager.storage`: use `getItem`, `saveItem` and `removeItem`; a synced key read through the getter returns the guest's value.
- `PersistenceManager.validateStorage()`: remove the call; it does nothing since v14. Nothing in KeepTrack calls it; it stays only so plugin code that still calls it keeps compiling.
- Breakup `incVariation`, `rascVariation`, `meanmoVariation`: use `radialDeltaV`, `inTrackDeltaV` and `crossTrackDeltaV` (with `frame` and `model`). The old fields are only read from saved scenarios.

## Events plugins emit, payloads and host globals

- `EventBus.emit` and `emitAsync` accept only the events in `PLUGIN_EMITTABLE_EVENTS` (the notifications plugins raise for each other: `celestialBodySelected`, `commandPaletteAction`, `earthLookApplied`, `onFovPredictionReady`, `screenshotComposite`, `settingsChanged`, `shareAction`; a plugin presses its own bottom icon with `getUiManager().bottomIconPress({ id })`, `bottomMenuClick` is raised by the host only, `switchCameraMode(type)` raises `cameraTypeChanged` and `notifyObjectFilterChanged()` raises `filterChanged`). Settings loading, remote-settings and preference events, the info-box init events, `updateDateTime`, `settingsMenuRefresh` and `onWatchlistUpdated` are raised by the host. Every other event is raised by the host; emitting one throws `PluginApiHostEventError` (a rejected promise for `emitAsync`).
- `userLogin` and `userAccountChange` hand listeners an `AccountUserInfo` (a frozen `{ isSignedIn: true }`, or `null`), never the sign-in session user. It carries no user id and no email.
- Usage events are not emitted by a plugin. `this.scope_.reportAction(subject?)` and `this.scope_.reportFormSubmitted()` raise `pluginActionUsed` and `pluginFormSubmitted` with the plugin's own id, taken from its scope; a plugin cannot report for another plugin.
- `colorSchemeChanged` hands listeners a frozen `{ id, name }`; `scenarioBoundsChanged` and `scenarioUpdated` carry no payload (read the scenario through `ScenarioView`).
- Per-frame exceptions: payload objects of per-frame and selection events (`selectSatData`, `updateLoop`, `endOfDraw`, `highPerformanceRender`, `orbitPathUpdated`, `screenshotComposite`'s canvas context) stay live host objects: copying or freezing them every frame costs allocation in the draw loop, and plugins read them while the host updates them. Treat them as read-only.
- Plugin code must not read `window.keepTrack`, `globalThis.keepTrack` or `window.settingsManager` (also through `self`, `top`, `parent`, bracket access or a cast). `scripts/check-plugin-api-boundary.mjs` and the community plugin scanner fail on it.
- `window.keepTrack` and `window.settingsManager` stay in production builds. They exist for the app's own tooling and for console debugging. They are unsupported and outside the plugin API: no stability promise, and they may change or disappear in any release. Plugins must not use them; the repository's boundary gate rejects plugin code that does.
- A community plugin whose `pluginApi` range has a different major than `PLUGIN_API_VERSION` is not loaded; the console and a notice name it.

## Reaching another plugin: capabilities

A plugin never receives another plugin's instance. It asks the registry for a capability, a frozen object of validated
commands and read-only views that the owning plugin provides while it is loaded:

```ts
import { getCapability } from '@keeptrack/plugin-api';

// consumer: absent until the owning plugin has loaded
const watchlist = getCapability('watchlist');

watchlist?.addSat(25544); // RangeError for an id that is not a non-negative integer
watchlist?.removeSat(25544);
watchlist?.hasSat(25544); // false
watchlist?.getSatelliteIds(); // a new frozen array

// owner (first-party plugin): this.scope_.provideCapability('watchlist', { addSat: (id) => this.add_(id) });
```

`getCapability(key)` returns `undefined` until the owner has loaded, so a consumer treats absence as "feature not
installed". `getCapabilityEntries(key)` lists every provider. Host keys are declared once with the one plugin that may provide them (`CAPABILITY_KEY_TABLE`); host keys are the closed set of `PluginCapabilityKey` names. A community plugin registers only keys of the form `<its own plugin id>/<name>` (`this.scope_.provideCapability('my-plugin/stats', provider)`; the host checks the prefix against the registering plugin's verified id) and reads another plugin's with `getCommunityCapability('other-plugin/stats')`. A second registration of a key throws. The provider is deep-frozen,
and once its owner is destroyed the key is absent and a reference a consumer kept throws `PluginApiUnavailableError`. The returned
handle removes the registration. The `account` capability offers only `isSignedIn` and `openLogin()`; it has no user id, name or
organisation, and the settings view has no `apiKey`.
A login-gated plugin whose gate is closed offers nothing through `commandPalette`, `settingsContributions`, `statusBarItems` or
`scenarioState` (empty lists, `{}` for `capture`, a no-op `restore` that adds a warning). What they return is a frozen copy whose
functions check the gate again when called; `scenarioState.capture` and `restore` pass structured clones, and `restore` rejects
state that is not a plain object. `isLoginRequired` on a plugin is read-only: the host sets it. Built in:

- derived from a loaded plugin (no owner code needed): `menu` (open, close, icon element id), `statusBarItems`,
  `settingsContributions`, `commandPalette`, `keyboardShortcuts`, `scenarioState`;
- provided by first-party plugins: `account`, `customSensors`, `savedSearches`, `favorites`, `selection`, `watchlist`,
  `batchReports`, `burnHistory`, `theme`, `statusBar`, `persona`, `missiles`, `setScreening`, `workspace`, `sensorFov`, `stars`,
  `launchFeed`, `noticeFeed`, `reentryFeed`, `closeApproachFeed`.

`PluginApiMap` and `PluginId` (typed `requirePlugin_` between first-party plugins) are not part of the public entry; they live
on `@keeptrack/plugin-api/internal`. The app globals (`window.keepTrack`, `window.settingsManager`) are typed only for
the host (`src/global.d.ts`); a plugin project does not see them. The scaffold `tsconfig.json` maps each public
specifier to the declarations `npm run build` emits under `build/plugin-api-declarations`.
