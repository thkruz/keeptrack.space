/**
 * Custom Sensor core: DOM-free validation and parameter building.
 *
 * Split out of `custom-sensor-plugin.ts` so the rules can be unit-tested without
 * jsdom (and without the SensorInfo `#sensor-type` DOM the plugin used to poke).
 * The plugin reads the form into a {@link CustomSensorFormValues}, calls
 * {@link buildCustomSensor}, and either surfaces the localized `errorKey` or
 * hands the returned params to `addSecondarySensor`.
 *
 * @license AGPL-3.0-or-later
 */

import { CUSTOM_SENSOR_DEFAULT_NAME, CUSTOM_SENSOR_OBJNAME_PREFIX, formatCustomSensorLocation, resolveCustomSensorName } from '@app/app/sensors/custom-sensor-identity';
import { isValidTimeZone, normalizeTimeZone } from '@app/app/sensors/site-time-zone';
import type { DetailedSensorParams } from '@app/engine/sensors/DetailedSensor';
import {
  Degrees,
  ElevationMask,
  Kilometers,
  MAX_INTERPOLATED_MASK_EL,
  MAX_INTERPOLATED_MASK_VERTICES,
  MIN_INTERPOLATED_MASK_VERTICES,
  SpaceObjectType,
  ZoomValue,
} from '@ootk/src/main';

/** The four sensor archetypes the menu offers. */
export type CustomSensorType = 'Observer' | 'Optical' | 'Mechanical' | 'Phased Array Radar';

/** Raw numeric form values (already parsed from the input strings). */
export interface CustomSensorFormValues {
  uiName: string;
  type: string;
  lat: number;
  lon: number;
  alt: number;
  minAz: number;
  maxAz: number;
  minEl: number;
  maxEl: number;
  minRng: number;
  maxRng: number;
  /** Optional horizon mask text: `az,el` pairs, one per line or separated by semicolons. */
  mask?: string;
  /** True when each mask azimuth starts a step bin (constant elevation until the next azimuth). */
  maskStep?: boolean;
  /** Optional IANA time zone of the site (e.g. "America/New_York"); empty means the browser zone. */
  timeZone?: string;
}

/** Error keys {@link parseMask} can report (under `plugins.CustomSensorPlugin.errorMsgs`). */
export type MaskErrorKey = 'maskBadPair' | 'maskTooFew' | 'maskTooMany' | 'maskDuplicateAz';

/** Result of {@link parseMask}. `error` is null when the text is valid (or blank). */
export interface ParsedMask {
  /** Vertices in input order; empty when the text is blank. */
  masks: ElevationMask[];
  error: MaskErrorKey | null;
  /** The offending pair text for `maskBadPair` / `maskDuplicateAz`, else null. */
  badPair: string | null;
}

/** One `az,el` pair: two decimal numbers separated by a comma (spaces allowed). */
const MASK_PAIR_RE = /^(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)$/u;
/** Pairs are separated by newlines or semicolons. */
const MASK_SPLIT_RE = /[\r\n;]/u;

/** One `az,el` pair, or null when it is malformed or out of range. */
function parseMaskPair_(pair: string): { az: number; el: number } | null {
  const match = MASK_PAIR_RE.exec(pair);
  const az = match ? parseFloat(match[1]) : NaN;
  const el = match ? parseFloat(match[2]) : NaN;

  if (!match || az < 0 || az >= 360 || el < 0 || el > MAX_INTERPOLATED_MASK_EL) {
    return null;
  }

  return { az, el };
}

function maskCountError_(count: number): 'maskTooMany' | 'maskTooFew' | null {
  if (count > MAX_INTERPOLATED_MASK_VERTICES) {
    return 'maskTooMany';
  }
  if (count < MIN_INTERPOLATED_MASK_VERTICES) {
    return 'maskTooFew';
  }

  return null;
}

/**
 * Parse a pasted horizon mask into interpolated ootk {@link ElevationMask} vertices
 * (`startAz` = `stopAz` = az, `minEl` = el). Blank lines are ignored and blank text means
 * "no mask". Rules match ootk's interpolated-mask validation: 2 to 72 vertices,
 * 0 <= az < 360, 0 <= el <= 89, unique azimuths. The first problem found is reported.
 */
