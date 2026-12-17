/**
 * `@keeptrack/plugin-api/analysis`: orbital maths, sensor passes and conjunction analysis.
 *
 * Re-exports of the engine and app analysis modules (`SatMath`, `SensorMath`, DOP, magnitude and RCS estimates, pass edges, conjunction results), so results and `instanceof` stay identical to the app's own.
 *
 * Versioned together with `@keeptrack/plugin-api` (`PLUGIN_API_VERSION`).
 *
 * @packageDocumentation
 */

/** Best-pass search: pure pass finding and scoring (also the engine behind the Best Pass and Polar plots). */
export {
  type BestPassDeps,
  type BestPassOptions,
  type BestPassResult,
  type CheckInViewFn,
  DEFAULT_MAX_RESULTS,
  EDGE_REFINE_MS,
  emptyPassRow,
  findPassesForSat,
  type GetRaeFn,
  normalizePassRows,
  type PassRae,
  type SunEciFn,
  scorePass,
  trackRaeFailure,
} from '@app/app/analysis/best-pass-calculator';
export { isBoundOrbitState, isPlausibleConjunction } from '@app/app/analysis/conjunction-plausibility';
export { buildGeoRegionIndex, findGeoRegion, type GeoRegionFeature, type GeoRegionIndex, getGeoRegionName } from '@app/app/analysis/geo-region-lookup';
export { isPlaceholderIntlDes } from '@app/app/analysis/placeholder-intl-des';
export { PRIMARY_HARD_BODY_RADIUS_KM, SECONDARY_HARD_BODY_RADIUS_KM, screeningSigmasKm } from '@app/app/analysis/screening-sigmas';
export {
  bandsToGradient,
  type EclipseSample,
  eclipseBands,
  type TrustLevel,
  trustBands,
  trustLevel,
} from '@app/app/analysis/slider-bands-core';
export { refinePassEdgeMs } from '@app/app/sensors/pass-edge';
export { findPassPeakMs, refinePeakMs } from '@app/app/sensors/pass-peak';
export { SensorMath, type TearrData, TearrType } from '@app/app/sensors/sensor-math';
export { AzRangeHeatmapThreadManager } from '@app/app/threads/az-range-heatmap-thread-manager';
export { BestPassThreadManager } from '@app/app/threads/best-pass-thread-manager';
export { CloseObjectsThreadManager, type CoSearchParams } from '@app/app/threads/close-objects-thread-manager';
export { DebrisScreeningThreadManager } from '@app/app/threads/debris-screening-thread-manager';
export { FovPredictionThreadManager } from '@app/app/threads/fov-prediction-thread-manager';
/** Proximity ops thread manager. */
export { ProximityOpsThreadManager } from '@app/app/threads/proximity-ops-thread-manager';
/** Time-to-longitude thread manager. */
export { Time2LonThreadManager } from '@app/app/threads/time2lon-thread-manager';
export {
  type AnalysisKind,
  type AnalysisObjectRole,
  type AnalysisObjectSummary,
  type AnalystInfo,
  type BurnSummary,
  CONJUNCTION_ANALYSIS_SCHEMA_VERSION,
  type ConjunctionAnalysisState,
  type ConjunctionEncounter,
  type ExternalMessageComparison,
  type KeepTrackAtMessageTca,
  type ManeuverOption,
  type MeanElements,
  type MissionEventOptionWindow,
  type MissionImpact,
  type MissionImpactEvent,
  type MissionWindow,
  type PassWindow,
  PC_CONVENTION,
  type PcInputs,
  type RelativeGeometrySample,
  RIC_CONVENTION,
  type RicVector,
  type ScheduledMissionEvent,
  type ScreeningDiff,
  type ScreeningDiffEntry,
  type ScreeningDiffStatus,
  type ScreeningEventSummary,
  type ScreeningRiskLevel,
} from '@app/engine/conjunction/analysis-state';
export { type ConjunctionColumn, renderConjunctionTable } from '@app/engine/conjunction/conjunction-results-table';
export { drawPairLine, jumpToTca, type RemovableLine, selectPair } from '@app/engine/conjunction/conjunction-row-actions';
export { findApproachMinima, findTca } from '@app/engine/conjunction/conjunction-tca';
export { analystParentSccNum, covarianceSourceOf, covarianceTleFields, uncertaintyParentOf } from '@app/engine/conjunction/uncertainty-source';
export { type DopList, DopMath, type DopValues, type ElevationMaskFn, GNSS_CONSTELLATION_PATTERNS, type GnssConstellation, type SatAzEl } from '@app/engine/math/dop-math';
export { buildCatalogRcsStats, estimateRcsWithSource } from '@app/engine/math/rcs-estimator';
export { ReferenceFrame } from '@app/engine/math/reference-frames';
export { SatMath, type StringifiedNumber, SunStatus } from '@app/engine/math/sat-math';
export { SatMathApi } from '@app/engine/math/sat-math-api';
export { estimateStdMag, estimateStdMagWithSource, type StdMagWithSource } from '@app/engine/math/std-mag-estimator';
export { getCatalogReferenceDate } from '@app/engine/utils/catalog-reference-time';
/** Earth radius constant. */
export { EARTHS_GRAV_CONST, RADIUS_OF_EARTH, STAR_DISTANCE, WGS84_A_KM, WGS84_B_KM } from '@app/engine/utils/constants';
export { evalArithmetic } from '@app/engine/utils/safe-arithmetic';
export { smoothstep } from '@app/engine/utils/smoothstep';
/** Coordinate and date transforms. */
export { jday, lat2pitch, lon2yaw } from '@app/engine/utils/transforms';
/** Wait for the position cruncher. */
export { waitForCruncher } from '@app/engine/utils/waitForCruncher';
export type { AzRangeOutPartial, AzRangeOutResult } from '@app/webworker/az-range-heatmap-messages';
export type { BpSatData } from '@app/webworker/best-pass-messages';
export type { CoResultRow, CoSatelliteData } from '@app/webworker/close-objects-messages';
/** Position cruncher message ids. */
export type { PositionCruncherOutgoingMsg } from '@app/webworker/constants';
/** Debris screening result row. */
export { type DsResultRow } from '@app/webworker/debris-screening-messages';
/** Eclipse cylinder radius. */
export { ECLIPSE_CYLINDER_RADIUS_KM } from '@app/webworker/orbit-eclipse';
/** Time-to-longitude worker data. */
export { type T2lSatData } from '@app/webworker/time2lon-messages';
