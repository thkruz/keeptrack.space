/**
 * /////////////////////////////////////////////////////////////////////////////
 *
 * @Copyright (C) 2025 Kruczek Labs LLC
 *
 * KeepTrack is free software: you can redistribute it and/or modify it under the
 * terms of the GNU Affero General Public License as published by the Free Software
 * Foundation, either version 3 of the License, or (at your option) any later version.
 *
 * KeepTrack is distributed in the hope that it will be useful, but WITHOUT ANY WARRANTY;
 * without even the implied warranty of MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.
 * See the GNU Affero General Public License for more details.
 *
 * You should have received a copy of the GNU Affero General Public License along with
 * KeepTrack. If not, see <http://www.gnu.org/licenses/>.
 *
 * /////////////////////////////////////////////////////////////////////////////
 */

import type { MenuMode, SolarBody } from '@app/engine/core/interfaces';
import type { OfflineIconBehavior, SatLabelMode } from '@app/engine/core/leaf-types';
import type { Kilometers, Milliseconds, Radians } from '@app/engine/ootk/src/main';
import type { ColorSchemeColorMap } from '@app/engine/rendering/color-schemes/color-scheme';
import type { ObjectTypeColorSchemeColorMap } from '@app/engine/rendering/color-schemes/object-type-color-scheme';
import type {
  AtmosphereSettings,
  EarthBumpTextureQuality,
  EarthCloudTextureQuality,
  EarthDayTextureQuality,
  EarthNightTextureQuality,
  EarthSpecTextureQuality,
  EarthTextureStyle,
} from '@app/engine/rendering/draw-manager/earth-quality-enums';
import type { MilkyWayTextureQuality } from '@app/engine/rendering/draw-manager/skybox-sphere';
import type { SunTextureQuality } from '@app/engine/rendering/draw-manager/sun';

/**
 * Which object categories the filter menu shows. The app's filter-menu plugin owns the UI and
 * re-exports this type; the engine reads it through `settingsManager.filter` when colouring dots.
 */
export interface FilterPluginSettings {
  xGEOSatellites?: boolean;
  vLEOSatellites?: boolean;
  operationalPayloads?: boolean;
  nonOperationalPayloads?: boolean;
  rocketBodies?: boolean;
  debris?: boolean;
  unknownType?: boolean;
  groundSensors?: boolean;
  launchFacilities?: boolean;
  starlinkSatellites?: boolean;
  hEOSatellites?: boolean;
  mEOSatellites?: boolean;
  gEOSatellites?: boolean;
  lEOSatellites?: boolean;
  unitedStates?: boolean;
  unitedKingdom?: boolean;
  france?: boolean;
  germany?: boolean;
  japan?: boolean;
  china?: boolean;
  india?: boolean;
  russia?: boolean;
  uSSR?: boolean;
  southKorea?: boolean;
  australia?: boolean;
  otherCountries?: boolean;
  vimpelSatellites?: boolean;
  celestrakSatellites?: boolean;
  celestrakSupSatellites?: boolean;
  satnogsSatellites?: boolean;
  notionalSatellites?: boolean;
}

/** Per-plugin switches the engine's plugin base class reads. The app's PluginConfiguration has the same fields. */
export type EnginePluginConfiguration = {
  enabled: boolean;
  menuMode?: number[];
  order?: number;
  hideBottomIcon?: boolean;
};

/**
 * The engine's view of the plugin map. The app's KeepTrackPluginsConfiguration names every plugin it
 * ships; the engine only looks entries up by plugin id. The app stores `false` for a plugin it switched off
 * wholesale (SettingsManager.disableAllPlugins), so the record value allows it.
 */
export type EnginePluginsConfiguration = Partial<Record<string, EnginePluginConfiguration | false>>;

/**
 * The settings the engine reads. The app's SettingsManager supplies them (settings.ts checks at compile
 * time that it satisfies this interface and binds the singleton with {@link bindEngineSettings}).
 * Field types match SettingsManager's; add a field here when engine code starts reading a new setting.
 */
