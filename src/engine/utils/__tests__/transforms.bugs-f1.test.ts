import { dateToLocalInIso } from '@app/engine/utils/transforms';
import { vi } from 'vitest';

/*
 * Intended format: the original timeManager.dateToISOLikeButLocal (git 852a2813c~1) returned
 * "YYYY-MM-DD HH:mm:ss" + ' ' + the "GMT+hhmm" token of Date.prototype.toString (ECMA-262 21.4.4.41: "GMT", sign, hh, mm).
 * The 2.x port sliced that token out of the 24-character ISO string instead, which is always empty.
 */
describe('dateToLocalInIso timezone suffix (F1 item 2)', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('ends with the machine GMT offset (no trailing space)', () => {
    const date = new Date('2024-06-15T12:00:00.000Z');
    const offsetMin = -date.getTimezoneOffset();
    const sign = offsetMin >= 0 ? '+' : '-';
    const hh = String(Math.floor(Math.abs(offsetMin) / 60)).padStart(2, '0');
    const mm = String(Math.abs(offsetMin) % 60).padStart(2, '0');

    expect(dateToLocalInIso(date)).toMatch(/^2024-06-15 \d\d:\d\d:\d\d GMT[+-]\d{4}$/u);
    expect(dateToLocalInIso(date).endsWith(` GMT${sign}${hh}${mm}`)).toBe(true);
  });

  it('keeps the minutes of a half-hour zone (UTC+5:30)', () => {
    vi.spyOn(Date.prototype, 'getTimezoneOffset').mockReturnValue(-330);
    vi.spyOn(Date.prototype, 'toString').mockReturnValue('Mon Jan 15 2024 17:30:00 GMT+0530 (India Standard Time)');

    expect(dateToLocalInIso(new Date('2024-01-15T12:00:00.000Z'))).toBe('2024-01-15 17:30:00 GMT+0530');
  });
});
