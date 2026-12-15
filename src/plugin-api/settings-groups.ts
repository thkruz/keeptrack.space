/**
 * Settings command groups: which keys each `update*Settings` command may change. Dependency-free (types only) so
 * tooling such as the managers codemod can load it outside the app.
 */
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
] as const satisfies readonly SettingsKey[];
/** Rendering quality: textures, god rays, clouds, high-quality pipeline, screenshot size. */
export const GRAPHICS_SETTING_KEYS = [
  'cloudEvolutionStrength',
  'cloudLayer2d',
  'cloudLayer2dShadingStrength',
  'cloudLayer2dShadowStrength',
  'cloudMaxOpacity',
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
  'maxZoomDistance',
  'minZoomDistance',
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
] as const satisfies readonly SettingsKey[];
