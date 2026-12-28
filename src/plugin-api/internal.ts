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
 * - First-party commands: account and debug settings, and the graphics hooks (earth atmosphere and surface, cloud
 *   layer, scenery target, graphics re-init and frame timing, swath) the built-in graphics plugins install.
 * - Host slots (`attach...Host`): the built-in plugin that provides a piece of app UI registers itself here, so
 *   app and facade code call it without importing the plugin class. Each returns a `Disposable`.
 *
 * @packageDocumentation
 */

/** Whether the loaded catalog is too old for the clock to say LIVE. */
export { isCatalogOld } from '@app/app/data/catalog-freshness';
/**
 * The catalog loader: replaces the catalog for every plugin, so only the first-party plugins that own a catalog source
 * (import, browse, historic, scenario restore) reach it. Kind `store-owner`.
 */
export { CatalogLoader } from '@app/app/data/catalog-loader';
export { ScenarioWindow } from '@app/app/data/scenario-window';
export { WatchlistStore } from '@app/app/data/watchlist-store';
/** Controller menus, tool wheel and panel control; the gamepad plugin creates it and feeds it button presses. */
export { ControllerPanel } from '@app/app/ui/controller/controller-panel';
/** Host slot the selected-object info box plugin fills; facade helpers and search call it when present. */
export { attachSatInfoBoxHost } from '@app/app/ui/sat-info-box-host';
export { SatSelection } from '@app/app/ui/sat-selection';
export { Tooltips } from '@app/app/ui/tooltips';
/** Host slot the top menu plugin fills; app features add nav buttons and the plugin drawer lists them. */
export { attachTopMenuNavHost, getTopMenuNavItems, type TopMenuNavItem } from '@app/app/ui/top-menu-nav';
/** Lets a first-party view that covers the whole page stop and restart the drawing. */
export { getActiveEngine } from '@app/engine/core/host';
/**
 * The app's event bus class with the host operations (`unregisterAllEvents`, `disposeOwner`, `runAs`, `init`, the raw
 * `events` table and the hook-query `methods`). First-party only; the public `EventBus` subscribes and emits.
 */
export { PluginRegistry } from '@app/engine/core/plugin-registry';
/** Whether Pro-only content (HQ graphics, mesh packs) may load: first-party graphics gate, not a plugin decision. */
export { isProContentAllowed } from '@app/engine/core/pro-content-gate';
export { ServiceLocator } from '@app/engine/core/service-locator';
export { ShortcutOverrides } from '@app/engine/core/shortcut-overrides';
export { toAccountUserInfo } from '@app/engine/events/account-user';
export { EventBus as HostEventBus } from '@app/engine/events/event-bus';
export { PersistenceManager } from '@app/engine/persistence/persistence-manager';
export { enforceLoginGates, enforceLoginGatesAfterNextUpdate } from '@app/engine/plugins/core/login-gate-enforcer';
/**
 * First-party login-gate host: the account plugin installs the token provider and the sign-in modal opener, hands each gated
 * plugin its token, and closes gated plugins that are locked. Plugins cannot issue, read or forge a token, and cannot run
 * the enforcement; they ask `plugin.isGateOpen()` and `KeepTrackPlugin.requestSignIn()`.
 */
export { hasLoginGateToken, installLoginGateHost, setLoginGateToken } from '@app/engine/plugins/login-gate-host';
export {
  constructFirstPartyPlugin,
  isFirstPartyPluginClass,
  isFirstPartyPluginId,
  isPluginLoginRequired,
  markCommunityPlugin,
  markCommunityPluginClass,
  markFirstPartyPluginClass,
  registerFirstPartyPluginIds,
  setPluginLoginRequired,
  setUnregisteredPluginsFirstPartyForTests,
} from '@app/engine/plugins/plugin-access';
/** First-party plugin ids and their types for `requirePlugin_` / `optionalPlugin_`; see the augmentation note on the interface. Not public. */
export type { PluginApiMap } from '@app/engine/plugins/plugin-api-map';
export { checkDeclaredPluginApi } from '@app/engine/plugins/plugin-api-range';
/**
 * The real stores and registries behind the public read views, for the built-in plugin that runs the host side of the
 * feature (attach a delegate, clear, reset, persist).
 */
/**
 * GL building blocks: meshes, buffers, programs, shader materials, bodies that draw themselves and the earth, cloud and
 * scenery hook contexts. They hold a WebGL context in their members, so they are first-party only (graphics-hook pairs).
 */
