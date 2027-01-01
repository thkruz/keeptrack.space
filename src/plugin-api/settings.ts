/**
 * App settings: a read-only view and grouped update commands (Plugin API 2.0, v14 decision 2).
 *
 * `settings` is a live, read-only view of the app settings with the same property names as `settingsManager`, so
 * migrating a read is a receiver swap: `settingsManager.searchLimit` becomes `settings.searchLimit`. It lists only
 * the fields first-party plugins read or write (inventory: `npm run pro -- plugin-api-managers`). Nested objects and
 * arrays come back as read-only proxies of the live values (no copy, writes throw); sets come back as copies.
 *
 * Writes go through one command per meaning (display, graphics, search, camera limits, colours, filters, observer
 * location, app behaviour, a plugin's own settings). Each command takes a typed partial patch over its own key list,
 * validates every value before writing any (a wrong type, an unknown key, a non-finite number or a value outside an
 * enum throws and writes nothing), writes, and emits `EventBusEvent.settingsUpdated` with the group and the keys that
 * changed. Commands do not persist, as a plain assignment did not: call {@link saveSettings} where the code called
 * `SettingsManager.preserveSettings()`.
 */

import type { ClassificationString } from '@app/app/ui/classification';
import type { FilterPluginSettings } from '@app/engine/core/engine-settings';
import { type MenuMode, type SensorGeolocation, SolarBody } from '@app/engine/core/interfaces';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { EventBus } from '@app/engine/events/event-bus';
import { EventBusEvent } from '@app/engine/events/event-bus-events';
import type { StorageKey } from '@app/engine/persistence/storage-key';
import type { GraphicsQualityLevel } from '@app/engine/plugins/core/plugin-capabilities';
import type { ColorSchemeColorMap } from '@app/engine/rendering/color-schemes/color-scheme';
import type { ObjectTypeColorSchemeColorMap } from '@app/engine/rendering/color-schemes/object-type-color-scheme';
import {
  AtmosphereSettings,
  type EarthBumpTextureQuality,
  type EarthCloudTextureQuality,
  type EarthDayTextureQuality,
  type EarthNightTextureQuality,
  type EarthSpecTextureQuality,
  type EarthTextureStyle,
} from '@app/engine/rendering/draw-manager/earth-quality-enums';
import type { MilkyWayTextureQuality } from '@app/engine/rendering/draw-manager/skybox-sphere';
import type { DeepReadonly } from '@app/engine/utils/deep-readonly';
import { errorManagerInstance } from '@app/engine/utils/errorManager';
import type { KeepTrackPluginsConfiguration } from '@app/plugins/keeptrack-plugins-configuration';
import type { OfflineIconBehavior, SearchableFields, SearchableTypes } from '@app/settings/core-settings';
import { settingsManager as appSettings_, SettingsManager } from '@app/settings/settings';
import { SatLabelMode, UI_THEME_IDS, type UiThemeId } from '@app/settings/ui-settings';
import type { Degrees, Kilometers, Milliseconds } from '@ootk/src/main';

export type { DeepReadonly } from '@app/engine/utils/deep-readonly';

/**
 * The app settings plugins may read. A public contract, written out field by field: adding a field is a minor
 * change, removing or retyping one is major.
 */
