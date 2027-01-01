/**
 * Settings command groups: which keys each `update*Settings` command may change. Dependency-free (types only) so
 * tooling such as the managers codemod can load it outside the app.
 */
import type { FilterPluginSettings } from '@app/engine/core/engine-settings';
import type { SettingsKey } from './settings';

/** What the globe and overlays draw, and how labels and hover behave. */
export const DISPLAY_SETTING_KEYS = [
  'enableHoverOrbits',
  'enableHoverOverlay',
  'isBlackEarth',
  'isDisableLaunchSites',
  'isDisablePlanets',
  'isDisableSensors',
  'isDisableStars',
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
  'isDrawMilkyWay',
  'isDrawNightAsDay',
  'isDrawOrbits',
  'isDrawPoliticalLabels',
  'isDrawPoliticalMap',
  'isDrawSun',
  'isDrawSwath',
  'isDrawSwathFieldOfRegard',
  'isGraySkybox',
  'isOrbitCruncherInEcf',
  'isSatLabelModeOn',
  'isShowEpochAge',
  'isShowObjectLabels',
  'isShowSensorLabels',
  'isSkipTleInterpolation',
  'isUseSunTexture',
  'covarianceConfidenceLevel',
  'flagDecalScale',
  'numberOfEcfOrbitsToDraw',
  'orbitEclipseAlpha',
  'orbitFadeFactor',
  'satLabelMode',
  'sizeOfSun',
  'theme',
  'themeNightLightsGain',
  'drawCameraWidget',
  'isDrawBumpMap',
  'isDrawOrbitEclipse',
  'isDrawSpecMap',
  'isDrawTrailingOrbits',
  'isEarthAmbientLighting',
  'isEarthGrayScale',
  'isEciOnHover',
  'isShowConfidenceLevels',
  'isShowNextPass',
  'showOrbitThroughEarth',
  'orbitGroupAlpha',
  'orbitSegments',
] as const satisfies readonly SettingsKey[];
/** Rendering quality: textures, god rays, clouds, high-quality pipeline, screenshot size. */
export const GRAPHICS_SETTING_KEYS = [
  'auroraVolumeQuality',
  'autoExposure',
  'cloudEvolutionStrength',
  'cloudLayer2d',
  'cloudLayer2dShadingStrength',
  'cloudLayer2dShadowStrength',
  'cloudMaxOpacity',
  'cloudSimQuality',
  'earthBumpTextureQuality',
  'earthCloudTextureQuality',
  'earthDayTextureQuality',
  'earthNightTextureQuality',
  'earthSpecTextureQuality',
  'earthTextureStyle',
  'godraysDecay',
  'godraysDensity',
  'godraysExposure',
  'godraysIlluminationDecay',
  'godraysSamples',
  'godraysWeight',
  'graphicsQuality',
  'groundDetail',
  'hiResHeight',
  'hiResWidth',
  'hqAtmosphere',
  'hqCloudAmount',
  'hqClouds',
  'hqFilmicTonemap',
  'hqOceanGlint',
  'hqSoftTerminator',
  'isDisableGodrays',
  'milkyWayTextureQuality',
  'oceanQuality',
  'satelliteShadowQuality',
  'temporalAntialiasing',
  'terrainReliefExaggeration',
] as const satisfies readonly SettingsKey[];
/** Search box limits and scope. */
export const SEARCH_SETTING_KEYS = [
  'isShowDecayedInSearch',
  'isShowVimpelInSearch',
  'minimumSearchCharacters',
  'searchLimit',
  'searchableFields',
  'searchableTypes',
] as const satisfies readonly SettingsKey[];
/** Camera limits and motion preferences, and the body the camera centres on. */
export const CAMERA_SETTING_KEYS = [
  'cameraMovementSpeed',
  'cameraMovementSpeedMin',
  'centerBody',
  'isAutoRotateD',
  'isAutoRotateL',
  'isAutoRotateR',
  'isAutoRotateU',
  'isCompensateForEarthRotation',
  'isFocusOnSatelliteWhenSelected',
  'isSmoothCameraTransitions',
  'maxZoomDistance',
  'minZoomDistance',
  'autoPanSpeed',
  'autoRotateSpeed',
  'autoZoomSpeed',
  'isAutoPanD',
  'isAutoPanL',
  'isAutoPanR',
  'isAutoPanU',
  'isAutoZoomIn',
  'isAutoZoomOut',
] as const satisfies readonly SettingsKey[];
/** The observer's own location (geolocation) and the GPS elevation mask used for DOP. */
export const OBSERVER_SETTING_KEYS = ['geolocation', 'geolocationUsed', 'gpsElevationMask'] as const satisfies readonly SettingsKey[];
/** App behaviour flags a plugin legitimately toggles (demo mode, onboarding, colorbox, selection lock, ads, extra catalog). */
export const BEHAVIOR_SETTING_KEYS = [
  'isAutoStart',
  'isDemoModeOn',
  'isDisableOnboarding',
  'isDisableSelectSat',
  'isEnableJscCatalog',
  'isPreventColorboxClose',
  'isShowAds',
  'isDisableToasts',
  'isFreezePropRateOnDrag',
] as const satisfies readonly SettingsKey[];

