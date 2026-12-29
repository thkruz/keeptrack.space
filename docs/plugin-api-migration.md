# Migrating a plugin from KeepTrack v13 to v14

Check the host's `PLUGIN_API_VERSION` before choosing a manifest range. See [plugin-api.md](plugin-api.md) for the public entry points.

## Plugin API 3.0.0

Three.js now owns drawing on WebGPU and WebGL2. Remove these imports before updating the manifest.

| Removed export | Migration |
| --- | --- |
| `glsl` | Remove the shader tag. For ordinary strings use template literals. |
| `createDotStyleGlsl`, `createBodyGlyphLookupGlsl` | Use the host's dot rendering and the `DotStatus` and `BodyGlyph` enums. |
| `NIGHT_AS_DAY_GLSL`, `PAINTED_CLOUDS_GLSL`, `WGS84_GLSL`, `ECLIPSE_GLSL` | Use host rendering services. The rendering facade no longer exposes shader source. |

The `/three` types no longer mention WebGL objects.

| Changed type | Migration |
| --- | --- |
| `SceneryPicture.source` (`WebGLTexture`) | Pass a three.js `Texture`, or a canvas in `canvas`. |
| `SceneryCanvas` | It is now a three.js `RenderTarget`. |
| `EffectTools.picture` | Removed. Textures that an effect gets are already three.js textures. |

`getSceneryLayer()`, `getEffectLayer()` and `getSurfaceLayer()` return null until the renderer has started. There is no older shader path to fall back to.

A plugin that patched a planet class to change how it looks can use `registerWorldLook()` from `@keeptrack/plugin-api/three` instead.

Community plugins can use the line and overlay APIs. Custom shader injection has no public replacement.
Test the plugin with both renderers and declare `"pluginApi": "^3.0.0"` for this host.
Only include API 2 in the supported range if you also tested the plugin on a 2.x host.

## Color schemes

Use `ObjectTypeColorScheme` for the default palette. It distinguishes active and inactive payloads. Replace `CelestrakColorScheme` in plugin configuration and scheme lookups. Saved scheme IDs and shared links still load the default palette.

## Checklist

1. Move every import to `@keeptrack/plugin-api` or one of its subpaths (next section).
2. Replace the removed APIs (table below), and every write to settings, camera or time with its command
   ("Settings, camera and time are read-only").
3. Replace imports of other plugins with `getCapability(key)` ("Using another plugin" below).
4. Set `"engine": ">=14.0.0 <15.0.0"` and `"pluginApi": "^3.0.0"` in `keeptrack-plugin.json`.
   If you port into a fresh `npm run plugin -- create` scaffold, keep its `bottomIconCallback` bridge: a v13 click
   handler moves into `onBottomIconClick()`, which runs only through that bridge.
5. Run `npm run plugin -- doctor <name>`. It lists each import that is still outside the facade and
   suggests the replacement.
6. Run `npm run plugin -- test <name>`.
7. Make the plugin removable (see "Teardown" below).

## Where to import from

A plugin may import only the specifiers below, `ootk`, `vitest`, and its own files.

| Specifier | Contents |
| --- | --- |
| `@keeptrack/plugin-api` | Plugin base classes, capability types, events, helpers, DOM and file helpers, `keepTrackApi`, `settingsManager`, `createPluginStorage`, locales |
| `@keeptrack/plugin-api/testing` | Test environment and standard suites |
| `@keeptrack/plugin-api/worker` | Pure helpers for Web Worker code: `jday`, `DetailedSensor`, pass finding, TCA search (no DOM; use it instead of deep imports in workers) |
| `@keeptrack/plugin-api/storage` | `PersistenceManager`, `StorageKey` |
| `@keeptrack/plugin-api/catalog` | sensor catalog, `GroupType`, `WatchlistStore`, `OemSatellite`, country and launch-site data |
| `@keeptrack/plugin-api/analysis` | `SatMath`, `SunStatus`, `SensorMath`, DOP, magnitude and RCS estimates, pass edges, conjunction results |
| `@keeptrack/plugin-api/rendering` | Line handles and line classes the host draws (`SurfaceLine`, `SatToRefLine`, `LineColors`) and enums. No GL context, mesh or buffer types. Experimental: it follows the renderer and can change in a minor release |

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
| `import { PersistenceManager } from '@app/engine/persistence/persistence-manager'` | `import { PersistenceManager } from '@keeptrack/plugin-api/storage'` |
| `import { CatalogManager } from '@app/app/data/catalog-manager'` | `import { type CatalogView, getCatalog } from '@keeptrack/plugin-api'` |
| `import { SatMath } from '@app/engine/math/sat-math'` | `import { SatMath } from '@keeptrack/plugin-api/analysis'` |
| `import { Scene } from '@app/engine/rendering/scene'`, `Scene.getInstance().worldShift` | `keepTrackApi.getScene().worldShift` from `@keeptrack/plugin-api` |
| `getScene().sun.eci` after `sun.updateEci()` | `keepTrackApi.getScene().sun.eci` (the host updates it every frame) |
| `getScene().getBodyById(id)` / `planets[id]` | `keepTrackApi.getScene().getBody(id)`: a `CelestialBodyView` (`position`, `radiusKm`, `parentId`) |
| `body.isDrawOrbitPath = true; body.drawFullOrbitPath()` / `body.hideFullOrbitPath()` | `setBodyOrbitPathVisible(id, true)` / `setBodyOrbitPathVisible(id, false)` |
| `body.useHighestQualityTexture()`, `body.planetObject.setHoverDotSize(gl, size)` | `useHighestQualityBodyTexture(id)`, `setBodyDotSize(id, size)` |
| `getScene().moons.Moon.drawFullOrbitPathRelativeToEarth()` | `showMoonOrbitAroundEarth()` |
| `Object.keys(getScene().deepSpaceSatellites)` | `keepTrackApi.getScene().getDeepSpaceSatelliteIds()` |
| `getScene().searchBox.setCubeSize(u, v, w)` | `setSearchBoxSize(u, v, w)` |
| `getScene().primaryCovBubble.setRadii(gl, radii)` (and `.init(gl)`) | `setCovarianceBubbleRadii('primary', radii)` (the host builds the bubble) |
| `coneFactory.checkCacheForMesh_(sat)` then `editSettings` or `generateMesh` | `setFovCone(sat.id, { fieldOfView: 10, color: [1, 0, 0, 0.3] })`; read with `findFovMesh('cone', { sourceId: sat.id })` |
| `frustumFactory.generateMesh(sat, settings)` / `removeByAttributes(...)` | `setFovFrustum(sat.id, settings)` / `removeFovMesh('frustum', { sourceId, targetId, azimuthOffset, elevationOffset })` |
| `coneFactory.meshes`, `coneFactory.remove(i)`, `coneFactory.editSettings(s)` | `listFovMeshes('cone')`, `clearFovMeshes('cone')` or `removeFovMesh`, `setDefaultFovConeOptions(s)` |
| `import { ConeMesh, FrustumMesh } from '@keeptrack/plugin-api/rendering'` | `type FovMeshView` from `@keeptrack/plugin-api` |
| `import { Satellite } from '@ootk/src/main'` | `import { Satellite } from 'ootk'` |
| `import { setupStandardEnvironment } from '@test/environment/standard-env'` | `import { setupStandardEnvironment } from '@keeptrack/plugin-api/testing'` |

Exact module paths in the "v13" column depend on what your plugin used; run `doctor` for the list that
applies to your code.

## Removed APIs

These were removed in v14 (the deprecated-API removal PR). Each was marked deprecated in v13.