export interface SettingsView {
  /** Written by plugins (runtime-key control). */
  readonly isFreezePropRateOnDrag: boolean;
  /** Written by plugins (runtime-key control). */
  readonly isDisableToasts: boolean;
  /** Written by plugins (runtime-key control). */
  readonly isAutoZoomOut: boolean;
  /** Written by plugins (runtime-key control). */
  readonly isAutoZoomIn: boolean;
  /** Written by plugins (runtime-key control). */
  readonly isAutoPanU: boolean;
  /** Written by plugins (runtime-key control). */
  readonly isAutoPanR: boolean;
  /** Written by plugins (runtime-key control). */
  readonly isAutoPanL: boolean;
  /** Written by plugins (runtime-key control). */
  readonly isAutoPanD: boolean;
  /** Written by plugins (runtime-key control). */
  readonly autoZoomSpeed: number;
  /** Written by plugins (runtime-key control). */
  readonly autoPanSpeed: number;
  /** Written by plugins (runtime-key control). */
  readonly isEarthAmbientLighting: boolean;
  /** Written by plugins (runtime-key control). */
  readonly isDrawOrbitEclipse: boolean;
  /** Written by plugins (runtime-key control). */
  readonly isDrawBumpMap: boolean;
  /** Written by plugins (runtime-key control). */
  readonly drawCameraWidget: boolean;
  /** Read by plugins. */
  readonly activeMenuMode: MenuMode;
  /** Read by plugins. */
  readonly apiServer: string;
  /** Read by plugins. */
  readonly asteroidBeltObjectCount: number;
  /** Read by plugins (read and written). */
  readonly auroraVolumeQuality: 'off' | 'low' | 'high';
  /** Read by plugins (read and written). */
  readonly autoExposure: boolean;
  /** Read by plugins. */
  readonly autoRotateSpeed: number;
  /** Read by plugins (read and written). */
  readonly cameraMovementSpeed: number;
  /** Written by plugins. */
  readonly cameraMovementSpeedMin: number;
  /** Written by plugins. */
  readonly catalogReferenceTime: number | null;
  /** Read by plugins (read and written). */
  readonly centerBody: SolarBody;
  /** Read by plugins. */
  readonly classificationStr: ClassificationString | null;
  /** Read by plugins (read and written). */
  readonly cloudEvolutionStrength: number;
  /** Read by plugins (read and written). */
  readonly cloudLayer2d: boolean;
  /** Read by plugins (read and written). */
  readonly cloudLayer2dShadingStrength: number;
  /** Read by plugins (read and written). */
  readonly cloudLayer2dShadowStrength: number;
  /** Read by plugins (read and written). */
  readonly cloudMaxOpacity: number;
  /** Read by plugins (read and written). */
  readonly cloudSimQuality: 'off' | 'low' | 'medium' | 'high';
  /** Read by plugins. */
  readonly colorSchemeInstances: DeepReadonly<{
    ObjectTypeColorScheme: { enabled: boolean };
    CountryColorScheme: { enabled: boolean };
    RcsColorScheme: { enabled: boolean };
    ReentryRiskColorScheme: { enabled: boolean };
    MissionColorScheme: { enabled: boolean };
    ConfidenceColorScheme: { enabled: boolean };
    OrbitalPlaneDensityColorScheme: { enabled: boolean };
    SpatialDensityColorScheme: { enabled: boolean };
    SunlightColorScheme: { enabled: boolean };
    GpAgeColorScheme: { enabled: boolean };
    SourceColorScheme: { enabled: boolean };
    VelocityColorScheme: { enabled: boolean };
    StarlinkColorScheme: { enabled: boolean };
    SmallSatColorScheme: { enabled: boolean };
    CovarianceColorScheme: { enabled: boolean };
    VisualMagnitudeColorScheme: { enabled: boolean };
  }>;
  /** Read by plugins (read and written). */
  readonly colors: DeepReadonly<ColorSchemeColorMap & ObjectTypeColorSchemeColorMap>;
  /** Read by plugins. */
  readonly copyrightOveride: boolean;
  /** Read by plugins (read and written). */
  readonly covarianceConfidenceLevel: number;
  /** Read by plugins. */
  readonly cruncherReady: boolean;
  /** Read by plugins. */
  readonly dataSources: DeepReadonly<{
    tle: string;
    externalTLEs: string;
    externalTLEsOnly: boolean;
    tleDebris: string;
    vimpel: string;
    stars: string;
    constellations: string;
    covariance: string;
    orgs: string;
    vmagDatabase: string;
    satDetail: string;
    isSupplementExternal: boolean;
  }>;
  /** Read by plugins (read and written). */
  readonly debugMobilePicking: boolean;
  /** Read by plugins. */
  readonly defaultColorScheme: string;
  /** Read by plugins. */
  readonly disableUI: boolean;
  /** Read by plugins (read and written). */
  readonly earthBumpTextureQuality: EarthBumpTextureQuality;
  /** Read by plugins (read and written). */
  readonly earthCloudTextureQuality: EarthCloudTextureQuality;
  /** Read by plugins (read and written). */
  readonly earthDayTextureQuality: EarthDayTextureQuality;
  /** Read by plugins (read and written). */
  readonly earthNightTextureQuality: EarthNightTextureQuality;
  /** Read by plugins (read and written). */
  readonly earthSpecTextureQuality: EarthSpecTextureQuality;
  /** Read by plugins (read and written). */
  readonly earthTextureStyle: EarthTextureStyle;
  /** Read by plugins (read and written). */
  readonly enableHoverOrbits: boolean;
  /** Read by plugins (read and written). */
  readonly enableHoverOverlay: boolean;
  /** Read by plugins (read and written). */
  readonly filter: DeepReadonly<FilterPluginSettings>;
  /** Read by plugins (read and written). */
  readonly flagDecalScale: number;
  /** Read by plugins (read and written). */
  readonly geolocation: DeepReadonly<SensorGeolocation>;
  /** Read by plugins (read and written). */
  readonly geolocationUsed: boolean;
  /** Read by plugins (read and written). */
  readonly godraysDecay: number;
  /** Read by plugins (read and written). */
  readonly godraysDensity: number;
  /** Read by plugins (read and written). */
  readonly godraysExposure: number;
  /** Read by plugins (read and written). */
  readonly godraysIlluminationDecay: number;
  /** Read by plugins (read and written). */
  readonly godraysSamples: number;
  /** Read by plugins (read and written). */
  readonly godraysWeight: number;
  /** Read by plugins (read and written). */
  readonly gpsElevationMask: Degrees;
  /** Written by plugins. */
  readonly graphicsQuality: GraphicsQualityLevel;
  /** Read by plugins (read and written). */
  readonly groundDetail: 'off' | 'low' | 'high';
  /** Ids of commands that the command list leaves out. A `*` at the end stands for any rest. */
  readonly hiddenCommands: DeepReadonly<string[]>;
  /** Written by plugins. */
  readonly hiResHeight: number | null;
  /** Read by plugins (read and written). */
  readonly hiResWidth: number | null;
  /** Read by plugins (read and written). */
  readonly hqAtmosphere: string | null;
  /** Read by plugins (read and written). */
  readonly hqCloudAmount: number | null;
  /** Read by plugins (read and written). */
  readonly hqClouds: string | null;
  /** Read by plugins (read and written). */
  readonly hqFilmicTonemap: boolean;
  /** Read by plugins (read and written). */
  readonly hqOceanGlint: boolean;
  /** Read by plugins (read and written). */
  readonly hqSoftTerminator: boolean;
  /** Read by plugins. */
  readonly installDirectory: string;
  /** Read by plugins (read and written). */
  readonly isAutoRotateD: boolean;
  /** Read by plugins (read and written). */
  readonly isAutoRotateL: boolean;
  /** Read by plugins (read and written). */
  readonly isAutoRotateR: boolean;
  /** Read by plugins (read and written). */
  readonly isAutoRotateU: boolean;
  /** Written by plugins. */
  readonly isAutoStart: boolean;
  /** Read by plugins (read and written). */
  readonly isBlackEarth: boolean;
  /** Read by plugins. */
  readonly isBlockPersistence: boolean;
  /** Read by plugins (read and written). */
  readonly isCompensateForEarthRotation: boolean;
  /** Read by plugins (read and written). */
  readonly isDemoModeOn: boolean;
  /** Read by plugins (read and written). */
  readonly isDisableGodrays: boolean;
  /** Written by plugins. */
  readonly isDisableLaunchSites: boolean;
  /** Read by plugins (read and written). */
  readonly isDisableLoginGate: boolean;
  /** Read by plugins (read and written). */
  readonly isDisableOnboarding: boolean;
  /** Read by plugins (read and written). */
  readonly isDisablePlanets: boolean;
  /** Read by plugins (read and written). */
  readonly isDisableSelectSat: boolean | null;
  /** Written by plugins. */
  readonly isDisableSensors: boolean;
  /** Written by plugins. */
  readonly isDisableStars: boolean;
  /** Read by plugins. */
  readonly isDisableTelemetry: boolean;
  /** Read by plugins (read and written). */
  readonly isDisableTimeMachineToasts: boolean;
  /** Read by plugins (read and written). */
  readonly isDrawAsteroidBelt: boolean;
  /** Read by plugins (read and written). */
  readonly isDrawAtmosphere: AtmosphereSettings;
  /** Read by plugins (read and written). */
  readonly isDrawAurora: boolean;
  /** Read by plugins (read and written). */
  readonly isDrawCloudsMap: boolean;
  /** Read by plugins (read and written). */
  readonly isDrawCovarianceEllipsoid: boolean;
  /** Read by plugins (read and written). */
  readonly isDrawEarth: boolean;
  /** Read by plugins (read and written). */
  readonly isDrawFlagDecals: boolean;
  /** Read by plugins (read and written). */
  readonly isDrawFlatMapTerminator: boolean;
  /** Read by plugins (read and written). */
  readonly isDrawGraticule: boolean;
  /** Read by plugins (read and written). */
  readonly isDrawInCoverageLines: boolean;
  /** Read by plugins. */
  readonly isDrawLess: boolean;
  /** Read by plugins (read and written). */
  readonly isDrawMilkyWay: boolean;
  /** Read by plugins (read and written). */
  readonly isDrawNightAsDay: boolean;
  /** Read by plugins (read and written). */
  readonly isDrawOrbits: boolean;
  /** Read by plugins (read and written). */
  readonly isDrawPoliticalLabels: boolean;
  /** Read by plugins (read and written). */
  readonly isDrawPoliticalMap: boolean;
  /** Read by plugins. */
  readonly isDrawSpecMap: boolean;
  /** Read by plugins (read and written). */
  readonly isDrawSun: boolean;
  /** Read by plugins (read and written). */
  readonly isDrawSwath: boolean;
  /** Read by plugins (read and written). */
  readonly isDrawSwathFieldOfRegard: boolean;
  /** Read by plugins. */
  readonly isDrawTrailingOrbits: boolean;
  /** Read by plugins. */
  readonly isEarthGrayScale: boolean;
  /** Read by plugins. */
  readonly isEciOnHover: boolean;
  /** Read by plugins. */
  readonly isEmbedMode: boolean;
  /** Read by plugins (read and written). */
  readonly isEnableJscCatalog: boolean;
  /** Read by plugins. */
  readonly isFlagDecalsFeatureEnabled: boolean;
  /** Read by plugins (read and written). */
  readonly isFocusOnSatelliteWhenSelected: boolean;
  /** False when the camera jumps instead of gliding, for example for people who ask for less motion. */
  readonly isSmoothCameraTransitions: boolean;
  /** Read by plugins (read and written). */
  readonly isGraySkybox: boolean;
  /** Read by plugins. */
  readonly isLimitedGamepadControls: boolean;
  /** Read by plugins. */
  readonly isLoadLastMap: boolean;
  /** Read by plugins. */
  readonly isLoadLastSensor: boolean;
  /** Read by plugins. */
  readonly isMissionDataEnabled: boolean;
  /** Read by plugins. */
  readonly isMobileModeEnabled: boolean;
  /** Read by plugins (read and written). */
  readonly isOrbitCruncherInEcf: boolean;
  /** Written by plugins. */
  readonly isPreventColorboxClose: boolean;
  /** Read by plugins (read and written). */
  readonly isSatLabelModeOn: boolean;
  /** Read by plugins (read and written). */
  readonly isShowAds: boolean;
  /** Read by plugins. */
  readonly isShowConfidenceLevels: boolean;
  /** Read by plugins (read and written). */
  readonly isShowDecayedInSearch: boolean;
  /** Read by plugins (read and written). */
  readonly isShowEpochAge: boolean;
  /** Read by plugins. */
  readonly isShowNextPass: boolean;
  /** Read by plugins (read and written). */
  readonly isShowObjectLabels: boolean;
  /** Read by plugins. */
  readonly isShowSecondaryLogo: boolean;
  /** Read by plugins (read and written). */
  readonly isShowSensorLabels: boolean;
  /** Read by plugins. */
  readonly isShowStatusBar: boolean;
  /** Read by plugins (read and written). */
  readonly isShowVimpelInSearch: boolean;
  /** Written by plugins. */
  readonly isSkipTleInterpolation: boolean;
  /** Read by plugins. */
  readonly isUseJdayOnTopMenu: boolean;
  /** Written by plugins. */
  readonly isUseSunTexture: boolean;
  /** Read by plugins. */
  readonly isWatchlistTopMenuNotification: boolean;
  /** Written by plugins. */
  readonly lastGamepadMovement: number;
  /** Read by plugins (read and written). */
  readonly lastMapUpdateTime: number;
  /** Read by plugins. */
  readonly lastSearch: DeepReadonly<string | string[]>;
  /** Read by plugins. */
  readonly lastSearchResults: DeepReadonly<number[]>;
  /** Read by plugins. */
  readonly loopTimeMachine: boolean;
  /** Read by plugins (read and written). */
  readonly mapHeight: number;
  /** Read by plugins (read and written). */
  readonly mapWidth: number;
  /** Read by plugins. */
  readonly maxAnalystSats: number;
  /** Read by plugins. */
  readonly maxMissiles: number;
  /** Read by plugins (read and written). */
  readonly maxZoomDistance: Kilometers;
  /** Read by plugins (read). */
  readonly milkyWayBoost: number;
  /** Read by plugins (read and written). */
  readonly milkyWayTextureQuality: MilkyWayTextureQuality;
  /** Read by plugins (read and written). */
  readonly minZoomDistance: Kilometers;
  /** Read by plugins (read and written). */
  readonly minimumSearchCharacters: number;
  /** Read by plugins. */
  readonly nearZoomLevel: Kilometers;
  /** Read by plugins (read and written). */
  readonly numberOfEcfOrbitsToDraw: number;
  /** Read by plugins (read and written). */
  readonly oceanQuality: 'off' | 'low' | 'high';
  /** Read by plugins. */
  readonly offlineIconBehavior: OfflineIconBehavior;
  /** Read by plugins. */
  readonly offlineMode: boolean;
  /** Read by plugins (read and written). */
  readonly orbitEclipseAlpha: number;
  /** Read by plugins (read and written). */
  readonly orbitFadeFactor: number;
  /** Read by plugins. */
  readonly orbitGroupAlpha: number;
  /** Read by plugins. */
  readonly orbitSegments: number;
  /** Read by plugins (read and written). */
  readonly plugins: DeepReadonly<KeepTrackPluginsConfiguration>;
  /** Read by plugins (read and written). */
  readonly satelliteShadowQuality: 'off' | 'low' | 'high';
  /** Read by plugins (read and written). */
  readonly temporalAntialiasing: 'off' | 'performance' | 'quality';
  /** Read by plugins (read and written). */
  readonly satLabelMode: SatLabelMode;
  /** Read by plugins (read and written). */
  readonly satShader: DeepReadonly<{
    largeObjectMinZoom: number;
    largeObjectMaxZoom: number;
    minSize: number;
    maxSize: number;
    minSizePlanetarium: number;
    maxSizePlanetarium: number;
    starMinSize: number;
    maxAllowedSize: number;
    isUseDynamicSizing: boolean;
    dynamicSizeScalar: number;
    starSize: string;
    distanceBeforeGrow: string;
    blurFactor1: string;
    blurFactor2: string;
    blurFactor3: string;
    blurFactor4: string;
    depthPullFactor: string;
    depthPullMaxKm: string;
    dotStyle: number;
    isStatusMarkers: boolean;
  }>;
  /** Read by plugins (read and written). */
  readonly searchLimit: number;
  /** Read by plugins (read and written). */
  readonly searchableFields: DeepReadonly<SearchableFields>;
  /** Read by plugins (read and written). */
  readonly searchableTypes: DeepReadonly<SearchableTypes>;
  /** Read by plugins (read and written). */
  readonly selectedColor: DeepReadonly<[number, number, number, number]>;
  /** Read by plugins (read and written). */
  readonly selectedColorFallback: DeepReadonly<[number, number, number, number]>;
  /** Read by plugins. */
  readonly showOrbitThroughEarth: boolean;
  /** Read by plugins (read and written). */
  readonly sizeOfSun: number;
  /** Read by plugins. */
  readonly telemetryServer: string;
  /** Read by plugins (read and written). */
  readonly terrainReliefExaggeration: number;
  /** Read by plugins (read and written). */
  readonly theme: UiThemeId;
  /** Written by plugins. */
  readonly themeNightLightsGain: number;
  /** Read by plugins. */
  readonly timeMachineDelay: Milliseconds;
  /** Read by plugins. */
  readonly timeMachineDelayAtPresentDay: Milliseconds;
  /** Read by plugins. */
  readonly timeMachineLongToast: boolean;
  /** The Time Machine toast text for a two-digit year, or false for the default text (a settings-override hook). */
  readonly timeMachineString: (yearStr: string) => string | boolean;
  /** Read by plugins. */
  readonly urlOverriddenSettingKeys: ReadonlySet<StorageKey>;
  /** Read by plugins. */
  readonly userServer: string;
  /** Read by plugins. */
  readonly videoBitsPerSecond: number;
}