export function parseMask(text: string | undefined, isStep = false): ParsedMask {
  const masks: ElevationMask[] = [];

  if (!text || text.trim() === '') {
    return { masks, error: null, badPair: null };
  }

  const seen = new Set<number>();

  for (const raw of text.split(MASK_SPLIT_RE)) {
    const pair = raw.trim();

    if (pair === '') {
      continue;
    }

    const parsed = parseMaskPair_(pair);

    if (!parsed) {
      return { masks: [], error: 'maskBadPair', badPair: pair };
    }

    const { az, el } = parsed;

    if (seen.has(az)) {
      return { masks: [], error: 'maskDuplicateAz', badPair: pair };
    }
    seen.add(az);
    masks.push({ startAz: az as Degrees, stopAz: az as Degrees, minEl: el as Degrees });
  }

  const countError = maskCountError_(masks.length);

  if (countError) {
    return { masks: [], error: countError, badPair: null };
  }

  if (isStep) {
    return { masks: toStepBins(masks), error: null, badPair: null };
  }

  return { masks, error: null, badPair: null };
}

/** Gap left between one step bin's end and the next bin's start (ootk sector ends are inclusive). */
export const STEP_BIN_GAP_DEG = 0.001;

/**
 * Turn `az,el` vertices into step bins: each azimuth starts a bin that holds its elevation until
 * the next azimuth (the last bin wraps through north to the first azimuth).
 */
export function toStepBins(vertices: ElevationMask[]): ElevationMask[] {
  const sorted = [...vertices].sort((a, b) => a.startAz - b.startAz);

  return sorted
    .map((m, i) => {
      const next = sorted[(i + 1) % sorted.length];

      return {
        startAz: m.startAz,
        stopAz: (next.startAz - STEP_BIN_GAP_DEG) as Degrees,
        minEl: m.minEl,
      } as ElevationMask;
    })
    .map((m) => ({ ...m, stopAz: (m.stopAz < 0 ? m.stopAz + 360 : m.stopAz) as Degrees }));
}

/** True when the masks are step bins built by {@link toStepBins} (so they round-trip as `az,el` text). */
export function isStepBinMask(masks: ElevationMask[] | undefined, isInterpolated: boolean | undefined): boolean {
  if (!masks || masks.length < MIN_INTERPOLATED_MASK_VERTICES || isInterpolated) {
    return false;
  }
  const expected = toStepBins(masks);

  return masks.every((m) => {
    const e = expected.find((x) => x.startAz === m.startAz);

    return e !== undefined && Math.abs(e.stopAz - m.stopAz) < 1e-6 && e.minEl === m.minEl;
  });
}

/** Above this max range a sensor is treated as deep-space and framed at GEO zoom. */
const GEO_ZOOM_THRESHOLD_KM = 6000;

/**
 * Map the menu's string type to an ootk {@link SpaceObjectType}. Unknown values
 * fall back to Observer (the menu can only emit the four known strings, but a
 * stale/garbage value should degrade gracefully rather than throw).
 */
export function mapSensorType(type: string): SpaceObjectType {
  switch (type) {
    case 'Observer':
      return SpaceObjectType.OBSERVER;
    case 'Optical':
      return SpaceObjectType.OPTICAL;
    case 'Mechanical':
      return SpaceObjectType.MECHANICAL;
    case 'Phased Array Radar':
      return SpaceObjectType.PHASED_ARRAY_RADAR;
    default:
      return SpaceObjectType.OBSERVER;
  }
}

