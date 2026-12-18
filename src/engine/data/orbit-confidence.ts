/**
 * Orbit confidence: the single home for the score scale, the band cut-offs and
 * the helper that reads a score off a satellite.
 *
 * Phase 1 (#582): the score is still the per-source provenance baseline that the
 * catalog loader stamps into column 65 of TLE line 1. Phases 2 and 3 replace the
 * value (computed score, covariance-driven bands) without touching consumers:
 * they read `Satellite.confidence` and compare it through {@link confidenceBand}.
 * Extend {@link CONFIDENCE_THRESHOLDS} or the band function, never a call site.
 */

/** Lowest and highest value a confidence score can take. */
export const CONFIDENCE_MIN = 0;
export const CONFIDENCE_MAX = 9;

/**
 * Inclusive lower bound of each band. A score at or above `high` is High, at or
 * above `medium` is Medium, anything else is Low.
 */
export const CONFIDENCE_THRESHOLDS = Object.freeze({ high: 7, medium: 4 });

export type ConfidenceBand = 'high' | 'medium' | 'low';

/** Score used when a satellite has no readable confidence. */
export const CONFIDENCE_UNKNOWN = 0;

/** Clamp to the integer scale; NaN and non-numbers become {@link CONFIDENCE_UNKNOWN}. */
export const normalizeConfidence = (score: unknown): number => {
  if (typeof score !== 'number' || !Number.isFinite(score)) {
    return CONFIDENCE_UNKNOWN;
  }

  return Math.min(CONFIDENCE_MAX, Math.max(CONFIDENCE_MIN, Math.trunc(score)));
};

/** Which band a score falls in. */
export const confidenceBand = (score: number): ConfidenceBand => {
  const s = normalizeConfidence(score);

  if (s >= CONFIDENCE_THRESHOLDS.high) {
    return 'high';
  }
  if (s >= CONFIDENCE_THRESHOLDS.medium) {
    return 'medium';
  }

  return 'low';
};

/** Score encoded in column 65 of TLE line 1 (0 when absent or not a digit). */
export const confidenceFromTle1 = (tle1: string | undefined | null): number => {
  if (!tle1 || tle1.length < 65) {
    return CONFIDENCE_UNKNOWN;
  }

  return normalizeConfidence(Number.parseInt(tle1.substring(64, 65), 10));
};

/**
 * Score for any satellite-like object: the typed `confidence` field when set,
 * otherwise the TLE column (for objects built before the field existed).
 */
export const getConfidence = (sat: { confidence?: number; tle1?: string } | null | undefined): number => {
  if (!sat) {
    return CONFIDENCE_UNKNOWN;
  }
  if (typeof sat.confidence === 'number' && Number.isFinite(sat.confidence)) {
    return normalizeConfidence(sat.confidence);
  }

  return confidenceFromTle1(sat.tle1);
};

/** CSS colour used for each band in text (hover card, info box). Canvas colours come from the colour theme. */
export const CONFIDENCE_BAND_CSS_COLOR: Readonly<Record<ConfidenceBand, string>> = Object.freeze({
  high: 'green',
  medium: 'orange',
  low: 'red',
});

/** Colour-theme and object-type-flag key of each band, so consumers look a band up instead of branching on it. */
export const CONFIDENCE_BAND_KEY = Object.freeze({
  high: 'confidenceHi',
  medium: 'confidenceMed',
  low: 'confidenceLow',
} as const);

/** Band keys in ascending score order: index 0 is Low, 1 is Medium, 2 is High (for allocation-free lookups in the color worker). */
export const CONFIDENCE_KEYS_BY_RANK = Object.freeze([CONFIDENCE_BAND_KEY.low, CONFIDENCE_BAND_KEY.medium, CONFIDENCE_BAND_KEY.high] as const);
