/**
 * Position error of a catalog satellite, with the High / Medium / Low band that goes with it.
 *
 * The app and its plugins read the error from here. {@link setMeasuredPositionErrors} is where a plugin that has
 * measured values hands them over; without one, every value is modeled.
 */
import { type Satellite, SpaceObjectType } from '@ootk/src/main';
import { type ConfidenceBand, getConfidence } from './orbit-confidence';
import { type MeasuredPositionError, type PositionError, positionErrorKm, positionErrorRank } from './position-error';

/** Looks up the measured error of a satellite; null when there is none. */
export type MeasuredPositionErrorLookup = (sat: Satellite) => MeasuredPositionError | null;

let measuredLookup: MeasuredPositionErrorLookup | null = null;

/** Sets where measured errors come from, or null to go back to modeled values only. */
export const setMeasuredPositionErrors = (lookup: MeasuredPositionErrorLookup | null): void => {
  measuredLookup = lookup;
};

/** The measured error of a satellite, or null. The color worker gets these values with the catalog. */
export const getMeasuredPositionError = (sat: Satellite): MeasuredPositionError | null => measuredLookup?.(sat) ?? null;

const BANDS_BY_RANK: readonly ConfidenceBand[] = ['low', 'medium', 'high'];

/** The 1-sigma position error of a satellite at a date, with its band, or null when its orbit or age is not known. */
export const getPositionError = (sat: Satellite, date: Date): (PositionError & { band: ConfidenceBand }) | null => {
  // A line cut before the end of its epoch has no age.
  if (!sat.tle1 || sat.tle1.length < 32) {
    return null;
  }

  const ageDays = sat.ageOfElset(date);
  const measured = getMeasuredPositionError(sat);
  const km = positionErrorKm(
    { ageDays, perigee: sat.perigee, apogee: sat.apogee, bstar: sat.bstar, isPayload: sat.type === SpaceObjectType.PAYLOAD },
    measured?.rss,
    measured?.intervalDays
  );
  const rank = positionErrorRank(km, getConfidence(sat));

  return rank < 0 ? null : { km, ageDays, basis: measured ? 'measured' : 'modeled', band: BANDS_BY_RANK[rank] };
};

/** An error in km as a person would say it: two significant digits, so it does not look more exact than it is. */
export const formatPositionErrorKm = (km: number): string => `${Number(km.toPrecision(2)).toLocaleString('en-US', { maximumFractionDigits: 3 })} km`;
