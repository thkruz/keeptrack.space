/**
 * Inline (per-keystroke) validation for the orbital-element fields of the satellite forms: Create Satellite and Edit
 * Satellite both wire their inputs through `wireInlineValidation`, so the two forms validate the same way. An empty
 * field is neutral (no class); otherwise Materialize's `.valid` / `.invalid` classes give a live green or red
 * underline. Shared OSS helper (src/plugins/shared): no plugin state and no import of any plugin folder.
 */

import { getEl, t7e } from '@keeptrack/plugin-api';

type T7eKey = Parameters<typeof t7e>[0];

/** The eccentricity rule text (Create Satellite's locale strings, shared by both satellite forms). */
const errMsg = (key: string): string => t7e(`plugins.CreateSat.errorMsgs.${key}` as T7eKey);

/** Numeric range rules keyed by the field's element-id suffix. */
const FIELD_RANGES: Record<string, { min: number; max: number }> = {
  scc: { min: 90_000, max: 99_999 },
  inc: { min: 0, max: 180 },
  rasc: { min: 0, max: 360 },
  argPe: { min: 0, max: 360 },
  meana: { min: 0, max: 360 },
  // SGP4 TLEs (and ootk's parser) accept mean motion up to 18 rev/day.
  meanmo: { min: 0.01, max: 18 },
  per: { min: 1, max: 100_000 },
};

/** Field-id suffixes that get live validation. */
export const VALIDATED_FIELDS = ['scc', 'inc', 'rasc', 'ecen', 'argPe', 'meana', 'meanmo', 'per'] as const;

/**
 * Read the eccentricity field. A value with a decimal point is a decimal
 * eccentricity in [0, 1) ("0.001"); a plain integer is the TLE form (e * 1e7).
 * @returns the seven-digit TLE string, or null when the value is not valid.
 */
export function parseEccentricityField(rawValue: string): string | null {
  const value = rawValue.trim();

  if (/^\d{1,7}$/u.test(value)) {
    return value.padStart(7, '0');
  }

  if (/^(\d+\.\d*|\.\d+)$/u.test(value)) {
    const digits = Math.round(parseFloat(value) * 1e7);

    return digits >= 0 && digits < 1e7 ? String(digits).padStart(7, '0') : null;
  }

  return null;
}

/** Label shown beside the field so the interpretation is never silent ("e = 0.0010000"). */
export function eccentricityHint(rawValue: string): string {
  const tle = parseEccentricityField(rawValue);

  if (tle !== null) {
    return `e = 0.${tle}`;
  }

  // A non-empty value that is not a valid eccentricity states the rule right at the field.
  return rawValue.trim() === '' ? '' : errMsg('invalidEccentricity');
}

/**
 * Evaluate a single field's raw value.
 * @returns true (valid), false (invalid), or null (empty → neutral).
 */
export function evaluateField(key: string, rawValue: string): boolean | null {
  const value = rawValue.trim();

  if (value === '') {
    return null;
  }

  // Eccentricity is entered as the 7-digit TLE integer (e * 1e7); the implied
  // eccentricity must be in [0, 1).
  if (key === 'ecen') {
    return parseEccentricityField(value) !== null;
  }

  const num = parseFloat(value);

  if (isNaN(num)) {
    return false;
  }

  const range = FIELD_RANGES[key];

  if (range && (num < range.min || num > range.max)) {
    return false;
  }

  return true;
}

/** Apply the valid/invalid/neutral styling to one field element. */
function applyFieldState(el: HTMLInputElement, state: boolean | null): void {
  el.classList.remove('valid', 'invalid');

  if (state === true) {
    el.classList.add('valid');
  } else if (state === false) {
    el.classList.add('invalid');
  }
}

/**
 * Wire live validation onto a form's element fields. Validates on every input and
 * once immediately so prefilled defaults are marked. Safe to call when fields are
 * absent (e.g. in unit tests) — missing elements are skipped.
 * @param prefix - The element-id prefix (e.g. CreateSat/EditSat.elementPrefix).
 * @param fields - Field-id suffixes to validate (defaults to VALIDATED_FIELDS).
 *   Pass a subset when a menu reuses a field id for a different purpose (e.g. Edit
 *   Satellite's read-only `scc` carries a real catalog number, not a 90000-range
 *   analyst slot).
 */
export function wireInlineValidation(prefix: string, fields: readonly string[] = VALIDATED_FIELDS): void {
  for (const key of fields) {
    const el = getEl(`${prefix}-${key}`, true) as HTMLInputElement | null;

    if (!el) {
      continue;
    }

    const hint = key === 'ecen' ? getEl(`${prefix}-ecen-hint`, true) : null;
    const validate = (): void => {
      applyFieldState(el, evaluateField(key, el.value));
      if (hint) {
        hint.textContent = eccentricityHint(el.value);
        hint.classList.toggle('create-sat-hint-error', el.classList.contains('invalid'));
      }
    };

    el.addEventListener('input', validate);
    validate();
  }
}
