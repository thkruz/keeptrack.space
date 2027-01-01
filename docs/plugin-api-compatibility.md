# Plugin API compatibility (plugin API 3.1.0)

This page says which parts of KeepTrack a community plugin can rely on across releases, which parts may change in a
minor release, and which parts are not a contract at all. It applies to plugins in `src/plugins-external/` that
declare a `pluginApi` range in `keeptrack-plugin.json`. For how to write a plugin, see
[plugin-api.md](plugin-api.md).

## What the boundary is, and what it is not

The TypeScript types and the import policy (`npm run plugin -- doctor`, the Biome rule for `src/plugins-external/`)
are a compatibility boundary and a tooling check. They tell you what will keep working when KeepTrack changes.

They are not runtime security. A plugin runs in the page with the same privileges as KeepTrack itself: it can reach
the DOM, `window`, local storage, network requests and every object the app holds, whether or not the types show it.
Only install plugins you trust.

## Version rules

`PLUGIN_API_VERSION` follows semantic versioning for the stable contract below:

- A **major** version removes, renames or changes something in the stable contract.
- A **minor** version adds to it, or changes something marked experimental.
- A **patch** version fixes behaviour without changing the contract.

`scripts/plugin/__tests__/public-api-contract.test.ts` compares every export name and kind of the public entry points
with `src/plugin-api/__tests__/api-surface.snapshot.txt`; a changed snapshot in a pull request is a contract change and
needs a version bump under these rules.

### Version, stability per entry point and the checks that enforce them

The host publishes `PLUGIN_API_VERSION` (`3.1.0`) from `@keeptrack/plugin-api`. Declare the supported range in
`keeptrack-plugin.json` with `"pluginApi": "^3.0.0"`. The plugin CLI checks compatibility at installation and update. A community plugin must declare a compatible range to load.

| Entry point | Stability |
| --- | --- |
| `@keeptrack/plugin-api` | Stable. Semver as above. |
| `@keeptrack/plugin-api/analysis`, `/catalog`, `/storage` | Stable. Semver as above. |
| `@keeptrack/plugin-api/rendering` | The service types (`DotsService`, `OrbitService`, `LineService`, `ColorSchemeService`, `RendererService`, `*View`) and the owned math types are stable. The drawing handles and celestial-body registration helpers are EXPERIMENTAL and may change in a minor release. |
| `@keeptrack/plugin-api/three`, `/three-fx`, and `three/webgpu`, `three/tsl` | EXPERIMENTAL. They follow the renderer and the three.js version of the app, and may change in a minor release. |
| `@keeptrack/plugin-api/worker` | Stable. For code that runs inside a worker script; do not import the main entry there. |
| `@keeptrack/plugin-api/testing` | Stable for plugin unit tests. Do not import it from plugin runtime code. |
| `ootk` | The astrodynamics package, versioned by its own releases. |
| `@keeptrack/plugin-api/internal` | First-party only. Not supported for community plugins and may change in any release, including a patch, without a version bump. The import policy rejects it outside built-in plugins. |

Browser globals (`window.keepTrackApi`, `window.settingsManager`, `window.KeepTrack` and anything else the app puts
on `window` or `globalThis`) are not part of the plugin API. They can change or disappear in any release.

`window.keepTrack` and `window.settingsManager` stay in production builds for the app's own tooling and for console
debugging. They carry no stability promise and may change in any release. Plugins must not use them, and the
repository's gate (`scripts/check-plugin-api-boundary.mjs`) rejects plugin code that does.

Two checks enforce the version rules for the stable entry points:

- `scripts/plugin/__tests__/public-api-contract.test.ts` records every export name and kind.
- `scripts/plugin/__tests__/public-api-signatures.test.ts` records the full signature of every export and of the public
  members of exported classes and object types in `src/plugin-api/__tests__/api-signatures.snapshot.txt`. A test
  failure means a signature changed. Regenerate with
  `npx vitest run scripts/plugin/__tests__/public-api-signatures.test.ts -u` and review the diff. Removing or
  changing an export needs a major version and a row in [plugin-api-migration.md](plugin-api-migration.md); adding an
  export, or an optional parameter or field, needs a minor version.

The example plugin in `docs/examples/plugin-api-tour` compiles against emitted declaration files of the stable entry
points only (`scripts/plugin/__tests__/facade-declaration-compile.test.ts`).

### Changes for 3.2.0

`SettingsView` and `updateCameraSettings` have `isSmoothCameraTransitions`. An app can turn it off for people who ask for
less motion.