/** Range checks run in this order; the first failing rule names the error. */
const CUSTOM_SENSOR_RANGE_RULES: ReadonlyArray<readonly [string, (v: CustomSensorFormValues) => boolean]> = [
  ['latRange', (v) => v.lat > 90 || v.lat < -90],
  ['lonRange', (v) => v.lon > 180 || v.lon < -180],
  ['altRange', (v) => v.alt < 0],
  ['minAzRange', (v) => v.minAz < -360 || v.minAz > 360],
  ['maxAzRange', (v) => v.maxAz < -360 || v.maxAz > 360],
  ['minElRange', (v) => v.minEl < -90 || v.minEl > 90],
  ['maxElRange', (v) => v.maxEl < -90 || v.maxEl > 90],
  ['minRangeValue', (v) => v.minRng < 0],
  ['maxRangeValue', (v) => v.maxRng < 0],
  ['elOrder', (v) => v.minEl > v.maxEl],
  ['rangeOrder', (v) => v.minRng > v.maxRng],
];

/**
 * Validate the parsed form values. Returns the locale error key of the first
 * failing rule, or `null` when every field is acceptable.
 *
 * Note on azimuth: min > max is intentionally NOT rejected. Azimuth wraps
 * through north, so a sensor facing north can legitimately span e.g. 350 to 10
 * degrees (minAz > maxAz). Elevation and range never wrap, so their ordering is
 * enforced.
 */
export function validateCustomSensor(values: CustomSensorFormValues): string | null {
  const numericFields: Array<keyof CustomSensorFormValues> = ['lat', 'lon', 'alt', 'minAz', 'maxAz', 'minEl', 'maxEl', 'minRng', 'maxRng'];

  for (const field of numericFields) {
    if (!Number.isFinite(values[field] as number)) {
      return 'invalidNumber';
    }
  }

  const rangeError = CUSTOM_SENSOR_RANGE_RULES.find(([, isInvalid]) => isInvalid(values));

  if (rangeError) {
    return rangeError[0];
  }

  const zone = (values.timeZone ?? '').trim();

  if (zone && !isValidTimeZone(zone)) {
    return 'timeZoneInvalid';
  }

  // Horizon mask last; the plugin fills the offending pair from parseMask(values.mask).badPair
  return parseMask(values.mask, values.maskStep === true).error;
}

/**
 * Build the {@link DetailedSensorParams} for a custom sensor. Assumes the values
 * have already passed {@link validateCustomSensor}. `objNameSuffix` is supplied by
 * the caller (a random id) so this stays pure and deterministic for tests.
 */
export function buildCustomSensorParams(values: CustomSensorFormValues, objNameSuffix: string): DetailedSensorParams {
  const { masks } = parseMask(values.mask, values.maskStep === true);
  const name = resolveCustomSensorName(values.uiName);
  const params: DetailedSensorParams = {
    lat: values.lat as Degrees,
    lon: values.lon as Degrees,
    alt: values.alt as Kilometers,
    minAz: values.minAz as Degrees,
    maxAz: values.maxAz as Degrees,
    minEl: values.minEl as Degrees,
    maxEl: values.maxEl as Degrees,
    minRng: values.minRng as Kilometers,
    maxRng: values.maxRng as Kilometers,
    type: mapSensorType(values.type),
    name,
    uiName: name,
    system: CUSTOM_SENSOR_DEFAULT_NAME,
    country: formatCustomSensorLocation(values.lat, values.lon),
    objName: `${CUSTOM_SENSOR_OBJNAME_PREFIX}-${objNameSuffix}`,
    operator: CUSTOM_SENSOR_DEFAULT_NAME,
    isCustomSensor: true,
    zoom: values.maxRng > GEO_ZOOM_THRESHOLD_KM ? ZoomValue.GEO : ZoomValue.LEO,
    volume: false,
  };

  // Kept inside the params object so custom-sensor persistence can serialise it later
  if (masks.length > 0) {
    params.elevationMasks = masks;
    params.interpolateMask = values.maskStep !== true;
  }

  const timeZone = normalizeTimeZone(values.timeZone);

  if (timeZone) {
    params.timeZone = timeZone;
  }

  return params;
}

/**
 * The middle of an azimuth and elevation window, in degrees, or null when the window goes all the way around (then no
 * single direction is its middle). The window may cross north: 350 to 10 has its middle at 0.
 */
