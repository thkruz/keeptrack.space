/**
 * Keyboard limits on the Edit Satellite form: numeric fields take digits and editing keys only, eccentricity takes no
 * decimal point (it is an implied-decimal TLE field), and the angle and rate fields clamp to their valid ranges.
 */
import { getEl } from '@keeptrack/plugin-api';

const EDITING_CODES = new Set([
  'Delete',
  'Backspace',
  'Tab',
  'Escape',
  'NumpadEnter',
  'Enter',
  'Period',
  'NumpadDecimal',
  'Home',
  'End',
  'ArrowLeft',
  'ArrowUp',
  'ArrowRight',
  'ArrowDown',
]);

const DIGIT_CODE_RE = /^(?:Digit|Numpad)\d$/u;

/** Field suffix, lowest value, highest value, and the strings written when clamped low and high. */
const CLAMPS: readonly (readonly [string, number, number, string, string, boolean])[] = [
  // The day of year accepts 366.x; anything from 367 up is clamped.
  ['day', 0, 367, '000.00000000', '366.00000000', true],
  ['inc', 0, 180, '000.0000', '180.0000', false],
  ['rasc', 0, 360, '000.0000', '360.0000', false],
  ['meanmo', 0, 18, '00.00000000', '18.00000000', false],
  ['argPe', 0, 360, '000.0000', '360.0000', false],
  ['meana', 0, 360, '000.0000', '360.0000', false],
];

const numbersOnly_ = (e: KeyboardEvent): void => {
  if ((e.code === 'KeyA' && (e.ctrlKey || e.metaKey)) || EDITING_CODES.has(e.code)) {
    return;
  }
  if (!DIGIT_CODE_RE.test(e.code)) {
    e.preventDefault();
  }
};

const noPeriod_ = (e: KeyboardEvent): void => {
  if (e.code === 'Period' || e.code === 'NumpadDecimal') {
    e.preventDefault();
  }
};

/** Binds the limits to the form fields named `<prefix>-<field>`; fields that are absent are skipped. */
export function bindEditSatFieldLimits(prefix: string): void {
  getEl('editSat', true)
    ?.querySelectorAll('input')
    .forEach((el: HTMLInputElement) => {
      if (el.id !== `${prefix}-country`) {
        el.addEventListener('keydown', numbersOnly_);
      }
    });

  getEl(`${prefix}-ecen`, true)?.addEventListener('keydown', noPeriod_);

  for (const [field, low, high, lowText, highText, highInclusive] of CLAMPS) {
    const el = getEl(`${prefix}-${field}`, true) as HTMLInputElement | null;

    el?.addEventListener('keyup', () => {
      const value = Number.parseInt(el.value);

      if (value < low) {
        el.value = lowText;
      }
      if (highInclusive ? value >= high : value > high) {
        el.value = highText;
      }
    });
  }
}