/** Keys of {@link SettingsView}. */
export type SettingsKey = keyof SettingsView;

import {
  BEHAVIOR_SETTING_KEYS,
  CAMERA_SETTING_KEYS,
  DISPLAY_SETTING_KEYS,
  FILTER_SETTING_KEYS,
  GRAPHICS_SETTING_KEYS,
  OBSERVER_SETTING_KEYS,
  SEARCH_SETTING_KEYS,
} from './settings-groups';

export {
  BEHAVIOR_SETTING_KEYS,
  CAMERA_SETTING_KEYS,
  DISPLAY_SETTING_KEYS,
  GRAPHICS_SETTING_KEYS,
  OBSERVER_SETTING_KEYS,
  SEARCH_SETTING_KEYS,
} from './settings-groups';

type Mutable<T> = { -readonly [P in keyof T]: T[P] };
type Patch<K extends SettingsKey> = Partial<Mutable<Pick<SettingsView, K>>>;

// ---------------------------------------------------------------------------------------------- groups

export type DisplaySettings = Patch<(typeof DISPLAY_SETTING_KEYS)[number]>;
export type GraphicsSettingsPatch = Patch<(typeof GRAPHICS_SETTING_KEYS)[number]>;
export type SearchSettings = Patch<(typeof SEARCH_SETTING_KEYS)[number]>;
export type CameraSettingsPatch = Patch<(typeof CAMERA_SETTING_KEYS)[number]>;
export type ObserverSettings = Patch<(typeof OBSERVER_SETTING_KEYS)[number]>;
export type BehaviorSettings = Patch<(typeof BEHAVIOR_SETTING_KEYS)[number]>;
/** Group names carried by the `settingsUpdated` event. */
export type SettingsGroup = 'display' | 'graphics' | 'search' | 'camera' | 'observer' | 'behavior' | 'colors' | 'filter' | 'plugin';