| Removed | Use instead |
| --- | --- |
| `keepTrackApi.analytics.track(event, params)` | `trackEvent(event, params)` from `@keeptrack/plugin-api` |
| `KeepTrackPlugin.singletonValue` | Nothing. The field was never read; delete it. The same applies to TopMenuPlugin.singletonValue |
| `KeepTrackPlugin.resolveHelpTarget()` and `TopMenuPlugin.resolveHelpTarget()` (public static) | Nothing. It returned a live plugin instance to any caller. Help routing is internal to the host; a plugin shows its own help through its `helpTitle` and `helpBody` |
| `settingsManager.touchCameraDecayFactor` | `settingsManager.momentumDamping` or `touchMomentumDamping` |
| `WebGLRenderer.resizePostProcessingTexture()` | Nothing. The renderer reallocates its own targets |
| `BufferGeometry.lookAt()` | Nothing public. It needs the GL mesh types, which are first-party only (`@keeptrack/plugin-api/internal`). A community plugin describes what to show with lines, FOV meshes and the scene commands |
| `SatMath.pow2db(power)` | `pow2db(power)` from `ootk`. It throws for `power <= 0`; the old version returned `NaN` |
| `SatMath.distance(a, b)` | `linearDistance(a, b)` from `ootk` |
| `SatMath.findClosestApproachTime(sat1, sat2, propLength)` | `sat1.findClosestApproach(sat2, startDate, duration, stepSize)`; `duration` and `stepSize` are in seconds, and the result is `{ offset, distance, ric, date }` (the old field `dist` is now `distance`) |
| `SatMath.getAngleBetweenTwoSatellites(sat1, sat2)` | `sat1.angleTo(sat2, date)`. Same `{ az, el }` result; it propagates to `date`, the old version used stored positions |
| `SatMath.getDirection(sat, date)` | `sat.getDirection(date)` (returns `'N'` or `'S'`) |
| `SatMath.getSunDirection(jd)` | `Sun.eci(date)` from `ootk` (takes a `Date`, returns a J2000 `Vector3D` in km) |
| `SatMath.getNodalPrecessionRate(sat)` | `sat.getNodalPrecessionRate()` |
| `StringPad.pad`, `padEmpty`, `trail0` | `String.prototype.padStart` and `padEnd` |
| `CatalogManager.starName2Id(name, start, end)` | Nothing. Stars are not currently working; the lookup is now internal to the camera |

`@keeptrack/plugin-api/analysis` no longer exports `ProximityOpsThreadManager`, `Time2LonThreadManager` or `T2lSatData`.
They belonged to the Proximity Ops and Time vs Longitude plugins and now live in those plugins. A plugin with its own
worker keeps the worker, its messages and its thread manager in its folder, starts the worker with `startPluginWorker(this.scope_, 'js/<name>Worker.js')`
from `@keeptrack/plugin-api` (see "Web workers" in `docs/plugin-api.md`), and takes worker helpers, including the SGP4 backend handshake
(`isSgp4WasmBackendMsg`, `handleSgp4WasmBackendMsg`), from `@keeptrack/plugin-api/worker`.

### Still present in v14, planned for removal in v15

Fifteen deprecated APIs stay in v14 because code or saved data still uses them (or, for
`PersistenceManager.validateStorage()`, so plugin code that calls it keeps compiling) and the replacement does not
behave identically. You can keep using them in v14; plan to move off them before v15. What to use instead:

- `ReportData.body`, `columns`, `isHeaders` (reports plugin): use the structured `table` field of the report definition (see `src/plugins/reports/README.md`). The old fields stay because externally registered reports still build on them.
- `settingsManager.isSatLabelModeOn`: use `settingsManager.satLabelMode`. The old flag is still read from saved settings and URLs.
- `settingsManager.earthPoliticalTextureQuality`: no replacement; the value is ignored (borders are drawn from GeoJSON). It stays so saved settings and URLs that name it keep loading. Stop writing it.
- `settingsManager.hqOceanGlint`: use `oceanQuality` (`'off'`, `'low'` or `'high'`). The old value is ignored.
- `settingsManager.isThreeEnabled`: no replacement; three.js always draws the scene since Plugin API 3.0.0 and the value is ignored. Stop writing it.
- `SensorMath.getTearData` and `SensorMath.getTearr`: use `computeTearr(sat, sensor, date)` from `@keeptrack/plugin-api/analysis`. It takes one sensor and does not read the selection; the old methods stay until v15.
- `SatMath.getAngleBetweenSatellitesAndSun(sat1, sat2, sunVec)`: `sat1.sunAngleTo(sat2, sunPosition, date)` from `ootk`. It propagates to `date`; the old method used the stored positions, so results differ slightly. The old method stays until v15.
- `DetailedSensor` legacy FOV bounds (`checkFovBoundsLegacy_`, a private method): call `sensor.isRaeInFov(az, el, rng)`.
- `sensorGroups` (`@keeptrack/plugin-api/catalog`): `await fetchSensorGroups()` from the same subpath. It loads the current list from the KeepTrack API and falls back to the built-in list when the API returns none. The const stays until v15.
- `PersistenceManager.storage`: use `getItem`, `saveItem` and `removeItem`. The getter returns the browser's local storage, which holds the guest's values; a signed-in device keeps the account's values under other names, so a synced key read through it is wrong. It stays for device keys until v15.
- `PersistenceManager.validateStorage()`: remove the call. It does nothing since v14 (stored data is no longer wiped on a version change). Nothing in KeepTrack calls it; it stays only so plugin code that still calls it keeps compiling, and goes in v15.
- Breakup `incVariation`, `rascVariation`, `meanmoVariation`: use `radialDeltaV`, `inTrackDeltaV` and `crossTrackDeltaV` (with `frame` and `model`). The old fields are only read from saved scenarios.

## Drawing and administration, narrowed in 2.0

The rows below are checked by hand and by the surface snapshot, not by the removed-API table test: the names also exist on first-party `/internal` classes.

| Before | Now |
| --- | --- |
| `import { Mesh, CustomMesh, BufferAttribute, ShaderMaterial, DepthManager, WebGlProgramHelper } from '@keeptrack/plugin-api/rendering'` | Nothing public. A community plugin cannot create GL meshes, buffers, shaders or depth passes; draw with the line classes, `setFovCone` / `setFovFrustum` and the scene commands. Built-in plugins import them from `@keeptrack/plugin-api/internal` |
| `mat4`, `vec3` from `@keeptrack/plugin-api/rendering` | Plain `[x, y, z]` tuples (`PluginVec3`, `PluginVec4`) in the API; do the maths with `ootk` or your own code |
| Legacy WebGL dot shader providers | Removed. First-party Three.js extensions use `registerDotExtension` internally. |
| `PlanetMoon`, `GalileanMoon`, `AnalyticMoon`, `Asteroid` classes; `EarthAtmosphereRenderHook`, `EarthCloudLayerHook`, `EarthSurfaceOverlay`, `SceneryTargetHook`, `PoliticalMap` | Nothing public (first-party graphics hooks). Register a moon system or a dust field with `registerPlanetSystem` / `registerDustField` |
| `class MyLine extends Line`, `line.draw(gl, lineManager)`, `LineDrawContext` | Nothing. The host draws its own line classes only; a subclass or a `draw` override is refused by `LineManager.add`. Build lines with `SurfaceLine`, `SatToRefLine`, `RefToRefLine` and `LineService` |
| `SatSelection` fields and `reset` / `init`; `Tooltips.reset` / `install` / `initTooltips` | Read-only views: `select`, `setSecondary` and the readers remain |
| `WatchlistStore.attach` / `clear` / `load` / `persist` / `setEntries` / `reset` / `emit*`; `ScenarioWindow.attach` / `reset`; `AnalystSlotReservations.clear`; `DeepSpaceDesignators.reset` | Nothing public. The views keep `entries`, `add`, `remove` and `subscribe` style readers and commands |
| `PersistenceManager.clear` / `attachAccountSyncProvider` / `detachAccountSyncProvider` / `initialize` / `resetInstance` | Nothing public. Use `createPluginStorage(configKey)` |
| `SimulationCleaners.clearAll` / `reset` / `unregister`; `ShortcutOverrides.set` / `reset` / `resetAll`; `NotificationHistoryStore.clear` / `markAllRead` / `resetForTests` | Nothing public. The views keep `register`, `has`, `getActive`, `getAll`, `get`, `record`, `subscribe` and the counters |
| `@keeptrack/plugin-api/testing` imported from a plugin source file | Import it from `__tests__/` and `*.test.ts` files only; the import policy rejects it elsewhere |

## Settings, camera and time are read-only

In 2.0 a plugin reads settings, the camera and the simulation clock through read-only views and changes them through
command functions. The commands validate the value, emit the event other plugins listen for (`settingsUpdated`,
`propRateChanged`) and keep the propagation worker in sync, which a direct write skipped.

| Read | 1.x | 2.0 |
| --- | --- | --- |
| Settings | `settingsManager.x` (the global or the import) | `settingsManager.x` imported from `@keeptrack/plugin-api` (same syntax; also exported as `settings`) |
| Camera | `keepTrackApi.getMainCamera().x` | unchanged, or `getCamera().x` (returns `CameraView`) |
| Time | `keepTrackApi.getTimeManager().x` | unchanged, or `getTime().x` (returns `TimeView`) |

