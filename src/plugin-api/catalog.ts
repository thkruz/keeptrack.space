/**
 * `@keeptrack/plugin-api/catalog`: the object catalog and the data that describes it.
 *
 * Satellite, missile and OEM objects, the catalog manager, the sensor catalog, groups, the watchlist, country, launch-site and time-zone data. Re-exports of the app modules, so `instanceof` keeps working.
 *
 * Versioned together with `@keeptrack/plugin-api` (`PLUGIN_API_VERSION`).
 *
 * @packageDocumentation
 */

export { apiFetch, getApiKeyRevision } from '@app/app/data/api-fetch';
/** Catalog export. */
export type { JsSat, KeepTrackTLEFile } from '@app/app/data/catalog-loader';
export { LaunchSite } from '@app/app/data/catalog-manager/LaunchFacility';
/** Which catalog is loaded, and when an object's element set was received from its feed. */
export { type CatalogProvenance, getCatalogProvenance, getElsetReceivedAt } from '@app/app/data/catalog-provenance';
export { CatalogSearch } from '@app/app/data/catalog-search';
export {
  buildCountryCodeGroups,
  country2flagIcon,
  countryCodeList,
  countryFlagIconMap,
  countryNameList,
  getCountryDisplayName,
  getCountryMapList,
} from '@app/app/data/catalogs/countries';
export { type FlagSource, resolveFlagKey } from '@app/app/data/catalogs/flag-resolver';
export { launchSites } from '@app/app/data/catalogs/launch-sites';
export { ownerCodeMap } from '@app/app/data/catalogs/owner-codes';
/** Unwrap an API detail reply. */
export { unwrapApiDetail } from '@app/app/data/catalogs/sat-detail-service';
/** Sensor group tables. */
export { fetchSensorGroups, getSensorGroupHeader, getSensorGroupTopLinkName, type SensorGroup, sensorGroups } from '@app/app/data/catalogs/sensor-groups';
export { sensors } from '@app/app/data/catalogs/sensors';
export { stars } from '@app/app/data/catalogs/stars';
export { fetchJson } from '@app/app/data/fetch-json';
export { GroupType, getCountryGroupValues } from '@app/app/data/object-group';
export { operatorKey } from '@app/app/data/operators/operator-resolver';
export { type ScenarioData } from '@app/app/data/scenario-window';
export { hasRealSccNum, isSyntheticVimpel } from '@app/app/data/synthetic-vimpel';
export { type WatchlistDelegate, type WatchlistEntry } from '@app/app/data/watchlist-store';
export { type OemCovarianceMatrix, type OemDataBlock, type OemHeader, type OemMetadata, OemSatellite, type ParsedOem } from '@app/app/objects/oem-satellite';
export { OemSlotAllocator } from '@app/app/objects/oem-slot-allocator';
export { type OrbitPhase, OrbitPhaseType, PhasedOrbitSatellite } from '@app/app/objects/phased-orbit-satellite';
export {
  buildCustomSensorParams,
  type CustomSensorFormValues,
  customSensorFormFromSensor,
  customSensorSubmitKey,
  DUPLICATE_SUBMIT_WINDOW_MS,
  isStepBinMask,
  parseMask,
  validateCustomSensor,
  windowCenter,
} from '@app/app/sensors/custom-sensor-core';
export {
  CUSTOM_SENSOR_DEFAULT_NAME,
  CUSTOM_SENSOR_OBJNAME_PREFIX,
  formatCustomSensorLocation,
  getCustomSensorDefaultDisplayName,
  isCustomSensor,
  resolveCustomSensorName,
} from '@app/app/sensors/custom-sensor-identity';
export {
  buildCustomSensorStore,
  type CustomSensorRecord,
  customSensorParamsFromRecord,
  parseCustomSensorStore,
  toCustomSensorRecord,
} from '@app/app/sensors/custom-sensor-persistence';
export {
  getSavedSite,
  getSavedSites,
  notifySavedSitesReloaded,
  onSavedSitesChanged,
  removeSavedSite,
  type SavedSite,
  saveSites,
} from '@app/app/sensors/custom-site-registry';
export {
  DISPLAY_TIME_ZONE_EVENT,
  describeZoneAt,
  describeZoneShort,
  displayZoneColumns,
  displayZoneHeaders,
  getDisplayTimeZone,
  getDisplayZoneChoices,
  isUtcZone,
  refreshDisplayTimeZone,
  setDisplayTimeZone,
} from '@app/app/sensors/display-time-zone';
export { formatInTimeZone, isValidTimeZone, normalizeTimeZone, resolveSiteTimeZone } from '@app/app/sensors/site-time-zone';
/** Search result types. */
export { type SearchResult, SearchResultType } from '@app/app/ui/search-manager';
/** Object text extraction. */
export { StringExtractor } from '@app/app/ui/string-extractor';
/** Browser geolocation helper (use the browser position as the custom sensor). */
export { UiGeolocation } from '@app/app/ui/ui-manager-geolocation';
/** Orbit confidence scores, bands and matching display colors. */
export { CONFIDENCE_BAND_CSS_COLOR, CONFIDENCE_THRESHOLDS, confidenceBand, getConfidence } from '@app/engine/data/orbit-confidence';
/** Position error of a satellite in km (1 sigma), measured or modeled, with its band. */
export { type MeasuredPositionError, POSITION_ERROR_BANDS_KM, type PositionError } from '@app/engine/data/position-error';
export { formatPositionErrorKm, getPositionError, type MeasuredPositionErrorLookup, setMeasuredPositionErrors } from '@app/engine/data/satellite-position-error';
export { getHostLabel, getStationModule } from '@app/engine/data/station-modules';
export { MissileObject } from '@app/engine/objects/MissileObject';
export { type DetailedSensorParams, RfSensor } from '@app/engine/sensors/DetailedSensor';
/** Catalog loading: TLE parsers for every plugin, and whole-catalog replacement for first-party catalog sources. */
export { type AsciiTleSat, type CatalogReplacement, canonicalSccKey, isTleText, parseTleText, replaceCatalog, tryParseTleText } from './catalog-loading';
export {
  AnalystSlotReservations,
  DeepSpaceDesignators,
  ScenarioWindow,
  type ScenarioWindowView,
  SensorNetworks,
  type SensorNetworkView,
  WatchlistStore,
  type WatchlistStoreView,
} from './catalog-views';