// ---------------------------------------------------------------------------------------------- validation

type Validator = (value: unknown, next: Record<string, unknown>) => string | null;

const enumOf =
  (values: readonly unknown[]): Validator =>
  (v) =>
    values.includes(v) ? null : `must be one of ${values.join(', ')}`;
const positive: Validator = (v) => (typeof v === 'number' && v > 0 ? null : 'must be a positive number');
const integerIn =
  (min: number, max: number): Validator =>
  (v) =>
    Number.isInteger(v) && (v as number) >= min && (v as number) <= max ? null : `must be an integer from ${min} to ${max}`;
const integerAtLeast =
  (min: number): Validator =>
  (v) =>
    Number.isInteger(v) && (v as number) >= min ? null : `must be an integer of at least ${min}`;

/**
 * Extra rules beyond "same type as the current value". A bound must admit every value first-party code writes:
 * the controls, the presets (darkClouds and startalk set searchLimit 100000), URL parameters (`ecf=0` turns ECF
 * orbits off) and plugins that widen a limit to fit their results (breakups, missile raids).
 */
const RULES: Partial<Record<SettingsKey, Validator>> = {
  satLabelMode: enumOf(Object.values(SatLabelMode)),
  theme: enumOf(UI_THEME_IDS),
  // The camera can also center on a spacecraft, which is named by its key in the scene ("Voyager 1").
  centerBody: (v, next) => (Object.hasOwn(ServiceLocator.getScene()?.deepSpaceSatellites ?? {}, String(v)) ? null : enumOf(Object.values(SolarBody))(v, next)),
  isDrawAtmosphere: enumOf(Object.values(AtmosphereSettings).filter((v) => typeof v === 'number')),
  graphicsQuality: enumOf(['low', 'medium', 'high', 'ultra']),
  searchLimit: integerAtLeast(1),
  minimumSearchCharacters: integerIn(1, 10),
  numberOfEcfOrbitsToDraw: integerIn(0, 10),
  minZoomDistance: (v, next) =>
    positive(v, next) ?? ((v as number) < ((next.maxZoomDistance as number | undefined) ?? Number.POSITIVE_INFINITY) ? null : 'must be below maxZoomDistance'),
  maxZoomDistance: (v, next) => positive(v, next) ?? ((v as number) > ((next.minZoomDistance as number | undefined) ?? 0) ? null : 'must be above minZoomDistance'),
};