Import `settingsManager` from `@keeptrack/plugin-api` even where the global still exists at runtime; the boundary gate
fails on plugin code that uses the global. Nested values are read-only too (`settingsManager.colors.payload[0] = 1`
does not compile); copy an array before handing it to code that wants a mutable one.

Each old write and the command that replaces it (generated from the codemod rules with
`npm run pro -- plugin-api-managers:codemod --table`):

| 1.x write | 2.0 command |
| --- | --- |
| `settingsManager.<key> = v` for 56 keys (`enableHoverOrbits`, `enableHoverOverlay`, `isBlackEarth`, ...) | `updateDisplaySettings({ <key>: v })` |
| `settingsManager.<key> = v` for 29 keys (`cloudEvolutionStrength`, `cloudLayer2d`, `cloudLayer2dShadingStrength`, ...) | `updateGraphicsSettings({ <key>: v })` |
| `settingsManager.<key> = v` for 6 keys (`isShowDecayedInSearch`, `isShowVimpelInSearch`, `minimumSearchCharacters`, ...) | `updateSearchSettings({ <key>: v })` |
| `settingsManager.<key> = v` for 20 keys (`cameraMovementSpeed`, `cameraMovementSpeedMin`, `centerBody`, ...) | `updateCameraSettings({ <key>: v })` |
| `settingsManager.<key> = v` for 3 keys (`geolocation`, `geolocationUsed`, `gpsElevationMask`, ...) | `updateObserverSettings({ <key>: v })` |
| `settingsManager.<key> = v` for 9 keys (`isAutoStart`, `isDemoModeOn`, `isDisableOnboarding`, ...) | `updateBehaviorSettings({ <key>: v })` |
| `settingsManager.satShader.<minSize/maxSize/...> = v` | `updateObjectSizeSettings({ ... })` |
| `settingsManager.isDisableLoginGate = v` | `setLoginGateBypass(v)` (`@keeptrack/plugin-api/internal`, host-only: not available to community plugins) |
| `settingsManager.apiKey = v` | `setAccountApiKey(v)` (`@keeptrack/plugin-api/internal`, host-only, validated; not available to community plugins) |
| `HostEventBus.getInstance().events[event].some((l) => l.cb === cb)` | `EventBus.getInstance().isSubscribed(event, cb)` |
| `settingsManager.debugMobilePicking = v` | `setDebugMobilePicking(v)` (`@keeptrack/plugin-api/internal`, first-party only) |
| `getDotsManager().debugShowPicking = v` | `setDebugPickingOverlay(v)` (`@keeptrack/plugin-api/internal`, first-party only) |
| `getMainCamera().changeZoom(...)` | `setCameraZoom(...)` |
| `getMainCamera().lookAtLatLon(...)` | `lookAtLatLon(...)` |
| `getMainCamera().autoRotate(...)` | `setCameraAutoRotate(...)` |
| `getMainCamera().resetRotation(...)` | `resetCameraRotation(...)` |
| `getMainCamera().setFieldOfView(...)` | `setCameraFieldOfView(...)` |
| `getMainCamera().setCameraType(...)` | `setCameraMode(...)` |
| `getMainCamera().restoreCameraType(...)` | `restoreCameraMode(...)` |
| `getMainCamera().snapZoomToDistance(...)` | `zoomCameraToDistance(...)` |
| `getMainCamera().camSnap(...)` | `setCameraOrientation(...)` |
| `camera.state.camPitch/camYaw/... = v` (pitch, yaw, zoom pairs) | `setCameraOrientation({ pitch, yaw, zoom })` |
| `timeManager.propRate = 0` | `pauseTime()` |
| `timeManager.propRate = r` | `setTimeRate(r)` |
| `timeManager.lastPropRate = r` | `setResumeRate(r)` |
| `timeManager.staticOffset / dynamicOffsetEpoch = ...` | `jumpToTime(target)` (keeps play or pause) |

A key chosen at runtime (a row in a settings table) uses `updateSetting(key, value)`; it accepts only the keys in
`UpdatableSettingKey` (narrow a string with `isUpdatableSettingKey`). Everything else has a named command.

The `SettingsManager`, `Camera` and `TimeManager` classes are no longer exported. Types that named them use the views:
`TimeManager` becomes `TimeView` and `Camera` becomes `CameraView`. `TimeManager.currentEpoch(date)` is
`getTleEpochFields(date)`.

### Camera modes and input sources

A plugin that drew its own camera mode by writing camera state registers it instead:
`registerCameraMode(definition)` (a `CameraModeDefinition` naming the `cameraType` and its frame callbacks) for a mode,
`registerCameraInputSource(source)` for an input device (gamepad, VR, remote control) that drives the
camera. Both return a `Disposable`; register them through `this.scope_.track(...)` so they go away with the plugin.

## Manager writes that became commands

