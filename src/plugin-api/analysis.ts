/**
 * `@keeptrack/plugin-api/analysis`: orbital maths, sensor passes and conjunction analysis.
 *
 * Re-exports of the engine and app analysis modules (`SatMath`, `SensorMath`, DOP, magnitude and RCS estimates, pass edges, conjunction results), so results and `instanceof` stay identical to the app's own.
 *
 * Versioned together with `@keeptrack/plugin-api` (`PLUGIN_API_VERSION`).
 *
 * @packageDocumentation
 */

import { isBoundOrbitState as isBoundOrbitState_, isPlausibleConjunction as isPlausibleConjunction_ } from '@app/app/analysis/conjunction-plausibility';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { waitForCruncher as waitOnCruncher_ } from '@app/engine/utils/waitForCruncher';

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
  type ScreeningBoxKm,
  type ScreeningDiff,
  type ScreeningDiffEntry,
  type ScreeningDiffStatus,
  type ScreeningEventInput,
  type ScreeningEventSummary,
  type ScreeningRiskLevel,
  type ScreeningRunInput,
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
/** Position of the Sun in TEME (km), the frame of SGP4 positions, GMST and the scene. ootk's `Sun.eci` gives J2000. */
export { sunTeme } from './sun-position';
/** Options of {@link waitForCruncher}: the host picks the worker, so there is no `cruncher` field. */
export type WaitForCruncherOptions = Omit<Parameters<typeof waitOnCruncher_>[0], 'cruncher'>;

/**
 * Waits for the position cruncher to send a message that passes `validationFunc`, then calls `cb`. The worker stays
 * with the host; when there is no worker (workers disabled) `error` is called at once.
 */
export const waitForCruncher = (options: WaitForCruncherOptions): void => {
  const cruncher = ServiceLocator.getCatalogManager()?.satCruncherThread?.worker as Worker | undefined;

  if (!cruncher) {
    options.error?.();

    return;
  }
  waitOnCruncher_({ ...options, cruncher });
};
/** Position cruncher message ids. */
export type { PositionCruncherOutgoingMsg } from '@app/webworker/constants';
/** Eclipse cylinder radius. */
export { ECLIPSE_CYLINDER_RADIUS_KM } from '@app/webworker/orbit-eclipse';
export { computeTearr } from './tearr';

/** A propagated two-body state, in km and km/s, as the plausibility checks read it. */
export interface PlausibilityState {
  position: { x: number; y: number; z: number };
  velocity: { x: number; y: number; z: number };
}

/** True when a propagated state can belong to an object bound to the Earth (finite, outside the Earth, slower than escape speed). */
export const isBoundOrbitState: (state: PlausibilityState) => boolean = isBoundOrbitState_;

/** True when both states of a conjunction event are bound orbits; a decayed or garbage element set is not a real conjunction. */
export const isPlausibleConjunction: (event: { primaryState?: PlausibilityState; secondaryState?: PlausibilityState }) => boolean = isPlausibleConjunction_;