export { BufferAttribute } from '@app/engine/rendering/buffer-attribute';
export { DepthManager } from '@app/engine/rendering/depth-manager';
export { type DotsShaderProviderConfig, type DotsShaderSettings, type IDotsShaderProvider } from '@app/engine/rendering/dots-shader-provider';
export { AnalyticMoon } from '@app/engine/rendering/draw-manager/celestial-bodies/analytic-moon';
export { Asteroid } from '@app/engine/rendering/draw-manager/celestial-bodies/asteroid';
export { registerDustField } from '@app/engine/rendering/draw-manager/celestial-bodies/body-registry';
export { GalileanMoon } from '@app/engine/rendering/draw-manager/celestial-bodies/galilean-moon';
export { PlanetMoon } from '@app/engine/rendering/draw-manager/celestial-bodies/planet-moon';
export type { StreamedMap, StreamedMapHook, StreamedMapView } from '@app/engine/rendering/draw-manager/celestial-bodies/streamed-map';
export { cloudEvolutionValues } from '@app/engine/rendering/draw-manager/cloud-evolution';
export { CustomMesh } from '@app/engine/rendering/draw-manager/custom-mesh';
export {
  type EarthAtmosphereBindContext,
  type EarthAtmosphereRenderHook,
  type EarthAtmosphereScenery,
  type EarthAuroraHook,
  type EarthCloudLayerContext,
  type EarthCloudLayerHook,
  type EarthLayerContext,
} from '@app/engine/rendering/draw-manager/earth';
export { type EarthSurfaceDrawContext, type EarthSurfaceOverlay } from '@app/engine/rendering/draw-manager/earth-surface-layers';
export { PoliticalMap } from '@app/engine/rendering/draw-manager/political-map';
export { type SkyBackgroundContext, type SkyBackgroundHook } from '@app/engine/rendering/draw-manager/skybox-sphere';
export { type ExclusiveView } from '@app/engine/rendering/exclusive-view';
export { cancelGraphicsTrial, failGraphicsTrial, hasGraphicsTrialFailed, passGraphicsTrial, startGraphicsTrial } from '@app/engine/rendering/graphics-trial';
export { Mesh } from '@app/engine/rendering/mesh';
export { GlbWorkerClient } from '@app/engine/rendering/mesh/loaders/glb-worker-client';
export { uploadPbrTextures } from '@app/engine/rendering/mesh/loaders/pbr-textures';
export { GLB_VERTEX_FLOATS } from '@app/engine/rendering/mesh/mesh-layout';
export { type SceneryExposureSettings } from '@app/engine/rendering/scenery-passes';
export { type SceneryTargetHook, type SceneryTargetSettings } from '@app/engine/rendering/scenery-target';
export { ShaderMaterial } from '@app/engine/rendering/shader-material';
export { type BodyGround, registerBodyGround } from '@app/engine/rendering/three/body-ground';
export type { DotExtension, DotPixelNodes, DotVertexNodes } from '@app/engine/rendering/three/dot-types';
export { registerDotExtension } from '@app/engine/rendering/three/dots';
export type { EffectMaker, EffectTools } from '@app/engine/rendering/three/effect-types';
export { getEffectLayer, registerThreeEffect } from '@app/engine/rendering/three/effects';
export type { PreparePass, ThreeEffect } from '@app/engine/rendering/three/fx/effect';
export { getSceneryLayer, registerSceneryLook } from '@app/engine/rendering/three/scenery';
export type { FinishView, SceneryFinish } from '@app/engine/rendering/three/scenery-finish';
export type { SceneryLookMaker } from '@app/engine/rendering/three/scenery-looks';
export type { SceneryPart } from '@app/engine/rendering/three/scenery-types';
export type { SurfaceShape } from '@app/engine/rendering/three/surface-types';
export { getSurfaceLayer } from '@app/engine/rendering/three/surfaces';
export { WebGlProgramHelper } from '@app/engine/rendering/webgl-program';
export { type NativeGpu } from '@app/engine/rendering/webgpu/webgpu-gl-context';
export { SimulationCleaners } from '@app/engine/simulation/simulation-cleaners';
export { NotificationHistoryStore } from '@app/engine/ui/notification-history-store';
/**
 * Install (or clear with null) the one product-analytics sink. First-party telemetry only: the sink sees every
 * plugin's events, and a second caller would replace the first.
 */
export { setAnalyticsSink } from '@app/engine/utils/analytics';
export { KeepTrackApi } from '@app/keepTrackApi';
/** The whole application object (first-party QA tooling only). Plugins read boot state with `isAppInitialized()` / `isAppReady()`. */
export { currentKeepTrack } from '@app/keeptrack-instance';
/**
 * Message protocols of the host web workers (azimuth-range heatmap, best pass, close objects, debris screening, field-of-view
 * prediction), types only. The worker scripts import these modules; they are not a public contract. The boundary checker
 * lets first-party plugin source import exactly these names as types (`import type`, or a per-name `type` modifier) with no
 * row in the exceptions file; its closed name list is generated from the type exports below. A value import fails.
 */