// The module instance plugins imported before 2.0 (in the app it is also the global; test environments replace the global).
const live_ = (): Record<string, unknown> => appSettings_ as unknown as Record<string, unknown>;

/**
 * Keys whose type in {@link SettingsView} includes `null` (null is their default and means "not set"): a write may
 * set them back to null. Kept in step with the view by a unit test.
 */
export const NULLABLE_SETTING_KEYS: readonly SettingsKey[] = [
  'catalogReferenceTime',
  'classificationStr',
  'hiResHeight',
  'hiResWidth',
  'hqAtmosphere',
  'hqCloudAmount',
  'hqClouds',
  'isDisableSelectSat',
];

function typeError_(key: string, value: unknown, current: unknown): string | null {
  if (value === null || value === undefined) {
    return current === null || (value === null && (NULLABLE_SETTING_KEYS as readonly string[]).includes(key)) ? null : 'must not be null';
  }
  if (current === null || current === undefined) {
    return null;
  }
  if (typeof value !== typeof current) {
    return `must be a ${typeof current}`;
  }
  if (typeof value === 'number' && !Number.isFinite(value)) {
    return 'must be finite';
  }
  if (Array.isArray(current) !== Array.isArray(value)) {
    return Array.isArray(current) ? 'must be an array' : 'must not be an array';
  }

  return null;
}