### Changes for 3.1.0

`SensorNetworks` (from `@keeptrack/plugin-api/catalog`) reads, saves and removes the user's own sensor networks.
`getSensors().selectedNetworkId` is the id of the one that is selected, or `null`.

### Changes for 3.0.0

Camera moves: `moveCamera`, `whenCameraArrives` and `finishCameraMove` are new. The view no longer turns with Earth's rotation
while it is centered on another body.

The root `glsl` tag and the rendering subpath’s shader generators and snippets were removed. See the [migration guide](plugin-api-migration.md#plugin-api-300).

### Decisions for 2.0.0 (2026-12-16)

2.0.0 has not shipped yet, so these changes are made before it ships rather than as a later major version:

- Host code (app, engine, web workers, the facade) never imports a plugin implementation; see the composition rules in
  [plugin-api.md](plugin-api.md#composition-rules-decided-2026-12-16). The gate fails on a new edge.
- `@keeptrack/plugin-api/worker` is a stable, additive subpath for code that runs in a Web Worker. It exports pure
  functions, classes and types only; a test pins its import graph (no DOM, ServiceLocator or plugin class).
- Catalog changes, colour schemes, main-view capture, held-key release and the current language become public read-only
  views and command functions. Earth shader, cloud and graphics timing hooks stay first-party commands in
  `@keeptrack/plugin-api/internal`.
- Pro `shared/` and the Pro-extends-OSS pairs are a permanent rule with an exact allow-list checked by the gate. OSS
  plugins share helpers through `src/plugins/shared/` or a plugin's `public-api.ts` index; there are no OSS-to-OSS pairs.
- Deprecated APIs get a replacement before 2.0.0 ships: `fetchSensorGroups` on `/catalog` and `computeTearr` on
  `/analysis`. `CatalogManager.starName2Id` is removed (the camera keeps an internal lookup).
- Raw manager classes and instances move off the public surface (type-only or `/internal`) before 2.0.0 ships.
- `EventBusEvent.userPreferencesApplied` is removed: account settings sync per storage key, and an account sync that
  changes keys raises `EventBusEvent.remoteSettingsApplied` with the changed keys instead (see
  [plugin-api-migration.md](plugin-api-migration.md)). `AccountKvEntry` gains an optional `seeded` flag for entries a
  provider builds from an older whole-snapshot format. A seeded entry only fills a key that has no local value (a
  local value or a local removal always wins), it is never uploaded itself, and it does not count as an account
  change for edits held before the first merge. Providers that set the flag for per-key writes lose those values to
  any local value, so set it only for values that cannot tell a chosen setting from a default.
- `EventBusEvent.remoteSettingsApplied` is also raised when an account session ends (sign-out, or a session found
  expired): the account's synced keys return to the guest values from before sign-in, and the event lists the keys
  that changed. A plugin that re-reads a key on this event still sees the new value, but it must move to an applier
  (below) to restore the default when the profile now shown never stored the key. The persistence manager raises
  the event itself, in the same task that swaps the values, for every profile switch, account sync and change made in
  another tab. Saves of synced keys made by listeners while the event runs are ignored (the stored value is already
  the truth), and saving a key's default where nothing is stored writes nothing, so a default is never uploaded as a
  choice. On a profile switch an applier is first called with `null`, then with the stored value, so a value it cannot
  read leaves the default in place.
- Synced keys are stored per profile: the guest keeps the plain key names, each signed-in account keeps its own copy
  under an account prefix, and `localStorage` must not be read directly for a synced key. `StorageKey.SYNC_ACCOUNT_IDS`
  is removed (the profile store replaces it), and `PersistenceManager.validateStorage()` no longer wipes storage on a
  version change; it is kept as a no-op, marked deprecated, so plugin code that still calls it keeps compiling (nothing in KeepTrack calls it).
- `PersistenceManager.storage` is deprecated. It still returns the browser's local storage, which holds the guest's values
  under their plain names; a signed-in device keeps the account's values under other names, so reading a synced key
  through it returns the wrong value. Read and write through `getItem`, `saveItem` and `removeItem`.
- `PersistenceManager.readStoredItem(key)` is new: it returns the value storage holds for a key in the profile shown, read
  past the in-memory copy. A write that storage refuses (full or disabled) is logged and not kept in memory either, so
  `getItem` never returns a value that is not stored; a plugin that removes another copy of some data after a save reads
  the saved value back with `readStoredItem` first.
- `PersistenceManager.isAccountProfileApplied()` is new: true while the values shown belong to a signed-in account, false
  for the guest.
- `PersistenceManager.completeStartup()` is new and host-only: KeepTrack calls it at the end of start-up, before
  `onKeepTrackReady`. It is not part of the plugin API (the persistence view plugins receive does not expose it). A value another tab switched while this tab started is announced again
  then, so an applier a plugin registers late in start-up still receives it before the first save.
- `registerAccountKeyApplier(key, applier)` on `/storage` is the way a plugin applies a synced key to the running app.
  The applier receives the stored value, or `null` when the profile now shown never stored the key; `null` means
  "restore the default", so a profile switch leaves no value of the previous profile behind. Appliers run on every
  profile switch and every account sync that changes the key, and never for device-scoped keys. A function returned
  from an applier runs once after the whole batch (for example one menu re-render). The optional third argument `part`
  names an extra applier for the same key (another plugin's side effect, such as a redraw); the main applier is the
  one registered without `part`, it runs first, and registering the same key and `part` again replaces the earlier one. Plugins that listened to
  `remoteSettingsApplied` and read the key themselves must move to an applier, because a listener cannot tell "restore
  the default" from "nothing changed". Also added: `getAccountSettingKeys()` and an optional `raw` argument on
  `reloadPersistedSetting(key, raw)` (`null` restores the default), and `refreshDisplayTimeZone()` on `/catalog`
  (re-reads the stored zone and notifies listeners without writing it).
- Account-synced keys, profiles, appliers and the events that report them are described in
  [plugin-api-migration.md](plugin-api-migration.md#account-synced-keys-profiles-appliers-and-events). Sign-out switches the open page to the guest values
  live; `AccountSyncProvider.push` receives changed keys only, and nothing is pushed before the first pull has been committed.
- `AccountSyncProvider.notifyUploadFailed(error)` is a new optional member: the persistence manager calls it when the
  download that comes before an upload of a list or map key fails, so the upload never starts. Treat it as a failed
  `push`. The bundled provider shows one notice for both, at most once every 60 seconds while uploads keep failing,
  and none while the browser is offline.

## 1. Stable public contract

You can rely on these for every 2.x release.

### Entry points

| Import | Contents |
| --- | --- |
| `@keeptrack/plugin-api` | The main facade: plugin base classes, capability types, events, helpers, `keepTrackApi`, `settingsManager`, DOM and file helpers, locales, `PluginApiMap` and `PluginId`, `PLUGIN_API_VERSION` |
| `@keeptrack/plugin-api/storage` | `PersistenceManager`, `StorageKey`, account sync types |
| `@keeptrack/plugin-api/catalog` | Catalog objects and data |
| `@keeptrack/plugin-api/analysis` | Orbital maths, sensor passes and conjunction analysis |
| `@keeptrack/plugin-api/rendering` | Rendering classes, shaders and buffers |
| `@keeptrack/plugin-api/worker` | Worker-side helpers: pass and conjunction maths, `jday`, `DetailedSensor` |
| `@keeptrack/plugin-api/testing` | The unit-test kit (tests only), including `setTestSettings(initial)` and `builtInPlugin(id)` (lookup by plugin id, typed `BuiltInPluginClass<K>`) for registering a built-in dependency |
| `ootk` | The public astrodynamics package |

Every named export of these entry points is part of the contract, with the exceptions listed under "Experimental"
and "Unsupported" below. The export groups are described in [plugin-api.md](plugin-api.md) ("What is exported").

`@keeptrack/plugin-api` no longer exports `PluginRegistry` or `ServiceLocator`, and its `keepTrackApi` no longer
includes `getPluginByName`, `getPluginList` or `unregisterAllPlugins`. See "Unsupported implementation details".

### `keepTrackApi`

These members of `keepTrackApi` are stable:

- `toast(text, type, isLong?, action?)`
- Event bus shortcuts: `on`, `once`, `emit`, `emitAsync`, `unregister`. `events` and `methods` are first-party only
  (`HostEventBus` on `/internal`)
- `isPluginLoaded(id)` and `checkIfLoaded(id)` (true when a plugin with that id is
  loaded)
- File helpers: `saveCsv`, `saveXlsx`, `saveVariable`, `saveText`, `copyTsvToClipboard`
- STK `.e` writer: `formatStkEphemeris`, `formatStkEpoch`, `StkEphemerisRow`, `StkEphemerisExportOptions` (Stable, 2.0.0)
- The manager getters listed in the next section

`keepTrackApi` is a frozen object with no prototype, built from that fixed list; any other name reads as `undefined`.
`isAppInitialized()` and `isAppReady()` report the boot state (they replace `currentKeepTrack`, now first-party only).
The public `EventBus.getInstance()` has `on`, `once`, `unregister`, `emit`, `emitAsync` and `isSubscribed` only.

### Manager operations you may rely on

The getters return the app's own manager objects, except `getMainCamera()` and `getTimeManager()`, which return the
read-only views `CameraView` and `TimeView` (same objects as `getCamera()` and `getTime()`). Only the members in this
table are part of the contract. Every
other member of these objects is an implementation detail (see section 3). Where a helper exists in
`@keeptrack/plugin-api` (`getSimTime`, `jumpToTime`, `getSensor`, `getSelectedSat`, `selectSat`, `getSatByNorad`,
`toast`), prefer it.

| Getter | Supported members |
| --- | --- |
| `getUiManager()` | `UiService` (wrapped, stable 2.0.0): `toast`, `dismissAllToasts`, `doSearch`, `hideSideMenus`, `bottomIconPress`, `updateNextPassOverlay`, `searchManager` (`SearchService`: `isResultsOpen`, `getCurrentSearch`, `doSearch`, `hideResults`, `closeSearch`) |
| `getSoundManager()` | `SoundService \| null` (wrapped, stable 2.0.0): `play(soundName)`, `toggleMute()`; null when sound is not built |
| `getHoverManager()` | `HoverService` (wrapped, stable 2.0.0): `hoveringSat`, `getHoverId()` |
| `getDotsManager()`, `getOrbitManager()`, `getLineManager()`, `getColorSchemeManager()`, `getRenderer()` | `DotsService`, `OrbitService`, `LineService`, `ColorSchemeService`, `RendererService` (live reference typed as the service, stable member list 2.0.0) |
| `getTimeManager()` / `getTime()` | every member of `TimeView`; all are read-only (`simulationTimeObj` is a copy). Change time with `jumpToTime`, `setTimeRate`, `pauseTime`, `resumeTime`, `setResumeRate` |
| `getCatalog()` | `CatalogView`, read-only: `getObject(id)`, `getSat(id)`, `getSats()`, `getMissile(id)`, `sccNum2Id(norad)`, `sccNum2Sat(norad)`, `id2satnum(id)`, `calcSatrec(sat)`, `objectCache`, `numSatellites`, `numObjects`, `orbitalSats`, `missileSats`, `sccIndex`, `launchSites`, `sensorMarkerArray`, `getLinkConstellationIds(name)`, `isLaunchSiteManagerLoaded`, `isSensorManagerLoaded`. Available from 2.0 (replaces `getCatalogManager()`). Writes: the catalog commands, `sendSatEdit`, `sendNewMissile`, `sendSunlightViewToggle`, constant `ANALYST_START_ID` |
| `getSensors()` | `SensorView`, read-only: `currentSensors`, `secondarySensors`, `stfSensors` (frozen copies), `sensorTitle`, `whichRadar`, `isSensorSelected()`, `getSensor()`, `getSensorList(name)`, `getSensorByObjName(name)`, `getAllActiveSensors()`, `getAllSensors()`, `calculateSensorPos(date)`. Available from 2.0 (replaces `getSensorManager()`). Commands: `selectSensor`, `setSelectedSensors`, `clearSelectedSensors`, `addSecondarySensor`, `clearSecondarySensors`, `removeSelectedSensor`, `addStfSensor`, `removeStfSensor`, `clearStfSensors`, `loadSensorJson`, `updateSensorUiStyling` |
| `getGroups()` | `GroupsView`, read-only: `groupList` (frozen copy), `selectedGroup` (`ObjectGroupView`: `ids`, `isOverlayHidden`, `hasObject(id)`). Available from 2.0 (replaces `getGroupsManager()`). Commands: `createGroup`, `selectGroup`, `clearGroupSelection`, `filterGroupIds`, `setGroupOverlayHidden` |
| `getInput()` | `InputView`, read-only: `mouse` (frozen snapshot of `latLon` and `dragPosition`). Available from 2.0 (replaces `getInputManager()`). `getEarthScreenPoint(x, y)` replaces `InputManager.getEarthScreenPoint` |
| URL and advice | `getShareUrl(isMaxData, isIncludeTime)`, `registerShareParamProvider(fn)` (returns a `Disposable`), `getUrlParams()`, `showContextHelp()`. Available from 2.0 (replace `UrlManager` and `adviceManagerInstance`) |
| Search results | `showSearchResults(ids)` fills the result rows without touching the search text. Available from 2.0 |
| `getMainCamera()` / `getCamera()` | every member of `CameraView`; all are read-only. Change the camera with `setCameraMode`, `setCameraZoom`, `setCameraOrientation`, `lookAtLatLon`, `setCameraAutoRotate` and the other camera commands |

`getScene()` returns `SceneService` (Stable 2.0.0): `sun` (`SunView`: `eci`, `position`, `getEci(date)`),
`averageDrawTime`, `worldShift`, `getBody(id)` (`CelestialBodyView`) and `getDeepSpaceSatelliteIds()`. The scene
commands `setBodyOrbitPathVisible`, `showMoonOrbitAroundEarth`, `useHighestQualityBodyTexture`, `setBodyDotSize`,
`setSearchBoxSize`, `setCovarianceBubbleRadii`, `setFovCone`, `setFovFrustum`, `findFovMesh`, `listFovMeshes`,
`removeFovMesh`, `clearFovMeshes` and `setDefaultFovConeOptions` are stable from 2.0.0. `Scene`, `ConeMesh` and
`FrustumMesh` left `@keeptrack/plugin-api/rendering`. The wasm loaders (`loadSgp4Wasm`, `loadSgp4XpWasm`, `isWasmPropagatorActive`) are
experimental too. `getSensorMath`, `getSatLabelManager`, `getMeshManager` and `getViewportManager` are gone from
`keepTrackApi` in 2.0 (no plugin used them). Removing a member from a service is a breaking change; adding one is not.

### Settings, camera and time (2.0.0)

- `settingsManager` (also exported as `settings`) is a read-only view (`SettingsView`): nested objects are read-only,
  `Set`, `Map` and `Date` values are copies. Every change goes through a command: `updateDisplaySettings`,
  `updateGraphicsSettings`, `updateSearchSettings`, `updateCameraSettings`, `updateObserverSettings`,
  `updateBehaviorSettings`, `updateFilterSettings`, `updateObjectColors`, `updateObjectSizeSettings`. Each validates
  the patch, throws `RangeError` on a bad value and emits `settingsUpdated`.
- `updateSetting(key, value)` takes only the closed key list `UpdatableSettingKey` (check a string with `isUpdatableSettingKey`), for controls whose key is chosen
  at runtime (a settings table, a toggle row). It routes to the group command that owns the key. Any other key throws.
- The `SettingsManager`, `Camera` and `TimeManager` classes are not exported from any public subpath. `/rendering`
  exports `ViewportManager.getInstance()` typed as `ViewportControl`; its panes do not carry a camera.
- `npm run typecheck` checks this contract (`test/type-tests/plugin-api/read-only-managers.ts`). The boundary gate
  (`node scripts/check-plugin-api-boundary.mjs`) rejects deep imports of the manager modules, and plugin code that
  uses the `settingsManager` global instead of importing it from `@keeptrack/plugin-api`.

### Commands added for 2.0.0

Availability and errors for each function are in
[plugin-api.md](plugin-api.md#catalog-colour-scheme-capture-and-readout-commands).

| Function or type | Subpath | Stability |
| --- | --- | --- |
| `getNextAnalystSlot`, `addAnalystObject`, `replaceCatalogObject`, `seedCatalogPositions`, `setDotPosition`, `setDotSensorFrame`, `replaceActiveSensors`, `notifyCatalogChanged`, `applySatelliteTle`, `ApplySatelliteTleResult`, `listAnalystSats`, `classifyAnalystSat`, `releaseAnalystSlots`, `clearAnalystSats`, `BREAKUP_PIECE_NAME_PREFIX`, `AnalystSatKind`, `replaceStaticObjects`, `exportCatalog`, `PluginApiUnavailableError` | `@keeptrack/plugin-api` | Stable (2.0.0) |
| `registerColorScheme`, `applyColorScheme`, `setGroupColoring`, `setColorThemeEntry`, `setObjectTypeFlag`, `refreshColors`, `hideTransparentObjects` | `@keeptrack/plugin-api` | Stable (2.0.0) |
| `prepareMainViewCapture` and the `MainViewCapture` handle | `@keeptrack/plugin-api` | Stable (2.0.0) |
| `getCurrentTearr`, `setCurrentTearr` | `@keeptrack/plugin-api` | Stable (2.0.0) |
| `computeTearr` | `@keeptrack/plugin-api/analysis` | Stable (2.0.0); the `TearrData` fields it fills are `objName`, `time`, `az`, `el`, `rng`, `inView`, `lat`, `lon`, `alt` |
| `fetchSensorGroups` | `@keeptrack/plugin-api/catalog` | Stable (2.0.0) |
| `DotsService`, `OrbitService` (type-only) | `@keeptrack/plugin-api/rendering` | Stable member list (2.0.0). Removing a member is a breaking change; adding one is not |
| `UiService`, `SearchService` (type-only) | `@keeptrack/plugin-api` | Stable member list (2.0.0) |
| `SoundService`, `HoverService`, `LineService`, `ColorSchemeService`, `RendererService` (type-only) | `@keeptrack/plugin-api/rendering` | Stable member list (2.0.0) |
| `OrbitService.setEcfOrbitCount(count)` | `keepTrackApi.getOrbitManager()` | Stable (2.0.0) |
| `startPluginWorker(scope, script, options?)`, `PluginWorker`, `PluginWorkerOptions`, `PluginWorkerError`, `isPluginWorkerAvailable()` | `@keeptrack/plugin-api` | Stable (2.0.0). Same-origin or `blob:` scripts only; `PluginApiUnavailableError` without `Worker` or after the scope is disposed |
| Analysis worker protocols (`AzRangeMsgType`, `BpWorkerMsgType`, `CoWorkerMsgType`, `DsWorkerMsgType`, `FovPredMsgType`, their `*OutMsgType` enums and message types) | `@keeptrack/plugin-api/internal`, types only, first-party worker drivers (the type-only worker protocol rule, no row) | Not public. The worker scripts keep their message layout private to the app build |
| `WebWorkerThreadManager`, the five app analysis thread managers, `adviceManagerInstance` | Removed from `@keeptrack/plugin-api/internal` (2.0.0) | Use `startPluginWorker`; the app starts the help panel |
| `getHostRenderer()` | `@keeptrack/plugin-api/internal` | Unsupported for community plugins: first-party render passes only |
| Earth, cloud, scenery, texture and swath commands | `@keeptrack/plugin-api/internal` | Unsupported for community plugins: first-party only, may change in any release |
### Screenshot hook queries (2.0.0, stable)

`isScreenshotCanvasResizing()` and `isSquareScreenshotRequested()` report whether any `altCanvasResize` or
`screenshotShouldCropSquare` listener answers true. They replace `HostEventBus.getInstance().methods.altCanvasResize()`
and `.screenshotShouldCropSquare()`, which were first-party only (`/internal`).

### Event bus subscription check (2.0.0, stable)

`EventBus.getInstance().isSubscribed(event, cb)` is true while `cb` (the reference passed to `on`) is subscribed to
`event`. It reads the live listener table, so it is false after the host clears listeners. It never throws. It can only test a function reference the caller already holds, so it cannot list or probe other plugins' or the host's listeners. It replaces
reading `HostEventBus.getInstance().events` (first-party only).

### Account session commands (host-only)

`setLoginGateBypass` and `setAccountApiKey` are not part of the plugin contract. They are first-party host commands on
`@keeptrack/plugin-api/internal` (kind `account-host` in `biome-plugins/first-party-plugin-api-exceptions.json`): a
public command would let any third-party plugin switch off the login gate or replace the account API key. A public
import of either fails `scripts/check-plugin-api-boundary.mjs` (`host-only-public-import`) and the surface test.

### Search, drawer and language commands (2.0.0, stable)

- Search: `runSearch(query, { showResults? })`, `searchForIds(ids)`, `searchStringForIds(ids)`, `clearSearch()`,
  `highlightSearchGroup(query)` and `releaseSearchGroupHighlight()`, `getSearchResultIds()`, and
  `addSearchAliasSource(source)` (returns a `Disposable`). Commands return `false` and do nothing when the search UI
  is not up yet; they never throw. `searchStringForIds` returns `''` without a loaded catalog.
- Search entries (3.0.0): `addSearchEntrySource(source)` (returns a `Disposable`) adds entries that are not catalog
  objects, and `refreshSearchResults()` runs the open search again when they changed.
- Worlds (3.0.0): `listWorlds()` and `goToWorld(id)`. The list is empty and `goToWorld` says `unavailable` without the
  Planets menu.
- Drawer: `getDrawerItems()`, `getRecentDrawerItems()`, `recordRecentDrawerItem(id)`, `getDrawerItemPluginId(el)`,
  `refreshDrawerItemState(el)`, `DRAWER_PLUGIN_ITEM_SELECTOR`, and `openDrawer()`, `closeDrawer()`,
  `setDrawerDefaultOpenGroups(keys)` (each returns `false` without the drawer).
- Input and legends: `releaseHeldKeys()` (no-op without a keyboard), `registerColorSchemeLegend(legend)` (returns a
  `Disposable`) and `refreshColorSchemeLegend()`. `UiService` types a toast-only UI dependency.
- Language: `getLanguage()` (never empty), `onLanguageChange(listener)` (returns a `Disposable`) and
  `setLanguage(code)`, which rejects with `RangeError` for a code outside `SUPPORTED_LOCALES` and emits
  `languageChanged`. The `i18next` export is deprecated and leaves the public entry before 2.0.0 ships.

### Other plugins

- Plugin ids are stable strings, independent of class names. Declare them in `dependencies_` or
  `optionalDependencies_` and look them up with `this.requirePlugin_('Id')` or `this.optionalPlugin_('Id')`.
- `PluginApiMap` and `PluginId` are not part of `@keeptrack/plugin-api` since 2.0: first-party plugins use them through
  `@keeptrack/plugin-api/internal`. A community plugin does not get other plugins' instances; it calls
  `getCapability('selection')`, `getCapability('watchlist')` and the other keys listed in `docs/plugin-api.md`, which return
  frozen objects of validated commands and read-only views, or `undefined` when the owning plugin is not loaded.
- To offer something to other community plugins, call `this.scope_.provideCapability('<your-id>/<name>', provider)`; the key must
  start with your own plugin id and a slash, and the owner is your own scope (there is no owner argument). Host keys such as
  `account` or `selection` can be provided only by the first-party plugin that owns them. Read another community plugin's
  capability with `getCommunityCapability('<their-id>/<name>')`; it returns `undefined` when that plugin is not loaded. The
  `plugin-api-tour` example registers and reads one.

### Manifest fields

`keeptrack-plugin.json` fields: `formatVersion`, `name`, `version`, `description`, `author`, `repository`,
`engine`, `pluginApi`, `plugins`, `localesDir`, `workers`, `runtime`. Required: `formatVersion`, `name`, `version`,
`engine`, `plugins`. The schema is `schemas/keeptrack-plugin.schema.json`.

### Base-class hooks

On `KeepTrackPlugin` (and `TopMenuPlugin`):

- Identity and wiring: `id`, `dependencies_`, `optionalDependencies_`, `menuMode`, `init()`, `addHtml()`, `addJs()`,
  `requirePlugin_()`, `optionalPlugin_()`.
- Capability methods a plugin implements: `getBottomIconConfig()`, `onBottomIconClick()`, `onBottomIconDeselect()`,
  `getSideMenuConfig()`, `onSideMenuOpen()`, `getSecondaryMenuConfig()`, `onSecondaryMenuOpen()`,
  `onSecondaryMenuClose()`, `getContextMenuConfig()`, `onContextMenuAction()`, `onContextMenuOpen()`,
  `getHelpConfig()`, `onFormSubmit()`, `onDownload()`, `getKeyboardShortcuts()`, `getCommandPaletteCommands()`,
  `getStatusBarItems()`, `getSettingsContribution()`, `getSettingsContributions()`.
- `onBottomIconClick()` runs only through the `bottomIconCallback` field. Keep the bridge the scaffold writes,
  `bottomIconCallback = (): void => { this.onBottomIconClick(); };`; without it the menu opens but your click code
  never runs.
- Icon state: `showBottomIcon()`, `hideBottomIcon()`, `setBottomIconToSelected()`, `setBottomIconToUnselected()`,
  `setBottomIconToEnabled()`, `setBottomIconToDisabled()` (both overridable), `shakeBottomIcon()`, `getDisabledReason()`,
  `bottomMenuClicked()` (open or close the menu as a click would; the scaffold's command palette entry calls it),
  the read-only `isMenuButtonActive` and `bottomIconElementName`, and the `iconPlacement`, `utilityGroup`,
  `bottomIconOrder` fields.
- Sensor gating: set `isRequireSensorSelected = true` to keep the icon disabled until a sensor is chosen, and call
  `verifySensorSelected(isMakeToast?)` before work that needs one.

### Other stable parts

- Event names in `EventBusEvent` and their payload types in `EngineEventMap`.
- `StorageKey` string values (they are the names of users' saved data).
- Your own namespace in `settingsManager.plugins[configKey]`, `createPluginStorage(configKey)` and
  `plugins.<configKey>.*` locale keys.

## 2. Experimental

These are available to community plugins but may change in a minor release. Pin a KeepTrack version if you depend on
them.

- `@keeptrack/plugin-api/rendering`: line handles and the line classes the host draws (`SurfaceLine`, `SatToRefLine`,
  `RefToRefLine`, `SensorToSatLine` and the other `instanceof` targets, `LineColors`), camera and viewport types. No
  export gives a plugin a WebGL context, a mesh, a buffer or the line manager; the host draws only its own line classes
  (`LineManager.add` refuses a subclass or a replaced `draw`). Built-in plugins that need real GL use the
  `/internal` graphics-hook entries.
  Celestial bodies are added with `registerPlanetSystem`; `registerBodyProvider` and `registerDustField` are first-party only (`/internal`). The scene-graph base class
  (`CelestialBody`), `Earth` and `ColorSchemeManager` are not exported (2.0.0): use `CelestialBodyView`, the scene
  commands and `ColorSchemeService`. No export of any supported subpath reaches a manager or scene-graph class; the
  type-reach test in `scripts/plugin/__tests__/facade-type-reach.test.ts` fails the build if one does.
- The members of built-in plugins returned by `requirePlugin_` and `optionalPlugin_`. The id is stable; the class it
  returns tracks the plugin's code. Use the helpers in `@keeptrack/plugin-api` where one exists.
- The manager getters without a supported-member row above, and every member of the listed managers that is not in
  its row.
- `settingsManager` fields outside your own `plugins[configKey]` entry: read them, but expect names and defaults to
  change.

## 3. Unsupported implementation details

These are reachable at runtime, but they are not part of the contract and can change or disappear in any release,
including a patch:

- `ServiceLocator`, `PluginRegistry`, the full `KeepTrackApi` object type and its registry members
  `getPluginByName`, `getPluginList` and `unregisterAllPlugins`. They live in `@keeptrack/plugin-api/internal`, which
  is for built-in plugins only; the import policy rejects it in `src/plugins-external/`.
- Any `@app/...`, `@engine/...`, `@ootk/...`, `@public/...` or `@test/...` path, any other npm package imported
  directly, and any `@keeptrack/plugin-api/...` subpath not listed in section 1 or 2.
- Members of manager objects that are not in the table in section 1.
- DOM element ids, class names and CSS of the host app, other than the elements your own plugin creates and the
  ids your plugin configures (`sideMenuElementName`, `bottomIconElementName` and the like).
- Private and underscore-suffixed members of any class, other than the base-class hooks listed above.
- `window` globals set by the app.

## Raw managers are first-party only (2.0)

`CatalogManager`, `SensorManager`, `GroupsManager`, `InputManager`, `UrlManager`, `adviceManagerInstance`, the thread managers (`WebWorkerThreadManager`, `AzRangeHeatmapThreadManager`, `BestPassThreadManager`, `CloseObjectsThreadManager`, `DebrisScreeningThreadManager`, `FovPredictionThreadManager`) and the getters `getCatalogManager`, `getSensorManager`, `getGroupsManager`, `getInputManager` are exported from `@keeptrack/plugin-api/internal` only: importable, unsupported, no version promise. The manager classes `CatalogManager`, `SensorManager`, `GroupsManager`, `InputManager` and `UrlManager`, and the registries `FeatureProviders`, `FocusTarget` and `KeyboardShortcutRegistry`, are no longer on `/internal` either: no first-party plugin used them there. Plugins use the views and commands above.

## Type closure plan

The public declarations reach other host files, and each one is a file a host change can break for a plugin author. The
ratchet is `scripts/plugin/__tests__/api-declaration-closure.allowlist.txt`: the list can only shrink, and a new file
fails the test. Now: 552 files (44 facade, 259 `ootk`, 249 app), down from 584 files and 282 app files when the
viewport, planet colour, swath and pane rectangle types moved into the plugin API. Only snapshotted members are covered
by the compatibility promise; a file that is in the closure only because a named type mentions it is not.

Named-stable classes that still reach host files: `OemSatellite` (and the orbit-path types it names), `DraggableBox`
and `DraggableModal`. Their snapshotted members are covered; the classes may gain members in a minor release.

Third-party packages in the closure are a closed list in `scripts/plugin/__tests__/api-closure.test.ts`
(`THIRD_PARTY_EXCEPTIONS`): `draggabilly` (the draggable classes) and `gl-matrix` (`OemSatellite` and the camera types it
reaches). A package outside that list fails the test, and so does a listed one that has left the closure. Plan: replace
the camera and `OemSatellite` vector types with owned shapes, then the draggable classes with a facade interface, and
remove the two lines.