export type {
  AzRangeMsgCancel,
  AzRangeMsgStart,
  AzRangeMsgType,
  AzRangeOutError,
  AzRangeOutMsgType,
  AzRangeOutPartial,
  AzRangeOutResult,
  AzRangeTleEntry,
  AzRangeWorkerInMsg,
  AzRangeWorkerOutMsg,
} from '@app/webworker/az-range-heatmap-messages';
export type {
  BpMsgCancel,
  BpMsgStart,
  BpOutChunk,
  BpOutComplete,
  BpOutError,
  BpOutProgress,
  BpSatData,
  BpWorkerInMsg,
  BpWorkerMsgType,
  BpWorkerOutMsg,
  BpWorkerOutMsgType,
} from '@app/webworker/best-pass-messages';
export type {
  CoMsgCancel,
  CoMsgStartSearch,
  CoOutComplete,
  CoOutError,
  CoOutTcaChunk,
  CoOutVerified,
  CoResultRow,
  CoSatelliteData,
  CoSearchParams,
  CoTcaUpdate,
  CoWorkerInMsg,
  CoWorkerMsgType,
  CoWorkerOutMsg,
  CoWorkerOutMsgType,
} from '@app/webworker/close-objects-messages';
export type {
  DsMsgCancel,
  DsMsgStartScreening,
  DsOutChunk,
  DsOutComplete,
  DsOutError,
  DsOutProgress,
  DsResultRow,
  DsSatelliteData,
  DsSecondaryData,
  DsWorkerInMsg,
  DsWorkerMsgType,
  DsWorkerOutMsg,
  DsWorkerOutMsgType,
} from '@app/webworker/debris-screening-messages';
export type {
  FovPredCancelMsg,
  FovPredInitMsg,
  FovPredInMsg,
  FovPredMsgType,
  FovPredOutMsg,
  FovPredOutMsgType,
  FovPredOutProgressMsg,
  FovPredOutSweepMsg,
  FovPredTimeMsg,
} from '@app/webworker/fov-prediction-messages';
export { ACCOUNT_API_KEY_MAX_LENGTH, setAccountApiKey, setLoginGateBypass } from './account';
/** First-party account host commands (login-gate bypass, personal API key): never public, any plugin could unlock menus or swap the key. */
export { getAccountIdentity, setAccountIdentityReader } from './account-identity';
/**
 * Raw manager classes and instances. Moved off the public entry before 2.0: a plugin reads through `getCatalog()`,
 * `getSensors()`, `getGroups()`, `getInput()` and changes state with the command functions
 * (docs/plugin-api-migration.md). First-party code lists each use as an exact pair in
 * biome-plugins/first-party-plugin-api-exceptions.json.
 */
export { type BodyProviderBuild, type ProvidedBody, registerBodyProvider } from './body-provider';
/** First-party cross-plugin access: the live plugin by id and every loaded instance. Never public: an instance carries account state and write-capable members. */
export { resetCapabilitiesForTest } from './capabilities';
/** First-party graphics hooks: earth atmosphere and surface, cloud layer, scenery target, graphics re-init and timing, swath. */
export { type GroundCamera, mostPictureLayers, readGroundCamera, setDrawnGround, setGroundUnderCamera, setZoomFloor, turnGroundCamera, untiltGroundCamera } from './ground-camera';
export {
  type BorrowedCamera,
  bodySunDirection,
  borrowMainCamera,
  centeredBodyMatrix,
  clearSwath,
  type EarthAtmosphereProgram,
  type EarthTextureKind,
  followMoon,
  getEarthMapTextures,
  getEarthSurface,
  getGraphicsApiName,
  getHostColorData,
  getMainCanvas,
  getMainGlContext,
  getMainPostProcessingBuffer,
  getNativeGpu,
  getSwathTargetId,
  isEarthReady,
  isEarthTextureLoaded,
  isMilkyWayTextureLoaded,
  isSceneryTargetUsable,
  isSecondaryPane,
  type OptionalScenerySnapshot,
  presentMainCanvas,
  readMainViewPixels,
  refreshSwath,
  registerEarthSurfaceOverlay,
  reinitEarth,
  reinitSkybox,
  renderHostFrame,
  requireMainCanvas,
  requireMainGl,
  restoreOptionalScenery,
  setCloudAltitudeFade,
  setDebugMobilePicking,
  setDebugPickingOverlay,
  setEarthAtmosphere,
  setEarthAuroraHook,
  setEarthCloudLayerHook,
  setEarthCoverageOverlay,
  setEarthTextureStyle,
  setSceneryOnly,
  setSceneryTargetHook,
  setSkyBackgroundHook,
  setStreamedMapHook,
  setSwathParams,
  setSwathTarget,
  snapshotOptionalScenery,
  stripLateOptionalScenery,
  suspendOptionalScenery,
} from './internal-commands';
export { getLoadedPluginInstances } from './plugins';
/** The host renderer with its frame-loop members: first-party render passes only (exact pairs in the exceptions file). */
export { getHostRenderer, registerDotsShaderProvider } from './services-runtime';