/** Validate a whole patch, then write it, then emit once. Nothing is written when any key fails. */
function applyPatch_(group: SettingsGroup, allowed: readonly string[], patch: object, target: Record<string, unknown> = live_()): string[] {
  const entries = Object.entries(patch);
  const errors: string[] = [];
  const next = { ...target, ...patch } as Record<string, unknown>;

  for (const [key, value] of entries) {
    if (!allowed.includes(key)) {
      errors.push(`${key} is not a ${group} setting`);
      continue;
    }
    const problem = typeError_(key, value, target[key]) ?? RULES[key as SettingsKey]?.(value, next) ?? null;

    if (problem) {
      errors.push(`${key} ${problem} (got ${JSON.stringify(value)})`);
    }
  }
  if (errors.length > 0) {
    throw new RangeError(`Settings not changed: ${errors.join('; ')}`);
  }
  const changed: string[] = [];

  for (const [key, value] of entries) {
    if (!Object.is(target[key], value)) {
      target[key] = Array.isArray(value) ? [...value] : value;
      changed.push(key);
    }
  }
  if (changed.length > 0) {
    EventBus.getInstance().emit(EventBusEvent.settingsUpdated, group, changed);
  }

  return changed;
}

// ---------------------------------------------------------------------------------------------- commands

/** Change what the globe and overlays draw. Returns the keys that changed. Does not persist; see {@link saveSettings}. */
export function updateDisplaySettings(patch: DisplaySettings): string[] {
  return applyPatch_('display', DISPLAY_SETTING_KEYS, patch);
}

/** Change rendering quality settings. The renderer picks texture changes up on its next reload, as before. */
export function updateGraphicsSettings(patch: GraphicsSettingsPatch): string[] {
  return applyPatch_('graphics', GRAPHICS_SETTING_KEYS, patch);
}

/** Change search limits and scope. */
export function updateSearchSettings(patch: SearchSettings): string[] {
  return applyPatch_('search', SEARCH_SETTING_KEYS, patch);
}

/** Change camera limits, motion preferences and the centre body. Zoom limits are checked against each other. */
export function updateCameraSettings(patch: CameraSettingsPatch): string[] {
  return applyPatch_('camera', CAMERA_SETTING_KEYS, patch);
}

/** Change the observer location and GPS elevation mask. */
export function updateObserverSettings(patch: ObserverSettings): string[] {
  return applyPatch_('observer', OBSERVER_SETTING_KEYS, patch);
}

/** Change app behaviour flags (demo mode, onboarding, selection lock, ...). */
export function updateBehaviorSettings(patch: BehaviorSettings): string[] {
  return applyPatch_('behavior', BEHAVIOR_SETTING_KEYS, patch);
}

/** RGBA colour, components 0 to 1. */
export type RgbaColor = readonly [number, number, number, number];

/**
 * The colour keys a write may target: the base keys already in `colors`, plus every key a colour scheme has registered.
 * A scheme declares its own keys (`uniqueColorTheme`) and adds them to `colors` when it is constructed; the set is read
 * from the live scheme instances at call time, so a scheme the app adds later is covered without a list here.
 */
function registeredColorKeys_(colors: Record<string, unknown>): Set<string> {
  const keys = new Set(Object.keys(colors));
  const manager = ServiceLocator.getColorSchemeManager();

  for (const scheme of Object.values(manager?.colorSchemeInstances ?? {})) {
    const declared = (scheme.constructor as { uniqueColorTheme?: Record<string, unknown> }).uniqueColorTheme ?? {};

    for (const key of [...Object.keys(declared), ...Object.keys(scheme.colorTheme ?? {})]) {
      keys.add(key);
    }
  }

  return keys;
}
const isRgba_ = (v: unknown): boolean => Array.isArray(v) && v.length === 4 && v.every((c) => typeof c === 'number' && c >= 0 && c <= 1);

/**
 * Change object colours: entries of `colors` (by colour key) and the selection colours. Each value is an RGBA tuple
 * with components 0 to 1. A colour key must be a base key or one a colour scheme has registered; any other key throws.
 * Colour schemes pick the change up on their next recolour.
 */
export function updateObjectColors(patch: { colors?: Readonly<Record<string, RgbaColor>>; selectedColor?: RgbaColor; selectedColorFallback?: RgbaColor }): string[] {
  const colors = live_().colors as Record<string, unknown>;
  const allowed = registeredColorKeys_(colors);
  const bad = [
    ...Object.entries(patch.colors ?? {})
      .filter(([k, v]) => !allowed.has(k) || !isRgba_(v))
      .map(([k]) => `colors.${k}`),
    ...(['selectedColor', 'selectedColorFallback'] as const).filter((k) => patch[k] !== undefined && !isRgba_(patch[k])),
  ];

  if (bad.length > 0) {
    throw new RangeError(`Settings not changed: ${bad.join(', ')} must be a known colour key (a base key or one a colour scheme registered) with an RGBA tuple of 0..1 values`);
  }
  const changed = applyPatch_('colors', [...Object.keys(colors), ...Object.keys(patch.colors ?? {})], patch.colors ?? {}, colors).map((k) => `colors.${k}`);
  const top: Record<string, RgbaColor> = {};

  for (const k of ['selectedColor', 'selectedColorFallback'] as const) {
    if (patch[k]) {
      top[k] = patch[k];
    }
  }

  return [...changed, ...applyPatch_('colors', ['selectedColor', 'selectedColorFallback'], top)];
}