export interface EngineSettings {
  // core
  catalogReferenceTime: number | null;
  centerBody: SolarBody;
  changeTimeWithKeyboardAmountBig: Milliseconds;
  changeTimeWithKeyboardAmountSmall: Milliseconds;
  disableDefaultContextMenu: boolean;
  disableNormalEvents: boolean;
  disableWindowScroll: boolean;
  disableWindowTouchMove: boolean;
  disableZoomControls: boolean;
  filter: FilterPluginSettings;
  installDirectory: string;
  isAllowRightClick: boolean;
  isDemoModeOn: boolean;
  isDisableGpuPicking: boolean;
  isDisableKeyboard: boolean;
  isDisableLoginGate: boolean;
  isDisableSounds: boolean;
  isFreezePropRateOnDrag: boolean;
  isGlobalErrorTrapOn: boolean;
  isShowDebris: boolean;
  isShowPayloads: boolean;
  isShowRocketBodies: boolean;
  lastInteractionTime: number;
  lastSearchResults: number[];
  noCatalogOnLoad: boolean;
  offlineIconBehavior: OfflineIconBehavior;
  offlineMode: boolean;
  plugins: EnginePluginsConfiguration;
  propRate: number;
  simulationTime: Date | null;
  // data
  isDisableLaunchSites: boolean;
  /** Do not fetch or draw the deep-space probes (Voyager, New Horizons and so on). */
  isDisableDeepSpaceProbes?: boolean;
  isDisableSensors: boolean;
  isDisablePropagationWorkers: boolean;
  staleGpThresholdHours: number;
  // performance
  cruncherReady: boolean;
  dotsOnScreen: number;
  dotsPerColor: number;
  isDrawLess: boolean;
  /** Restore the saved map texture (LAST_MAP); the Earth also re-applies it when an account sync changes it. */
  isLoadLastMap: boolean;
  lowPerf: boolean;
  maxLabels: number;
  minimumDrawDt: Milliseconds;
  // graphics
  canvasPixelRatio: number;
  cloudEvolutionStrength: number;
  cloudMaxOpacity: number;
  debugMobilePicking: boolean;
  earthBumpTextureQuality: EarthBumpTextureQuality;
  earthCloudTextureQuality: EarthCloudTextureQuality;
  earthDayTextureQuality: EarthDayTextureQuality;
  earthNightBrightness: number;
  /** Night-lights gain set by the colour theme at runtime (not saved); multiplies earthNightBrightness. */
  themeNightLightsGain: number;
  earthNightTextureQuality: EarthNightTextureQuality;
  earthNumLatSegs: number;
  earthNumLonSegs: number;
  earthSpecTextureQuality: EarthSpecTextureQuality;
  earthTextureStyle: EarthTextureStyle;
  flagDecalAlpha: number;
  flagDecalScale: number;
  isAsyncHoverPickEnabled: boolean;
  isBlackEarth: boolean;
  isDisableAsyncReadPixels: boolean;
  isDisableGodrays: boolean;
  isDisablePerformanceDowngrade: boolean;
  isDisablePlanets: boolean;
  isDisableSkybox: boolean;
  isDrawAtmosphere: AtmosphereSettings;
  isDrawAurora: boolean;
  isDrawBumpMap: boolean;
  isDrawCloudsMap: boolean;
  isDrawEarth: boolean;
  isDrawFlagDecals: boolean;
  isDrawGraticule: boolean;
  isDrawMilkyWay: boolean;
  milkyWayBoost: number;
  isDrawNightAsDay: boolean;
  isDrawPoliticalLabels: boolean;
  isDrawPoliticalMap: boolean;
  isDrawSelectionGlow: boolean;
  isDrawSpecMap: boolean;
  isDrawSun: boolean;
  isEarthAmbientLighting: boolean;
  isEarthGrayScale: boolean;
  isFlagDecalsFeatureEnabled: boolean;
  isGraySkybox: boolean;
  isPreserveDrawingBuffer: boolean;
  rendererBackend: 'auto' | 'webgpu' | 'webgl2';
  isSkipTleInterpolation: boolean;
  isThreeEnabled: boolean;
  isUseSunTexture: boolean;
  meshEarthshineStrength: number;
  meshLightFloor: number;
  meshOverride: string | null;
  meshRotation: { x: number; y: number; z: number };
  milkyWayTextureQuality: MilkyWayTextureQuality;
  modelsOnSatelliteViewOverride: boolean;
  noMeshManager: boolean;
  observerMarkerLla: { lat: number; lon: number } | null;
  pickingDotSize: string;
  satelliteShadowQuality: 'off' | 'low' | 'high';
  satShader: {
    /** The minimum zoom level at which large objects are displayed. */
    largeObjectMinZoom: number;
    /** The maximum zoom level at which large objects are displayed. */
    largeObjectMaxZoom: number;
    /** The minimum size of objects in the shader. */
    minSize: number;
    /** The maximum size of objects in the shader. */
    maxSize: number;
    /** The minimum size of objects in the shader when in planetarium mode. */
    minSizePlanetarium: number;
    /** The maximum size of objects in the shader when in planetarium mode. */
    maxSizePlanetarium: number;
    starMinSize: number;
    /** The maximum allowed size of objects in the shader. This value is dynamically changed based on zoom level. */
    maxAllowedSize: number;
    /** Whether or not to use dynamic sizing for objects in the shader. */
    isUseDynamicSizing: boolean;
    /** The scalar value used for dynamic sizing of objects in the shader. */
    dynamicSizeScalar: number;
    /** The size of stars and searched objects in the shader. */
    starSize: string;
    /** The distance at which objects start to grow in kilometers. Must be a float as a string for the GPU to read. This makes stars bigger than satellites. */
    distanceBeforeGrow: string;
    /** The blur radius factor used for satellites. */
    blurFactor1: string;
    /** The blur alpha factor used for satellites. */
    blurFactor2: string;
    /** The blur radius factor used for stars. */
    blurFactor3: string;
    /** The blur alpha factor used for stars. */
    blurFactor4: string;
    /** Fraction of the camera-to-dot range each dot is pulled toward the camera (along the view ray) before projection. Prevents the Earth sphere from slicing through the screen-facing point sprite when a dot sits on or just above the surface. Ray-aligned, so there is no parallax shift. Must be a float as a string for the GPU to read. */
    depthPullFactor: string;
    /** Hard cap (in km) on the camera-pull distance above. Because the pull is a fraction of the camera-to-dot range, zooming out makes an uncapped pull grow without bound and drag back-of-Earth dots forward until they bleed through the limb. The cap only needs to exceed the Earth sphere's faceting sagitta (~1.9 km at 128 segments), so 5 km always defeats slicing while keeping the far-zoom pull far too small to expose the back side. Must be a float as a string for the GPU to read. */
    depthPullMaxKm: string;
    /** Rendering style for the core satellite dot (DotStyle enum): 0 soft glow (legacy) | 1 solid disc | 2 ring | 3 diamond | 4 square. Applied live via the u_dotStyle uniform - no shader rebuild needed. */
    dotStyle: number;
    /** Draw identification markers around special dots: thin ring for search/group members, reticle for the selected object, halo for the hovered object. When false, those dots render as plain big dots (legacy behavior). */
    isStatusMarkers: boolean;
  };
  sizeOfSun: number;
  sunTextureQuality: SunTextureQuality;
  terrainReliefExaggeration: number;
  zFar: number;
  // ui
  activeMenuMode: MenuMode;
  drawerFooter: { version?: string; links?: { key: string; href: string; label: string }[] } | null;
  drawerGroupNames: Record<string, string> | null;
  offlineBannerText: string | null;
  hiddenCommands: string[];
  disableUI: boolean;
  hiResHeight: number | null;
  hiResWidth: number | null;
  isAlwaysHidePropRate: boolean;
  isAutoResizeCanvas: boolean;
  isDisableBottomMenu: boolean;
  isDisableClearLinesRmb: boolean;
  isDisableSearchBox: boolean;
  isEmbedMode: boolean;
  isMobileModeEnabled: boolean;
  legalLines: string[] | null;
  isOrbitOverlayVisible: boolean;
  isPreventColorboxClose: boolean;
  isShowObjectLabels: boolean;
  isShowSatNameNotOrbit: boolean | null;
  isShowSensorLabels: boolean;
  minTimeBetweenSatLabels: Milliseconds;
  notificationHistoryLimit: number;
  satLabelMode: SatLabelMode;
  startWithFocus: boolean;
  updateHoverDelayLimitBig: number;
  updateHoverDelayLimitSmall: number;
  // camera
  autoPanSpeed: number;
  autoRotateSpeed: number;
  autoZoomSpeed: number;
  cameraMovementSpeed: number;
  cameraMovementSpeedMin: number;
  cameraTransitionDuration: number;
  disableCameraControls: boolean;
  fieldOfView: Radians;
  fieldOfViewLerpSpeed: number;
  fieldOfViewMax: Radians;
  fieldOfViewMin: Radians;
  fieldOfViewSatellite: Radians;
  fpsForwardSpeed: number;
  fpsPitchRate: number;
  fpsRotateRate: number;
  fpsSideSpeed: number;
  fpsVertSpeed: number;
  fpsYawRate: number;
  initZoomLevel: number;
  isAutoPanD: boolean;
  isAutoPanL: boolean;
  isAutoPanR: boolean;
  isAutoPanU: boolean;
  isAutoRotateD: boolean;
  isAutoRotateL: boolean;
  isAutoRotateR: boolean;
  isAutoRotateU: boolean;
  isAutoZoomIn: boolean;
  isAutoZoomOut: boolean;
  isCompensateForEarthRotation: boolean;
  isDragging: boolean;
  isLocalRotateEnabled: boolean;
  isSmoothCameraTransitions: boolean;
  isZoomStopsRotation: boolean;
  isZoomStopsSnappedOnSat: boolean;
  maxZoomDistance: Kilometers;
  minDistanceFromSatellite: Kilometers;
  minZoomDistance: Kilometers;
  momentumDamping: number;
  nearZoomLevel: Kilometers;
  touchCameraMovementSpeed: number;
  touchMomentumDamping: number;
  touchPinchSensitivity: number;
  zoomSpeed: number;
  // orbital
  coneDistanceFromEarth: Kilometers;
  isDrawCovarianceEllipsoid: boolean;
  isDrawSwath: boolean;
  isDrawSwathFieldOfRegard: boolean;
  isOrbitCruncherInEcf: boolean;
  lineScanMinEl: number;
  lineScanSpeedRadar: number;
  lineScanSpeedSat: number;
  orbitFadeFactor: number;
  orbitSegments: number;
  propagatorBackend: 'sgp4' | 'sgp4-wasm' | 'sgp4-xp-wasm';
  startWithOrbitsDisplayed: boolean;
  swathLiftKm: Kilometers;
  // color
  colors: ColorSchemeColorMap & ObjectTypeColorSchemeColorMap;
  defaultColorScheme: string;
  hoverColor: [number, number, number, number];
  orbitSelectColor2: [number, number, number, number];
  selectedColor: [number, number, number, number];
  selectedColorFallback: [number, number, number, number];
}

/**
 * The live settings object. An ES module live binding: importers see the object once the app has
 * called {@link bindEngineSettings}, which settings.ts does right after it creates its singleton.
 * Read it inside functions, never at module load.
 */
export let settingsManager: EngineSettings;

/** Called by the app with its settings singleton before any engine code runs. */
export const bindEngineSettings = (settings: EngineSettings): void => {
  settingsManager = settings;
};

/** A plugin's settings entry, or undefined when it has none or the app switched the plugin off with `false`. */
export const getPluginConfig = (id: string): EnginePluginConfiguration | undefined => {
  const entry = settingsManager.plugins?.[id];

  return entry === false ? undefined : entry;
};