export function windowCenter(limits: { minAz: number; maxAz: number; minEl: number; maxEl: number }): { az: number; el: number } | null {
  const width = limits.maxAz - limits.minAz;

  if (width === 0 || Math.abs(width) >= 360) {
    return null;
  }

  return { az: (((limits.minAz + (width < 0 ? width + 360 : width) / 2) % 360) + 360) % 360, el: (limits.minEl + limits.maxEl) / 2 };
}

/**
 * Map an ootk {@link SpaceObjectType} back to the menu's type option. Catalog sensors can carry
 * types the menu does not offer (e.g. a bistatic radar); those fall back to Observer, the same
 * default {@link mapSensorType} uses in the other direction.
 */
export function sensorTypeToFormValue(type: SpaceObjectType): CustomSensorType {
  switch (type) {
    case SpaceObjectType.OPTICAL:
      return 'Optical';
    case SpaceObjectType.MECHANICAL:
      return 'Mechanical';
    case SpaceObjectType.PHASED_ARRAY_RADAR:
      return 'Phased Array Radar';
    default:
      return 'Observer';
  }
}

/**
 * Write a sensor's horizon mask back into the menu's `az,el` text (one pair per line).
 * Interpolated vertices (`startAz` = `stopAz`) and step bins made by the menu fit that format;
 * other step-sector masks from the catalog cannot be expressed in it, so they give an empty string.
 */
export function formatMask(masks: ElevationMask[] | undefined, isInterpolated: boolean | undefined): string {
  if (isStepBinMask(masks, isInterpolated)) {
    return [...masks!]
      .sort((a, b) => a.startAz - b.startAz)
      .map((m) => `${m.startAz},${m.minEl}`)
      .join('\n');
  }
  if (!masks || masks.length === 0 || !isInterpolated || masks.some((m) => m.startAz !== m.stopAz)) {
    return '';
  }

  return masks.map((m) => `${m.startAz},${m.minEl}`).join('\n');
}

/** The fields of a sensor {@link customSensorFormFromSensor} reads. */
export interface CustomSensorFormSource {
  name: string;
  uiName?: string;
  type: SpaceObjectType;
  lat: number;
  lon: number;
  alt: number;
  minAz: number;
  maxAz: number;
  minEl: number;
  maxEl: number;
  minRng: number;
  maxRng: number;
  elevationMasks?: ElevationMask[];
  interpolateMask?: boolean;
  timeZone?: string;
}

/**
 * Every form field (by element id) pre-filled from an existing sensor, so Replace Sensor starts
 * from a full copy of the current sensor: name, type, location, field of view and mask.
 */
export function customSensorFormFromSensor(sensor: CustomSensorFormSource): Record<string, string> {
  return {
    'cs-uiName': sensor.uiName ?? sensor.name,
    'cs-type': sensorTypeToFormValue(sensor.type),
    'cs-lat': sensor.lat.toString(),
    'cs-lon': sensor.lon.toString(),
    'cs-hei': sensor.alt.toString(),
    'cs-minaz': sensor.minAz.toString(),
    'cs-maxaz': sensor.maxAz.toString(),
    'cs-minel': sensor.minEl.toString(),
    'cs-maxel': sensor.maxEl.toString(),
    'cs-minrange': sensor.minRng.toString(),
    'cs-maxrange': sensor.maxRng.toString(),
    'cs-mask': formatMask(sensor.elevationMasks, sensor.interpolateMask),
    'cs-timezone': sensor.timeZone ?? '',
  };
}

/** Two submits of the same values closer together than this are one click (a double-click). */
export const DUPLICATE_SUBMIT_WINDOW_MS = 1000;

/** A stable key for a form submit, used to spot a double-click resubmitting identical values. */
export function customSensorSubmitKey(values: CustomSensorFormValues, isReplace: boolean): string {
  return JSON.stringify([
    isReplace,
    values.uiName.trim(),
    values.type,
    values.lat,
    values.lon,
    values.alt,
    values.minAz,
    values.maxAz,
    values.minEl,
    values.maxEl,
    values.minRng,
    values.maxRng,
    (values.mask ?? '').trim(),
    values.maskStep === true,
    (values.timeZone ?? '').trim(),
  ]);
}