/**
 * Apply stored or external settings one entry at a time through a validating command (`updateDisplaySettings`,
 * `updateFilterSettings`, ...). An entry the command rejects is skipped with one warning naming `source`, and the
 * remaining entries still apply. For restore paths (persisted settings, saved scenarios, share links, imported files),
 * where one bad or outdated stored value must not abort the rest. `undefined` entries are skipped silently (nothing
 * stored). Returns the keys that were skipped because the command rejected them.
 */
export function applySettingsEach<P extends object>(update: (patch: P) => unknown, patch: Readonly<P>, source: string): string[] {
  const skipped: string[] = [];

  for (const [key, value] of Object.entries(patch)) {
    if (value === undefined) {
      continue;
    }
    try {
      update({ [key]: value } as P);
    } catch (error) {
      skipped.push(key);
      errorManagerInstance.warn(`${source}: skipped ${key}: ${(error as Error).message}`);
    }
  }

  return skipped;
}

/** Turn object-type filters on or off (`filter` keys). Unknown filter keys throw. */
export function updateFilterSettings(patch: Partial<Record<keyof FilterPluginSettings, boolean>>): string[] {
  const filter = live_().filter as Record<string, unknown>;
  const notBoolean = Object.entries(patch).filter(([, value]) => typeof value !== 'boolean');

  if (notBoolean.length > 0) {
    throw new RangeError(`Settings not changed: ${notBoolean.map(([key]) => key).join(', ')} must be a boolean`);
  }

  return applyPatch_('filter', FILTER_SETTING_KEYS, patch, filter).map((k) => `filter.${k}`);
}

/**
 * Change a plugin's own settings block, `settingsManager.plugins[configKey]`. Only keys the block already has may be
 * set, each with the type of its current value; `enabled` cannot be changed here (the plugin manager owns loading).
 */
export function updatePluginSettings(configKey: keyof KeepTrackPluginsConfiguration & string, patch: Readonly<Record<string, unknown>>): string[] {
  const block = (live_().plugins as Record<string, Record<string, unknown> | undefined>)[configKey];

  if (!block) {
    throw new RangeError(`Settings not changed: no plugin settings block "${configKey}"`);
  }
  const allowed = Object.keys(block).filter((k) => k !== 'enabled');

  return applyPatch_('plugin', allowed, patch, block).map((k) => `plugins.${configKey}.${k}`);
}

/** Persist the current settings (the same as the app's own save after a settings-menu change). */
export function saveSettings(): void {
  SettingsManager.preserveSettings();
}

// ---------------------------------------------------------------------------------------------- read-only view

const READONLY_ERROR = 'settings is read-only; use the update*Settings commands';
const proxies_ = new WeakMap<object, object>();

function readOnly_<T>(value: T): T {
  if (value === null || typeof value !== 'object') {
    return value;
  }
  if (value instanceof Date) {
    return new Date(value.getTime()) as T;
  }
  if (value instanceof Set) {
    return new Set(value) as T;
  }
  if (value instanceof Map) {
    return new Map(value) as T;
  }
  const cached = proxies_.get(value);

  if (cached) {
    return cached as T;
  }
  const proxy = new Proxy(value, {
    get: (t, p, r) => readOnly_(Reflect.get(t, p, r)),
    set: () => {
      throw new TypeError(READONLY_ERROR);
    },
    defineProperty: () => {
      throw new TypeError(READONLY_ERROR);
    },
    deleteProperty: () => {
      throw new TypeError(READONLY_ERROR);
    },
  });

  proxies_.set(value, proxy);

  return proxy;
}

