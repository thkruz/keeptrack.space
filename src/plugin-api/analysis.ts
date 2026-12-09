/**
 * `@keeptrack/plugin-api/analysis`: orbital maths, sensor passes and conjunction analysis.
 *
 * Re-exports of the engine and app analysis modules (`SatMath`, `SensorMath`, DOP, magnitude and RCS estimates, pass edges, conjunction results), so results and `instanceof` stay identical to the app's own.
 *
 * Versioned together with `@keeptrack/plugin-api` (`PLUGIN_API_VERSION`).
 *
 * @packageDocumentation
 */

export { buildGeoRegionIndex, findGeoRegion, type GeoRegionFeature, type GeoRegionIndex, getGeoRegionName } from '@app/app/analysis/geo-region-lookup';
export { refinePassEdgeMs } from '@app/app/sensors/pass-edge';
export { findPassPeakMs, refinePeakMs } from '@app/app/sensors/pass-peak';
export { SensorMath, type TearrData, TearrType } from '@app/app/sensors/sensor-math';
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
