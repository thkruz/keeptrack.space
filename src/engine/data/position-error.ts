/**
 * How far an object can be from the position KeepTrack shows, in km (1 sigma, all three directions together).
 *
 * One formula for the info box, the hover card and the color worker, so they always agree. The error is:
 *
 * - **modeled** from the age of the orbit data and the kind of orbit (ootk `estimateTleError`), or
 * - **measured** for this object by comparing its recent element sets with each other, then grown with age.
 *
 * A measured value describes the error over the usual time between two updates. It counts in full up to that age.
 * After that the model takes over with the square root of the age. Checked against 291,384 comparisons of older and
 * newer element sets (2026): this blend was closer than the model alone for nearly every kind of orbit and age.
 */
import { estimateTleError, type TleErrorInput } from '@ootk/src/covariance/tleErrorModel';
import { CONFIDENCE_THRESHOLDS } from './orbit-confidence';

/** Position error measured for one object from its recent element sets. */
export interface MeasuredPositionError {
  /** 1-sigma position error in km, all directions together. */
  rss: number;
  /** Usual time between two element sets of this object, in days. */
  intervalDays: number;
}

export type PositionErrorBasis = 'measured' | 'modeled';

export interface PositionError {
  /** 1-sigma position error in km. */
  km: number;
  basis: PositionErrorBasis;
  /** Age of the orbit data the value is for, in days. */
  ageDays: number;
}

const isPositive = (value: number | undefined): value is number => typeof value === 'number' && Number.isFinite(value) && value > 0;

/**
 * Position error in km for an element set of a given age, or NaN when the orbit or age is not known.
 * Takes plain numbers because the color worker calls it for every object.
 */
export const positionErrorKm = (input: TleErrorInput, measuredRss?: number, intervalDays?: number): number => {
  const modeled = estimateTleError(input)?.rss ?? Number.NaN;

  if (!isPositive(measuredRss) || !isPositive(intervalDays) || Number.isNaN(modeled)) {
    return modeled;
  }

  const atInterval = estimateTleError({ ...input, ageDays: intervalDays })!.rss;
  const age = Math.abs(input.ageDays);
  const weight = age > intervalDays ? Math.sqrt(intervalDays / age) : 1;

  return modeled * (measuredRss / atInterval) ** weight;
};

const MS_PER_DAY = 86_400_000;

/**
 * Days since 1970 for the two-digit year and day of the year an element set carries (57 to 99 are 1957 to 1999).
 * Two of these give an age, also across a new year.
 */
export const elementSetDay = (year2d: number, dayOfYear: number): number => Date.UTC(year2d < 57 ? 2000 + year2d : 1900 + year2d, 0, 1) / MS_PER_DAY + dayOfYear - 1;

/** Largest error in km for the High and the Medium band. Anything above `medium` is Low. */
export const POSITION_ERROR_BANDS_KM = Object.freeze({ high: 1, medium: 10 });

/**
 * Rank of an error: 2 High, 1 Medium, 0 Low, -1 not known. High also needs a source that tracks the object itself or
 * republishes that data: the model was fitted to such data, so it says little about element sets of other origin.
 */
export const positionErrorRank = (km: number, sourceScore: number): -1 | 0 | 1 | 2 => {
  if (Number.isNaN(km)) {
    return -1;
  }
  if (km > POSITION_ERROR_BANDS_KM.medium) {
    return 0;
  }

  return km <= POSITION_ERROR_BANDS_KM.high && sourceScore >= CONFIDENCE_THRESHOLDS.high ? 2 : 1;
};