const VIEW_KEYS_ = new Set<string>([
  'isFreezePropRateOnDrag',
  'isDisableToasts',
  'isAutoZoomOut',
  'isAutoZoomIn',
  'isAutoPanU',
  'isAutoPanR',
  'isAutoPanL',
  'isAutoPanD',
  'autoZoomSpeed',
  'autoPanSpeed',
  'isEarthAmbientLighting',
  'isDrawOrbitEclipse',
  'isDrawBumpMap',
  'drawCameraWidget',
  'activeMenuMode',
  'apiServer',
  'asteroidBeltObjectCount',
  'auroraVolumeQuality',
  'autoExposure',
  'autoRotateSpeed',
  'cameraMovementSpeed',
  'cameraMovementSpeedMin',
  'catalogReferenceTime',
  'centerBody',
  'classificationStr',
  'cloudEvolutionStrength',
  'cloudLayer2d',
  'cloudLayer2dShadingStrength',
  'cloudLayer2dShadowStrength',
  'cloudMaxOpacity',
  'cloudSimQuality',
  'colorSchemeInstances',
  'colors',
  'copyrightOveride',
  'covarianceConfidenceLevel',
  'cruncherReady',
  'dataSources',
  'debugMobilePicking',
  'defaultColorScheme',
  'disableUI',
  'earthBumpTextureQuality',
  'earthCloudTextureQuality',
  'earthDayTextureQuality',
  'earthNightTextureQuality',
  'earthSpecTextureQuality',
  'earthTextureStyle',
  'enableHoverOrbits',
  'enableHoverOverlay',
  'filter',
  'flagDecalScale',
  'geolocation',
  'geolocationUsed',
  'godraysDecay',
  'godraysDensity',
  'godraysExposure',
  'godraysIlluminationDecay',
  'godraysSamples',
  'godraysWeight',
  'gpsElevationMask',
  'graphicsQuality',
  'groundDetail',
  'hiddenCommands',
  'hiResHeight',
  'hiResWidth',
  'hqAtmosphere',
  'hqCloudAmount',
  'hqClouds',
  'hqFilmicTonemap',
  'hqOceanGlint',
  'hqSoftTerminator',
  'installDirectory',
  'isAutoRotateD',
  'isAutoRotateL',
  'isAutoRotateR',
  'isAutoRotateU',
  'isAutoStart',
  'isBlackEarth',
  'isBlockPersistence',
  'isCompensateForEarthRotation',
  'isDemoModeOn',
  'isDisableGodrays',
  'isDisableLaunchSites',
  'isDisableLoginGate',
  'isDisableOnboarding',
  'isDisablePlanets',
  'isDisableSelectSat',
  'isDisableSensors',
  'isDisableStars',
  'isDisableTelemetry',
  'isDisableTimeMachineToasts',
  'isDrawAsteroidBelt',
  'isDrawAtmosphere',
  'isDrawAurora',
  'isDrawCloudsMap',
  'isDrawCovarianceEllipsoid',
  'isDrawEarth',
  'isDrawFlagDecals',
  'isDrawFlatMapTerminator',
  'isDrawGraticule',
  'isDrawInCoverageLines',
  'isDrawLess',
  'isDrawMilkyWay',
  'isDrawNightAsDay',
  'isDrawOrbits',
  'isDrawPoliticalLabels',
  'isDrawPoliticalMap',
  'isDrawSpecMap',
  'isDrawSun',
  'isDrawSwath',
  'isDrawSwathFieldOfRegard',
  'isDrawTrailingOrbits',
  'isEarthGrayScale',
  'isEciOnHover',
  'isEmbedMode',
  'isEnableJscCatalog',
  'isFlagDecalsFeatureEnabled',
  'isFocusOnSatelliteWhenSelected',
  'isGraySkybox',
  'isLimitedGamepadControls',
  'isLoadLastMap',
  'isLoadLastSensor',
  'isMissionDataEnabled',
  'isMobileModeEnabled',
  'isOrbitCruncherInEcf',
  'isPreventColorboxClose',
  'isSatLabelModeOn',
  'isShowAds',
  'isShowConfidenceLevels',
  'isShowDecayedInSearch',
  'isShowEpochAge',
  'isShowNextPass',
  'isShowObjectLabels',
  'isShowSecondaryLogo',
  'isShowSensorLabels',
  'isShowStatusBar',
  'isShowVimpelInSearch',
  'isSkipTleInterpolation',
  'isSmoothCameraTransitions',
  'isUseJdayOnTopMenu',
  'isUseSunTexture',
  'isWatchlistTopMenuNotification',
  'lastGamepadMovement',
  'lastMapUpdateTime',
  'lastSearch',
  'lastSearchResults',
  'loopTimeMachine',
  'mapHeight',
  'mapWidth',
  'maxAnalystSats',
  'maxMissiles',
  'maxZoomDistance',
  'milkyWayBoost',
  'milkyWayTextureQuality',
  'minZoomDistance',
  'minimumSearchCharacters',
  'nearZoomLevel',
  'numberOfEcfOrbitsToDraw',
  'oceanQuality',
  'offlineIconBehavior',
  'offlineMode',
  'orbitEclipseAlpha',
  'orbitFadeFactor',
  'orbitGroupAlpha',
  'orbitSegments',
  'plugins',
  'satelliteShadowQuality',
  'temporalAntialiasing',
  'satLabelMode',
  'satShader',
  'searchLimit',
  'searchableFields',
  'searchableTypes',
  'selectedColor',
  'selectedColorFallback',
  'showOrbitThroughEarth',
  'sizeOfSun',
  'telemetryServer',
  'terrainReliefExaggeration',
  'theme',
  'themeNightLightsGain',
  'timeMachineDelay',
  'timeMachineDelayAtPresentDay',
  'timeMachineLongToast',
  'timeMachineString',
  'urlOverriddenSettingKeys',
  'userServer',
  'videoBitsPerSecond',
] satisfies readonly SettingsKey[]);

/** One view value: hooks (functions) are bound to the live settings, data goes through {@link readOnly_}. */
const viewValue_ = (key: string): unknown => {
  const live = live_();
  const value = live[key];

  return typeof value === 'function' ? (value as (...args: unknown[]) => unknown).bind(live) : readOnly_(value);
};

/**
 * The app settings, read-only and live. Reading a key outside {@link SettingsView} returns `undefined`. Available
 * from the first plugin hook on (the app creates its settings before any plugin loads).
 */
export const settings: SettingsView = new Proxy({} as SettingsView, {
  get: (_t, p) => (typeof p === 'string' && VIEW_KEYS_.has(p) ? viewValue_(p) : undefined),
  has: (_t, p) => typeof p === 'string' && VIEW_KEYS_.has(p),
  ownKeys: () => [...VIEW_KEYS_],
  getOwnPropertyDescriptor: (_t, p) => (typeof p === 'string' && VIEW_KEYS_.has(p) ? { configurable: true, enumerable: true, value: viewValue_(p), writable: false } : undefined),
  set: () => {
    throw new TypeError(READONLY_ERROR);
  },
  defineProperty: () => {
    throw new TypeError(READONLY_ERROR);
  },
  deleteProperty: () => {
    throw new TypeError(READONLY_ERROR);
  },
});