In 2.0 a plugin does not write manager fields or call deep app modules for these jobs. Use the command or type in
the right column; [plugin-api.md](plugin-api.md#catalog-colour-scheme-capture-and-readout-commands) lists when each
one is available and what it throws.

| v13 code | 2.0 replacement |
| --- | --- |
| `catalogManager.objectCache[i] = obj` and the follow-up worker, orbit and colour updates | `replaceCatalogObject(i, obj, options)`, or `addAnalystObject(init)` for a TLE satellite in an analyst slot (`getNextAnalystSlot()` finds one) |
| Editing objects in place, then `colorSchemeManager.calculateColorBuffers()` | `notifyCatalogChanged()` (or `seedCatalogPositions(ids)` after moving objects) |
| `catalogManager.staticSet.push(...)` / `splice(...)` | `replaceStaticObjects(remove, add)` |
| `import { CatalogExporter } from '@app/app/data/catalog-exporter'` and `CatalogExporter.exportTle2Csv(objects)` | `exportCatalog('tle-csv', ids)` (also `'tle-txt'`, `'tce'`, `'fov-csv'`). Pass catalog ids, or nothing for the whole catalog; `includeAnalysts` replaces the old `isDeleteAnalysts` flag with the opposite meaning |
| `colorSchemeManager.setColorScheme(...)`, `colorSchemeManager.isUseGroupColorScheme = ...`, `objectTypeFlags[flag] = ...` | `applyColorScheme`, `setGroupColoring`, `setObjectTypeFlag`, `setColorThemeEntry`, `refreshColors`; add a scheme with `registerColorScheme` |
| `orbitManager.tempTransColor = ...` | `hideTransparentObjects()` (dispose to restore) |
| `renderer.isCapturing = true`, resizing `renderer.domElement`, `scene.worldShiftOverride` | `prepareMainViewCapture()`, then `begin(size)` and `dispose()` |
| `sensorManager.currentTEARR = tearr` | `setCurrentTearr(tearr)`; read it with `getCurrentTearr()` |
| `SensorMath.getTearr(sat, sensors, date)` | `computeTearr(sat, sensor, date)` from `@keeptrack/plugin-api/analysis` (one sensor; reads no selection) |
| `sensorGroups` | `await fetchSensorGroups()` from `@keeptrack/plugin-api/catalog` |
| `ReturnType<typeof keepTrackApi.getDotsManager>` / `getOrbitManager>` as a type | `DotsService` / `OrbitService` from `@keeptrack/plugin-api/rendering` (type-only) |
| `import { downloadText, formatStkEphemeris } from '@app/plugins/catalog-management/catalog-management-export'` | `saveText(content, filename)` and `formatStkEphemeris(rows, options)` from `@keeptrack/plugin-api` |
| `catalogManager.satCruncherThread.sendSatEdit(...)`, `orbitManager.changeOrbitBufferData(...)` and `sat.editTle(...)` to give a satellite a new TLE | `applySatelliteTle(id, tle1, tle2, { country? })` |
| `catalogManager.starName2Id(name, start, end)` | Nothing; removed (see "Removed APIs") |

## Manager getters return services (2.0)

In 2.0 the `keepTrackApi` manager getters return narrow service interfaces instead of the app's manager classes.
Each interface lists only the members plugins use; anything else is gone from the type and, for the wrapped
services, reads `undefined` at run time. [plugin-api.md](plugin-api.md#manager-services) lists each service.

| v13 code | 2.0 replacement | Example |
| --- | --- | --- |
| `keepTrackApi.getSensorMath()`, `getSatLabelManager()`, `getMeshManager()`, `getViewportManager()` | Removed from `keepTrackApi` (no plugin used them). `SensorMath` stays on `@keeptrack/plugin-api/analysis` | `SensorMath.getSunTimes(sensor)` |
| `keepTrackApi.getUiManager().searchManager.getLastResultGroup()?.ids` | `getSearchResultIds()` | `const ids = getSearchResultIds();` |
| `keepTrackApi.getUiManager().pluginDrawer.setDefaultOpenGroups(groups)` | `setDrawerDefaultOpenGroups(groups)` | `setDrawerDefaultOpenGroups(['analysis']);` |
| Other `getUiManager()` members (`lastToast`, `pluginDrawer`, `searchManager` internals) | Only `UiService` members: `toast`, `dismissAllToasts`, `doSearch`, `hideSideMenus`, `bottomIconPress`, `updateNextPassOverlay`, `searchManager` (`SearchService`) | `keepTrackApi.getUiManager().toast(msg, ToastMsgType.normal);` |
| `keepTrackApi.getSoundManager().play(name)` | Same call, but the getter returns `SoundService \| null` (null when sound is not built) | `keepTrackApi.getSoundManager()?.play(SoundNames.CLICK);` |
| `keepTrackApi.getHoverManager().setHoverId(...)` and other members | `HoverService`: `hoveringSat` (read-only), `getHoverId()` | `const id = keepTrackApi.getHoverManager().hoveringSat;` |
| `import { lineManagerInstance, LineManager } from '@keeptrack/plugin-api/rendering'` | `keepTrackApi.getLineManager()`, typed `LineService` | `keepTrackApi.getLineManager().createSat2Sun(sat);` |
| `keepTrackApi.getOrbitManager().orbitThreadMgr.sendSettingsUpdate(count)` | `setEcfOrbitCount(count)` on the orbit service (`RangeError` unless an integer of 0 or more) | `keepTrackApi.getOrbitManager().setEcfOrbitCount(3);` |
| `keepTrackApi.getDotsManager().registerShaderProvider(provider)` | Removed | No public replacement |
| `keepTrackApi.getRenderer().update()`, `render()`, `updatePMatrix()`, `glInit()` | Nothing for community plugins: the frame loop is the host's. `RendererService` keeps `sensorPos`, `projectionCameraMatrix`, `isCapturing`, `dt` | `const { dt } = keepTrackApi.getRenderer();` |
| A `Line` subclass whose `draw(gl, lineManager: LineManager)` reads the manager | Nothing: the host draws its own line classes (`LineDrawContext` is not exported). Create lines with the line service and remove them with `line.remove()` | `lines.createRef2Ref(a, b, color)` |

## Raw managers moved to /internal

Before 2.0 ships the raw manager classes, instances and getters leave the public entry. They remain importable from `@keeptrack/plugin-api/internal` (unsupported). Every removal and its replacement:

| Removed | Replacement | Example |
| --- | --- | --- |
| `keepTrackApi.getCatalogManager()` | `getCatalog()` (read-only `CatalogView`) | `getCatalog().getSat(id)` |
| `keepTrackApi.getSensorManager()` | `getSensors()` (read-only `SensorView`) | `getSensors().isSensorSelected()` |
| `keepTrackApi.getGroupsManager()` | `getGroups()` (read-only `GroupsView`) | `getGroups().groupList` |
| `keepTrackApi.getInputManager()` | `getInput()` (read-only `InputView`) | `getInput().mouse.latLon` |
| `CatalogManager` (type) | `CatalogView` | `(catalog: CatalogView) => ...` |
| `CatalogManager.ANALYST_START_ID` | `ANALYST_START_ID` | `const first = ANALYST_START_ID` |
| `SensorManager` (type) / `GroupsManager` (type) | `SensorView` / `GroupsView` | `(s: SensorView) => ...` |
| `sensorManager.setSensor(s, id)` | `selectSensor(s, id)` | `selectSensor(COD)` |
| `sensorManager.setCurrentSensor(list)` | `setSelectedSensors(list)` | `setSelectedSensors(null)` |
| `sensorManager.resetSensorSelected()` | `clearSelectedSensors()` | `clearSelectedSensors()` |
| `sensorManager.addSecondarySensor(s, replace)` | `addSecondarySensor(s, replace)` | `addSecondarySensor(sensor)` |
| `sensorManager.clearSecondarySensors()` | `clearSecondarySensors()` | same |
| `sensorManager.removeSensor(s)` | `removeSelectedSensor(s)` | `removeSelectedSensor(sensor)` |
| `sensorManager.addStf(s)` / `removeStf(s)` / `clearStf()` | `addStfSensor(s)` / `removeStfSensor(s)` / `clearStfSensors()` | `addStfSensor(sensor)` |
| `sensorManager.loadSensorJson(json)` | `loadSensorJson(json)` | same |
| `SensorManager.updateSensorUiStyling(list)` | `updateSensorUiStyling(list)` | same |
| `groupsManager.createGroup(type, data, name)` | `createGroup(type, data, name)` | `createGroup(GroupType.ID_LIST, ids)` |
| `groupsManager.selectGroup(g)` / `clearSelect()` | `selectGroup(g)` / `clearGroupSelection()` | `selectGroup(group)` |
| `InputManager.getEarthScreenPoint(x, y)` | `getEarthScreenPoint(x, y)` | same |
| `UrlManager.getShareUrl(...)` | `getShareUrl(...)` | `getShareUrl(true, false)` |
| `UrlManager.registerShareParamProvider(fn)` | `registerShareParamProvider(fn)` | `scope_.track(registerShareParamProvider(fn))` |
| `UrlManager.getKeyValuePairs()` | `getUrlParams()` | `getUrlParams().sat` |
| `adviceManagerInstance.showContextHelp()` | `showContextHelp()` | same |
| `catalog.satCruncherThread.sendSatEdit(...)` | `sendSatEdit(...)` | `sendSatEdit(id, tle1, tle2, true)` |
| `catalog.satCruncherThread.sendNewMissile(...)` / `sendSunlightViewToggle(...)` | `sendNewMissile(...)` / `sendSunlightViewToggle(...)` | same |
| `catalog.satCruncherThread.worker` | `waitForCruncher({ cb, validationFunc })` from `@keeptrack/plugin-api/analysis` (the host keeps the worker) | `waitForCruncher({ cb, validationFunc })` |
| `camera.getAspectRatio(gl)` | `camera.getAspectRatio()` (the host reads its own canvas) | `const aspect = camera.getAspectRatio();` |
| `CatalogLoader.reload(...)`, `CatalogLoader.load(...)` from the public entry or `/catalog` | First-party only: `CatalogLoader` from `@keeptrack/plugin-api/internal` (it replaces the catalog for every plugin). Community code reads the catalog with the existing views and commands | none for community plugins |
| `lineManager.clear()` / `LineService.clear()` | `line.remove()` on a handle you created; `removeLinesByKind(kind)` for the lines of one kind | `line.remove()` |
| `orbitManager.clearSelectOrbit()`, `clearInViewOrbit()`, `clearInViewOrbitColors()`, `clearAllLines()` | Removed from `/internal` (the `scene-reset` kind is gone). A plugin removes what it drew: `createOwnedLines()` (`capture`, `add`, `count`, `clear`) for lines, `line.remove()` for one handle, `setInViewOrbitColor(id, null)` for colours it set. A camera mode declares `clearsInViewOrbits` and `rebuildsSelectedOrbits` and the host acts on mode enter and leave | `const mine = createOwnedLines(); mine.capture(() => lines.createSat2Sun(sat)); mine.clear();` |
| `setCovarianceBubbleRadii(which, radii)` | Now also stores the radii on the selection, so a plugin no longer assigns `primarySatCovMatrix` or `secondarySatCovMatrix` | `setCovarianceBubbleRadii('primary', [1, 2, 3])` |
| `line.isGarbage = true`, `line.referenceFrame = ...` (writable handle fields) | `line.remove()`; pass the reference frame to `createRef2Ref(ref1, ref2, color, referenceFrame, isCameraAnchored)` when the line is created | `lines.createRef2Ref(a, b, color, ReferenceFrame.J2000)` |
| `catalog.addAnalystSat(...)` / `getNextAvailableAnalystSat()` | `addAnalystObject(...)` / `getNextAnalystSlot()` | already in the catalog commands |
| `searchManager.fillResultBox(results, catalog)` | `showSearchResults(ids)` | `showSearchResults(group.ids)` |
| `class X extends WebWorkerThreadManager` (`@keeptrack/plugin-api/internal`) | `startPluginWorker(scope, script, options?)` from `@keeptrack/plugin-api`; removed from `/internal` | `this.worker_ = startPluginWorker(this.scope_, 'js/myWorker.js'); this.worker_.onMessage(fn); this.worker_.post(msg)` |
| `AzRangeHeatmapThreadManager`, `BestPassThreadManager`, `CloseObjectsThreadManager`, `DebrisScreeningThreadManager`, `FovPredictionThreadManager` (`/internal`) | Removed. Each now lives in the plugin that used it and starts its worker with `startPluginWorker`; the message protocols are types on `@keeptrack/plugin-api/internal` for first-party plugins only | `startPluginWorker(this.scope_, 'js/bestPassWorker.js')` and a local id table typed by the protocol enum |
| Camera, scene and camera-mode vectors typed with `gl-matrix` (`getCamPos`, `projectionMatrix`, `position`, `setCovarianceBubbleRadii`), and `keepTrackApi`, `SatSelectionView` and the propagation worker commands typed through app classes | Declared with `Vec3Value`, `Mat4Value`, `ReadonlyVec3Value`, `ReadonlyMat4Value` (same members as the `gl-matrix` types) and written-out member types; runtime values are unchanged | a `gl-matrix` `vec3` or `mat4` is still accepted and returned values pass on to `gl-matrix` functions; no code change |
| Analysis worker message protocols (`AzRange*`, `Bp*`, `Co*`, `Ds*`, `FovPred*` types and enums) from `@keeptrack/plugin-api/analysis` | Removed from the public subpath. First-party worker drivers read them as types from `/internal` (the type-only worker protocol rule, no row); the worker scripts are app internals | write your own message types for a worker you ship, and start it with `startPluginWorker` |
| `adviceManagerInstance.init()` (`/internal`) | Nothing: the app starts the help panel. `showContextHelp()` stays public | remove the call |

## App object, event bus internals, analytics sink and view members (2.0)

Plugin API 2.0 closes the last ways from the public entry to the app object and the host-only parts of the event
bus, and makes the manager views read-only. Each removal and its replacement:

| Removed or changed | Replacement | Example |
| --- | --- | --- |
| `currentKeepTrack` (public entry) | `isAppInitialized()`, `isAppReady()`; the app object is first-party only (`/internal`) | `if (!isAppInitialized()) { return; }` |
| `keepTrackApi.events`, `keepTrackApi.methods` | `EventBus.getInstance().on(...)`; hook queries are first-party only (`HostEventBus` on `/internal`) | `EventBus.getInstance().on(EventBusEvent.endOfDraw, draw)` |
| Any other member read through `keepTrackApi`'s prototype | None: `keepTrackApi` is a frozen object built from a fixed list | `keepTrackApi.getPlugin(MyPlugin)` |
| `EventBus.getInstance().unregisterAllEvents()`, `.disposeOwner()`, `.init()`, `.listenerCount()` | Host only; a plugin's listeners are removed when it is destroyed | none needed |
| `EventBus.getInstance().runAs(id, fn)` | Track the handle in the plugin scope | `this.scope_.track(EventBus.getInstance().on(EventBusEvent.SceneReady, attach))` |
| `EventBus.getInstance().events[...]`, `.methods.x()` | Host only (`HostEventBus` from `/internal`, first-party) | none for third-party plugins |
| `setAnalyticsSink(fn)` (public entry) | First-party only (`/internal`); plugins call `trackEvent` | `trackEvent('my-plugin-used', { mode })` |
| `getCatalog().satLinkManager.aehf` (and its siblings) | `getCatalog().getLinkConstellationIds('aehf')` (frozen copy) | `getCatalog().id2satnum(getCatalog().getLinkConstellationIds('wgs'))` |
| `getSensors().currentTEARR` | `getCurrentTearr()` (frozen copy or `null`) | `getCurrentTearr()?.inView` |
| Writing `getSensors().currentSensors` (or `secondarySensors`, `stfSensors`) | The sensor commands; the lists are frozen copies typed `readonly DetailedSensor[]` | `addSecondarySensor(sensor)`; pass `[...getSensors().currentSensors]` to code that takes a mutable array |
| `group.ids = ...` on a group from `createGroup` or `getGroups()` | `filterGroupIds(group, keep)` | `filterGroupIds(group, (id) => id !== placeholderId)` |
| `group.isOverlayHidden = true` | `setGroupOverlayHidden(group, true)` | `setGroupOverlayHidden(createGroup(GroupType.ID_LIST, ids), true)` |
| `group.updateOrbits()` | `selectGroup(group)` redraws the group's orbits | `selectGroup(group)` |
| `createGroup(...)` typed `ObjectGroup<T>` | Returns `ObjectGroupView` (`ids`, `isOverlayHidden`, `hasObject(id)`) | `const group: ObjectGroupView = createGroup(GroupType.ID_LIST, ids)` |
| `getInput().mouse` typed as the input manager's mouse object | A frozen `MouseView` snapshot (`latLon`, `dragPosition`) | `const { lat, lon } = getInput().mouse.latLon` |
| A command called with `NaN`, an out-of-range number or the wrong kind of value | Now throws `RangeError` or `TypeError` (docs/plugin-api.md, "Input checks") | `setCameraZoom(Math.min(1, Math.max(0, zoom)))` |
| A helper called before the app is ready (`getSimTime`, `jumpToTime`, `getSensor`, `findObjectIdByNorad`, `getSatByNorad`, camera commands) | Throws `PluginApiUnavailableError` (was a bare `TypeError` or `Error`) | call from `init()` hooks or later |
| `HostEventBus.getInstance().methods.altCanvasResize()`, `.screenshotShouldCropSquare()` | `isScreenshotCanvasResizing()`, `isSquareScreenshotRequested()` | `if (isScreenshotCanvasResizing()) { return centredRect; }` |
| `onLineAdded` / `onLinesCleared` listener typed as the line manager | The payload is a `LineOverlayState` (`lines`, read-only) | `on(EventBusEvent.onLineAdded, ({ lines }) => lines.some(isMine))` |
| `ColorSchemeManager`, `Earth`, `CelestialBody` classes (from `/rendering`) | `getColorSchemeManager()` (`ColorSchemeService`), the scene commands and `getScene().getBody(id)` (`CelestialBodyView`); first-party code that builds a body gets the four classes and `ProvidedBody` from `/internal` | `import { type ProvidedBody } from '@keeptrack/plugin-api/internal'` |
| `registerBodyProvider(kind, ids, build)` from `/rendering` | First-party only: `registerBodyProvider`, `BodyProviderBuild` and `ProvidedBody` moved to `/internal`; community plugins use `registerPlanetSystem` and the scene commands | `import { registerBodyProvider } from '@keeptrack/plugin-api/internal'` |

## keepTrackApi getters

`keepTrackApi` itself is unchanged and stays in the facade. Its manager getters are the way to reach a
service when no helper exists:

```ts
import { getCatalog, getSensors, keepTrackApi } from '@keeptrack/plugin-api';

const catalog = getCatalog(); // read-only CatalogView
const sensors = getSensors(); // read-only SensorView
const time = keepTrackApi.getTimeManager(); // a read-only TimeView in 2.0
```

Other getters include `getOrbitManager`, `getColorSchemeManager`, `getDotsManager`,
`getLineManager`, `getMainCamera` (a read-only `CameraView` in 2.0), `getUiManager`, `getSoundManager` and `getScene` (a `SceneService` of views in 2.0).
Prefer a helper (`getSimTime`, `getSensor`, `selectSat`, `toast`) when one exists, because helpers keep
working when the manager behind them is refactored. `ServiceLocator` and `PluginRegistry` are not exported from
`@keeptrack/plugin-api` in 2.0.0; built-in code imports them from `@keeptrack/plugin-api/internal`, which community
plugins may not import. The registry members `KeepTrackApi.getPluginByName`, `KeepTrackApi.getPluginList` and `KeepTrackApi.unregisterAllPlugins` are gone
from the public `keepTrackApi` for the same reason. Which manager members you can rely on is listed in
[plugin-api-compatibility.md](plugin-api-compatibility.md).

### Search, drawer, held keys and language

| Before | After |
| --- | --- |
| `SearchManager.doArraySearch(catalog, ids)` then `uiManager.doSearch(str)` | `searchForIds(ids)` or `runSearch(searchStringForIds(ids))` |
| `uiManager.doSearch(str, true)` | `runSearch(str, { showResults: false })` |
| `doSearch` plus `isGroupHighlightHeld` / `isResultsOpen` | `highlightSearchGroup(str)`, `releaseSearchGroupHighlight()` |
| `searchManager.getLastResultGroup()?.ids` | `getSearchResultIds()` |
| clicking `.planets-menu-item[data-planet]` rows | `listWorlds()` and `goToWorld(id)`, which says why it did not go |
| your own search box for things that are not satellites | `addSearchEntrySource(() => entries)` |
| `registerSearchAliasSource(fn)` | `addSearchAliasSource(fn)`, disposed on teardown |
| `keyboard.keyStates.clear()` | `releaseHeldKeys()` |
| `uiManager.pluginDrawer.open()` / `close()` / `setDefaultOpenGroups(keys)` | `openDrawer()`, `closeDrawer()`, `setDrawerDefaultOpenGroups(keys)` |
| `@app/app/ui/plugin-drawer-helpers` | `getDrawerItems`, `getRecentDrawerItems`, `recordRecentDrawerItem`, `getDrawerItemPluginId`, `refreshDrawerItemState` |
| `LayersManager` legend edits | `registerColorSchemeLegend(legend)`, `refreshColorSchemeLegend()` |
| `i18next.language`, `i18next.changeLanguage(code)` | `getLanguage()`, `setLanguage(code)`, `onLanguageChange(fn)` |
| `i18next.t(key)` | `t7e(key)` or `pluginT7e(key)` |

## Account-synced keys: profiles, appliers and events

A synced key (a `StorageKey` with account scope) is stored in a profile. The guest profile keeps the plain key names. Each
signed-in account has its own profile, stored under a prefix made from the account id, so who owns a value is visible from
its storage name. A pointer record names the profile this device shows, and every tab reads and writes the profile it has
applied. Device-scoped keys (graphics quality and similar) are not part of any profile and never change on sign-in or sign-out.

What a plugin needs to do:

1. **Read and write through `PersistenceManager`.** `getItem` returns the value of the profile on screen; `saveItem` writes into it.
   Do not read or write `localStorage` for a synced key.
2. **Register an applier** for every synced key the plugin owns, once, when the plugin initialises:

   ```ts
   import { registerAccountKeyApplier, StorageKey } from '@keeptrack/plugin-api/storage';

   this.applier_ = registerAccountKeyApplier(StorageKey.SYNC_EXAMPLE, (raw) => {
     // raw is the stored value, or null when the profile now shown never stored the key
     this.limit_ = raw === null ? DEFAULT_LIMIT : parseLimit(raw);

     return this.refreshUi_; // optional: runs once after the whole batch of keys
   });
   ```

   The applier is also how the key gets its default. `null` means "this profile stored nothing", and the applier restores the
   value the code starts with, so a switch from an account to the guest (or to another account) leaves nothing of the previous
   profile on screen. Appliers run on every profile switch, every account sync that changes the key and every change made in
   another tab; they never run for device-scoped keys. A function returned from an applier runs once per batch, so applying
   sixty keys costs one refresh. Keep the applier free of writes: saves made while an applier runs are ignored. Dispose the
   returned handle in `onDestroy`. Several parts of one plugin may share a key by passing a different `part` name.
3. **Register a merge hook only for values that must not be overwritten** (counters that only grow), with
   `registerAccountMergeHook(key, merge)`. Everything else is newest-wins per key, and an unsent edit to a list is
   rebased onto a newer list from the server instead of replacing it.

The set of synced keys is first-party: a new one needs a `StorageKey`, an account scope row, a row in the account key table
(owner and where its default comes from) and an applier. A drift test fails when a scope row has no table row or no applier.
A community plugin that only needs its own saved values uses `createPluginStorage`, which is separate from the synced keys.

Behaviour to rely on:

- **First sign-in on a device.** The device stays on the guest profile until the account's data has loaded. Then the account
  profile is built in one step: the account's values win; for keys the account never stored, the guest's values that differ from
  the default are copied in and uploaded. Nothing is uploaded before that step, and a failed or interrupted load writes
  nothing under the account's name.
- **Uploads.** An entry is waiting to upload when its stamp is newer than the last acknowledged stamp. Only the tab that holds the
  account's lock uploads; the others hand it their edits through storage. A batch holds only changed keys.
- **Sign-out.** Unsent edits are flushed for up to three seconds, then the open tab and every other tab switch to the guest
  profile live, with one notice per tab. Edits that could not be sent stay with the account and upload at its next sign-in.
  Another account on the same device never sees them.
- **Offline.** A network failure never ends a session or removes account data. Edits stay in the account profile and upload
  after the session is confirmed again.

Events:

- `EventBusEvent.remoteSettingsApplied` carries the keys whose stored value changed. The persistence manager raises it, in the
  same task that swaps the values, for a profile switch, an account sync and a change made in another tab. It is host-raised
  (plugins cannot emit it). Use an applier instead of a listener when the plugin must know that a key went back to its default.
- `EventBusEvent.userAccountChange`, `userLogin` and `userLogout` report the session itself.

Removed: `EventBusEvent.userPreferencesApplied`, `StorageKey.SYNC_ACCOUNT_IDS`, the data wipe in
`PersistenceManager.validateStorage()` (kept as a no-op), and the upload of every setting on each change. Plugins that listened for `userPreferencesApplied` use an applier or `remoteSettingsApplied`.

## Using another plugin

Do not import another plugin's class to look it up, and do not ask for its instance. Ask the registry for a capability: a
frozen object of validated commands and read-only views that the owning plugin provides while it is loaded.

```ts
import { getCapability, KeepTrackPlugin } from '@keeptrack/plugin-api';

export class MyPlugin extends KeepTrackPlugin {
  readonly id = 'MyPlugin';

  private doWork_(): void {
    const selection = getCapability('selection');   // undefined when the owner is not loaded
    const watchlist = getCapability('watchlist');

    if (selection && watchlist && selection.selectedSat >= 0) {
      watchlist.addSat(selection.selectedSat);
    }
  }
}
```

- `requirePlugin_` and `optionalPlugin_` (with `dependencies_`) are first-party only; they throw for a community plugin.
- Import another plugin's types with `import type` only. A value import bundles that plugin into yours.
- Look up optional plugins when you use them. Do not cache the result in `init()`.
- Test your plugin with each optional dependency absent and present. In tests, register built-in dependencies with
  `builtInPlugin(id)` from `@keeptrack/plugin-api/testing`, for example
  `setupStandardEnvironment([builtInPlugin('SelectSatManager'), builtInPlugin('WatchlistPlugin')])`; leave an optional one
  out of the list to test its absence. See "Testing kit" in [plugin-api.md](plugin-api.md).
- Check that a built-in plugin is registered in a test with `isPluginLoaded('WatchlistPlugin')` from `@keeptrack/plugin-api`
  (`false` when it was left out). Use `WatchlistStore` from `@keeptrack/plugin-api/catalog` and `setSelectedSatForTest(id)` from
  `@keeptrack/plugin-api/testing` to drive them. In 2.0 pre-releases `builtInPlugin(id)` was typed as the plugin class itself and
  tests wrote `keepTrackApi.getPlugin(builtInPlugin(id))`. It now returns `BuiltInPluginClass<K>`, whose instances are
  typed through `PluginApiMap`, and throws a `RangeError` for an id outside `TestableBuiltInPluginId`.
- To try the absent case in the app, turn the built-in plugin off with a settings override, either
  `core: { plugins: { WatchlistPlugin: { enabled: false } } }` in `settings/settingsOverride.js` (the file's comments
  show the format) or, from v14.0.0, the URL parameter
  `?settingsManagerOverride={"plugins":{"WatchlistPlugin":{"enabled":false}}}`. The browser encodes the quotes; before v14.0.0
  the URL parser dropped them and boot failed, so use the settings file on older builds.
- List required built-in plugins in the manifest too: `plugins[].dependencies` in `keeptrack-plugin.json` takes their
  config keys (for example `["SelectSatManager"]`) so `npm run plugin -- dev` loads them with yours.
- Required dependencies load first. An optional dependency loads before yours when it is present.

An id is the plugin's stable `id` string, which is not always its class name. Ids registered in v14 are: `SelectSatManager`, `SatInfoBox`, `SensorInfoPlugin`, `SensorFov`, `SensorSurvFence`, `SettingsMenuPlugin`, `ScenarioManagementPlugin`, `PlanetsMenuPlugin`, `SatConstellations`, `DebrisScreening`, `GraticuleToggle`, `TimeMachine`, `TimeSlider`, `TooltipsPlugin`, `TopMenu`, `WatchlistPlugin`, `SatelliteSwath` (`getSavedImagingLimits(sccNum, meanAltKm)`), `MissileSimulatorPlugin` (`captureMissiles()`, `restoreMissiles(saved)`), `Breakup` (read-only preset list, default preset id and impact transfer fraction, `getBreakupPreset(id)`, `parseBreakupParams(raw, defaultStartNum)`, `runBreakup(sat, params, epoch, impact?, options?)`), `NightToggle`, `GraticuleToggle` and `PoliticalMapToggle` (bottom-icon state, read by the Graphics menu), and in Pro `ScenarioManagementMenu` (the Pro class: `captureWorkspace(flags)`, `restoreWorkspace(state)`), `CovariancePlugin`, `HistoricCatalogPlugin`, `StarsPlugin`, `UserAccountPlugin`. The set grows as built-in plugins move to this pattern. Search the `declare module` blocks (`git grep "interface PluginApiMap"`) on your target version.

## Teardown

v14 can destroy a plugin while the app runs (`plugin.destroy()`). Most plugins need no change: the host closes their
menus, removes their UI, shortcuts and `EventBus` listeners, and drops them from the registry. Change these:

| v13 | v14 |
| --- | --- |
| `EventBus.getInstance().on(event, cb)` registered after `init()` (for example in a click handler) | `this.scope_.on(event, cb)`, or keep the `Disposable` that `on` now returns and dispose it |
| `window.addEventListener(...)`, `document.addEventListener(...)` | `this.scope_.listen(window, 'resize', cb)` |
| `setInterval` / `setTimeout` / `requestAnimationFrame` that outlive one call | `this.scope_.setInterval(cb, ms)` (and the other two) |
| A `destroy()`, `dispose()` or `cleanup()` method nothing called | `protected override onDestroy(): void { ... }` (workers, charts, meshes, overlays) |
| `registerBodyProvider(...)`, `registerContextMenuGroup(...)` and other `register*` calls | `this.scope_.track(registerX(...))`; each now returns a `Disposable` |
| `PluginRegistry.plugins`, `keepTrackApi.getPluginByName(name)` | `listPlugins()`, `isPluginLoaded(id)` |

Do not override `destroy()` itself; it is the host's entry point and runs `onDestroy()` for you.

## Example plugin

[`examples/brightest-satellites`](examples/brightest-satellites/README.md) is a complete small plugin
written against this API. It uses `@keeptrack/plugin-api` and `@keeptrack/plugin-api/analysis`, and is type-checked against the facade with `npm run typecheck:examples`.

[Most Tracked](../src/plugins/most-tracked/) is the reference community plugin: a side menu with a bottom icon, network data,
locale keys and tests, its source and unit tests import only from `@keeptrack/plugin-api` (and its `catalog` and `testing` subpaths) and its own files. Its Playwright spec imports the host's `@test/e2e/*` fixtures, which community plugins do not have. Read the [plugin style guide](plugin-style-guide.md) for the
conventions it follows.

## Login gate, other plugins, events, host globals and registration (2.0)

The last runtime-reach closures. Each removal and its replacement:

| Removed or changed | Replacement | Example |
| --- | --- | --- |
| `KeepTrackPlugin.loginGateTokenProvider`, `loginGateOpenModal`, `setLoginGateToken` (static members) | None for plugins. The account host installs them through `/internal` (`installLoginGateHost`, `setLoginGateToken`). Ask `this.isGateOpen()`; to prompt sign-in call `KeepTrackPlugin.requestSignIn()` after `KeepTrackPlugin.isSignInAvailable()` | `KeepTrackPlugin.loginGateOpenModal = () => {}` |
| `isLoginGateValid_()` as a public method | `isGateOpen()` (read-only); `isLoginGateValid_()` is `protected` for subclasses that tighten the gate | `if (!plugin.isLoginGateValid_()) { ... }` |
| `isProContentAllowed`, `enforceLoginGates`, `enforceLoginGatesAfterNextUpdate` from `@keeptrack/plugin-api` | None for plugins; host code imports them from `/internal` | `import { isProContentAllowed } from '@keeptrack/plugin-api'` |
| `getPlugin(id)`, `keepTrackApi.getPlugin(...)` | `isPluginLoaded(id)` to test for a plugin; capability helpers (`getSelectedSat`, `selectSat`, `WatchlistStore`, ...) to use one. | `getPlugin('WatchlistPlugin')?.addSat(id)` |
| `getLoadedPlugins()` returning instances | `getLoadedPlugins()` returns a frozen list of `{ id, name, enabled, state }`; first-party code uses `getLoadedPluginInstances` from `/internal` | `getLoadedPlugins().filter((p) => p.getCommandPaletteCommands)` |
| `requirePlugin_` / `optionalPlugin_` in a community plugin | They throw for a community plugin: another plugin's instance is first-party only. Use the public helpers and views | `this.requirePlugin_('SelectSatManager').selectSat(id)` |
| `EventBus.emit` / `emitAsync` of a host-raised event (`userLogin`, `userLogout`, `userAccountChange`, `selectSatData`, `uiManagerInit`, `endOfDraw`, ...) | None: they throw `PluginApiHostEventError` and the type excludes them. `PLUGIN_EMITTABLE_EVENTS` lists what a plugin may emit. In tests use `emitHostEventForTest` from `@keeptrack/plugin-api/testing` | `EventBus.getInstance().emit(EventBusEvent.uiManagerInit)` |
| `userLogin` and `userAccountChange` payload `User` | `AccountUserInfo`: a frozen `{ isSignedIn: true }`, or `null` | `(user) => user.access_token` |
| `AccountUserInfo.id`, `AccountUserInfo.email` | None: listeners learn only that someone signed in. A first-party host reads identity through `getAccountIdentity` on `/internal` | `(user) => user?.email` |
| `SettingsView.apiKey`, `settingsManager.apiKey` | None for plugins. The account host holds the key; `apiFetch` from `@keeptrack/plugin-api/catalog` attaches it only to the exact API origin | `settings.apiKey` |
| `provideCapability(ownerId, key, provider)` exported from `@keeptrack/plugin-api` | `this.scope_.provideCapability(key, provider)` inside a plugin: the owner is the plugin's own scope. Community keys are `<your-id>/<name>` | `provideCapability('Other', 'account', {...})` |
| `AccountCapability.userId`, `userName`, `userOrganisation` | None: `AccountCapability` is `{ isSignedIn, openLogin() }`. First-party hosts use `getAccountIdentity` from `/internal` | `getCapability('account')?.userName` |
| `KeepTrackPlugin.isLoginRequired` as a writable field | Read-only getter; the host sets it (`setPluginLoginRequired` on `/internal`). It is ignored for a community plugin | `this.isLoginRequired = false` |
| `EventBus.emit` of `loadSettings`, `remoteSettingsApplied`, `satInfoBoxInit`, `satInfoBoxAddListeners`, `satInfoBoxFinal`, `satInfoBoxShown`, `updateDateTime`, `settingsMenuRefresh`, `onWatchlistUpdated` | None: host-raised, they throw `PluginApiHostEventError`. First-party hosts use `HostEventBus` from `/internal` | `EventBus.getInstance().emit(EventBusEvent.loadSettings)` |
| `EventBusEvent.userPreferencesApplied` (never raised since account settings moved to per-key sync) | `EventBusEvent.remoteSettingsApplied`, which carries the storage keys an account sync changed | `EventBus.getInstance().on(EventBusEvent.remoteSettingsApplied, (keys) => { if (keys.includes(StorageKey.COLOR_SCHEME)) { /* re-read */ } })` |
| `EventBus.emit(EventBusEvent.pluginActionUsed, id, subject)` and `emit(EventBusEvent.pluginFormSubmitted, id)` | `this.scope_.reportAction(subject?)` and `this.scope_.reportFormSubmitted()`; the id is the plugin's own | `EventBus.getInstance().emit(EventBusEvent.pluginActionUsed, 'Other')` |
| `EventBus.emit(EventBusEvent.updateDateTime, date)` after moving the clock | `jumpToTime(date)` alone: the clock raises `updateDateTime` itself, so a second emit duplicated the event | `jumpToTime(date)` |
| `EventBus.emit(EventBusEvent.settingsMenuRefresh)` | `requestSettingsMenuRefresh()` | `requestSettingsMenuRefresh()` |
| `EventBus.emit(EventBusEvent.onWatchlistUpdated, list)` | None for a plugin: the plugin that owns the watchlist raises it. Change the list through the `watchlist` capability (`addSat`, `removeSat`, `hasSat`, `getSatelliteIds`) | `getCapability('watchlist')?.addSat(id)` |
| `colorSchemeChanged` payload (the scheme instance), `scenarioBoundsChanged` and `scenarioUpdated` payload (scenario data) | A frozen `{ id, name }`; no payload | `(scheme) => scheme.someMethod()` |
| Derived `commandPalette`, `settingsContributions`, `statusBarItems`, `scenarioState` of a gated plugin with a closed gate | Empty lists, `{}`, and a `restore` that only adds a warning; results are frozen copies | `getCapability('scenarioState', 'GatedPlugin')?.restore(state, [])` |
| `KeyboardShortcutRegistry.clear`, `unregisterPlugin` | None: the host unregisters a plugin's shortcuts when it is destroyed. The rest of the registry is unchanged | `KeyboardShortcutRegistry.clear()` |
| `FeatureProviders.clear`, `snapshot`, `release`, `restore`, `set*(null)` | None: the host releases providers on destroy. `set*` takes a provider object and throws `TypeError` for `null` | `FeatureProviders.setNightToggle(null)` |
| `FocusTarget.getInstance().reset`, `setSelectionHandler`, `setPrimaryId` | `FocusTarget.getInstance().requestSelect(id)` or `selectSat(id)` | `FocusTarget.getInstance().setPrimaryId(id)` |
| `window.keepTrack`, `globalThis.keepTrack`, `window.settingsManager` (also through `self`, `top`, brackets, casts) | The helpers, read-only views and commands in `@keeptrack/plugin-api`. The boundary gate and `npm run plugin -- add` / `doctor` reject the access | `(window as any).keepTrack.api` |
| `@keeptrack/plugin-api/internal` path in a scaffolded `tsconfig.json` | Removed: a plugin cannot resolve it | `"@keeptrack/plugin-api/internal": [...]` |
| Plugin registered without a `pluginApi` match | A community plugin whose declared `pluginApi` range has another major than `PLUGIN_API_VERSION`, an unreadable range, or no `pluginApi` at all is not loaded: its code is not downloaded, the console names it and a localized notice is shown. A newer minor loads with a console warning. First-party plugins declare nothing | `"pluginApi": "^1.0.0"` on a 2.x host |

Subclass members, by owner:

| Removed or changed | Replacement | Example |
| --- | --- | --- |
| `KeepTrackPlugin.isLoginGateValid_` and `TopMenuPlugin.isLoginGateValid_` (public methods) | `isGateOpen()`; `isLoginGateValid_` is `protected` | `plugin.isLoginGateValid_()` |
| `TopMenuPlugin.loginGateOpenModal`, `TopMenuPlugin.loginGateTokenProvider`, `TopMenuPlugin.setLoginGateToken` (inherited statics of `KeepTrackPlugin`) | Host-only (`installLoginGateHost`, `setLoginGateToken` on `/internal`); `KeepTrackPlugin.requestSignIn()` | `TopMenuPlugin.setLoginGateToken(p, token)` |

## Render getters are wrapped views, typed event members, owned types (2.0)

`getDotsManager()`, `getOrbitManager()`, `getLineManager()`, `getColorSchemeManager()` and `getRenderer()` now return
frozen, null-prototype views that forward to the manager at call time, like the Ui, Sound, Hover and Scene services. The
per-frame typed arrays (`positionData`, `velocityData`, `inViewData`, `inSunData`, `colorData`) stay live and are typed
read-only (`ReadonlyFloat32Array`, `ReadonlyInt8Array`): plugins read them every frame, the layout is the contract, and a copy
per call would cost more than the read. Writes go through commands.

| Removed or changed | Replacement | Example |
| --- | --- | --- |
| `getRenderer().gl` and `.domElement` | Community plugins use host rendering services. First-party plugins use `getMainGraphics()` for dimensions and Three.js hooks for drawing. |
| `getRenderer().postProcessingManager` | First-party: `getMainPostProcessingBuffer()` from `/internal` | `getMainPostProcessingBuffer()` |
| `getColorSchemeManager().colorData` written to | First-party: `getHostColorData()` from `/internal`; community code reads `ColorSchemeService.colorData` (read-only) | `getHostColorData()` |
| `HostEventBus` plus manual `drawOptionalScenery` handler surgery | `snapshotOptionalScenery()`, `suspendOptionalScenery()`, `stripLateOptionalScenery(s)`, `restoreOptionalScenery(s)` from `/internal` | `const s = snapshotOptionalScenery();` |
| `getDotsManager()` and the other four returning the manager instance (`instanceof`, extra members) | The view: members listed on `DotsService`, `OrbitService`, `LineService`, `ColorSchemeService`, `RendererService` | `keepTrackApi.getOrbitManager().updateOrbitBuffer(id)` |
| `keepTrackApi.on`, `once`, `emit`, `emitAsync`, `unregister` typed `any` and unrestricted | Typed through `PluginEventMap`; same bus and restrictions as `EventBus.getInstance()` (a host-raised event throws `PluginApiHostEventError`) | `keepTrackApi.on(EventBusEvent.update, (dt) => {})` |
| `keepTrackApi.checkIfLoaded` typed `any` | `(pluginId: string) => boolean` | `keepTrackApi.checkIfLoaded('SatInfoBox')` |
| `EngineEventMap` from the host | `PluginEventMap` (owned by the facade; `EngineEventMap` stays as an alias) | `PluginEventMap[EventBusEvent.update]` |
| `gl-matrix` `vec3`, `vec4`, `mat4` in service types | `PluginVec3`, `PluginVec4`, `PluginMat4`, `IndexedNumbers` from `/rendering`; gl-matrix values still satisfy them | `const v: PluginVec3 = [0, 0, 0];` |
| `i18next` export from `@keeptrack/plugin-api` | `getLanguage()`, `setLanguage(code)`, `onLanguageChange(fn)`, `t7e(key)`, `pluginT7e(key)` | `getLanguage()` |
| `KeepTrackPlugin.bottomIconImg`, `addBottomIcon(icon)`, `addUtilityIcon(icon)` typed with the node `Module` type | `string` (an image URL) | `this.addBottomIcon(iconUrl)` |
| Moon classes (`AnalyticMoon`, `PlanetMoon`) protected `parent_` typed `CelestialBody` | `MoonParent`, a four-member view | `this.parent_.position` |
| Declaration closure snapshot (`api-declaration-closure.snapshot.txt`) | `api-declaration-closure.allowlist.txt`: only shrinks; supabase, i18next and node `module` may not appear | n/a |
| Signature snapshot hid protected members and printed `__@iterator@NNN` | Protected members are recorded as `protected name`; well-known symbols as `[Symbol.iterator]` | n/a |
| `EventBus.emit(EventBusEvent.cameraTypeChanged, name)` after `setCameraMode` | `switchCameraMode(type)` changes the mode and raises the notice itself; `cameraTypeChanged` is host-raised and can still be heard | `switchCameraMode(CameraType.FIXED_TO_SAT_ECI);` |
| `EventBus.emit(EventBusEvent.filterChanged)` after changing an object filter | `notifyObjectFilterChanged()`; `filterChanged` is host-raised and can still be heard | `notifyObjectFilterChanged();` |
| `EventBusEvent.changeSensorMarkers`, `PluginEventMap.changeSensorMarkers`, `EngineEventMap.changeSensorMarkers` | Removed: the host never listened and no plugin did; use the sensor commands or your own event | n/a |
| `ViewportLayout` as a TypeScript enum (`ViewportLayout.PIP` as a type) | `ViewportLayout` is a constant object with the same string values plus a union type of the same name; `ViewportLayout.PIP` is still a value, the enum member types are gone | `const layout: ViewportLayout = ViewportLayout.PIP;` |
| `PlanetColors` typed by the engine table, `CameraViewportRect` and `SwathParams` declared in engine files | Declared in the plugin API with the same shape (`PlanetColors` is a read-only record of `[r, g, b, a]` by body name) | `const c = PlanetColors.MARS;` |