/**
 * The settings plugins change with a key chosen at runtime (a toggle table, a saved-scenario key list, a texture
 * quality select), the only keys {@link updateSetting} accepts. A closed list, not every group key: a key joins it
 * only when a plugin binds a control or a restore loop to it. Every key here is also in one group above, whose
 * validation it goes through.
 */
export const RUNTIME_SETTING_KEYS = [
  // video-director: direction toggles and speed inputs
  'isAutoPanD',
  'isAutoPanL',
  'isAutoPanR',
  'isAutoPanU',
  'isAutoRotateD',
  'isAutoRotateL',
  'isAutoRotateR',
  'isAutoRotateU',
  'isAutoZoomIn',
  'isAutoZoomOut',
  'autoPanSpeed',
  'autoRotateSpeed',
  'autoZoomSpeed',
  // graphics-menu (OSS): earth and orbit toggles
  'isBlackEarth',
  'isEarthGrayScale',
  'isEarthAmbientLighting',
  'isDrawNightAsDay',
  'isDrawGraticule',
  'isDrawPoliticalMap',
  'isDrawOrbitEclipse',
  // graphics-menu (Pro): earth texture quality selects
  'earthBumpTextureQuality',
  'earthCloudTextureQuality',
  'earthDayTextureQuality',
  'earthNightTextureQuality',
  'earthSpecTextureQuality',
  // settings-menu: boolean toggles
  'drawCameraWidget',
  'enableHoverOverlay',
  'isCompensateForEarthRotation',
  'isDisableToasts',
  'isDrawInCoverageLines',
  'isDrawOrbits',
  'isDrawTrailingOrbits',
  'isEciOnHover',
  'isFreezePropRateOnDrag',
  'isOrbitCruncherInEcf',
  'isShowConfidenceLevels',
  'isShowNextPass',
] as const satisfies readonly SettingsKey[];

/**
 * Every object-type filter (`settingsManager.filter` keys). The app starts with an empty filter block and fills keys
 * on first use, so the allowed keys cannot be read from the live object.
 */
export const FILTER_SETTING_KEYS = [
  'xGEOSatellites',
  'vLEOSatellites',
  'operationalPayloads',
  'nonOperationalPayloads',
  'rocketBodies',
  'debris',
  'unknownType',
  'groundSensors',
  'launchFacilities',
  'starlinkSatellites',
  'hEOSatellites',
  'mEOSatellites',
  'gEOSatellites',
  'lEOSatellites',
  'unitedStates',
  'unitedKingdom',
  'france',
  'germany',
  'japan',
  'china',
  'india',
  'russia',
  'uSSR',
  'southKorea',
  'australia',
  'otherCountries',
  'vimpelSatellites',
  'celestrakSatellites',
  'celestrakSupSatellites',
  'satnogsSatellites',
  'notionalSatellites',
] as const satisfies readonly (keyof FilterPluginSettings)[];

/** Compile-time check that {@link FILTER_SETTING_KEYS} lists every filter key. */
export type MissingFilterKeys_ = Exclude<keyof FilterPluginSettings, (typeof FILTER_SETTING_KEYS)[number]>;
const FILTER_KEYS_COMPLETE_: [MissingFilterKeys_] extends [never] ? true : MissingFilterKeys_ = true;

void FILTER_KEYS_COMPLETE_;
