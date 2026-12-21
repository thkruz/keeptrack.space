/**
 * Pattern for a typed UTC date/time: `YYYY-MM-DD`, optionally followed (after a
 * space or `T`) by `HH:MM`, `HH:MM:SS` or `HH:MM:SS.sss`, and an optional `Z`.
 */
const UTC_DATE_TIME_PATTERN = /^(?<year>\d{4})-(?<month>\d{1,2})-(?<day>\d{1,2})(?:(?:\s+|T)(?<hour>\d{1,2}):(?<minute>\d{2})(?::(?<second>\d{2})(?:\.(?<ms>\d{1,3}))?)?)?\s*Z?$/u;

/** An optional captured digit group as an integer, 0 when the group is absent or empty. */
const parseOptionalInt_ = (value: string | undefined): number => (value ? parseInt(value, 10) : 0);

/**
 * Parses a typed date/time string as UTC (never local time).
 *
 * Accepts `YYYY-MM-DD`, `YYYY-MM-DD HH:MM`, `YYYY-MM-DD HH:MM:SS` and
 * `YYYY-MM-DD HH:MM:SS.sss`, with a space or `T` separator and an optional
 * trailing `Z`. Out-of-range fields (month 13, Feb 30, hour 24, ...) are
 * rejected rather than silently rolled over.
 * @param input The raw text the user typed.
 * @returns The parsed UTC instant, or null when the text is not a valid date/time.
 */
export const parseUtcDateTime = (input: string): Date | null => {
  const match = UTC_DATE_TIME_PATTERN.exec(input.trim());

  if (!match?.groups) {
    return null;
  }

  const { year, month, day, hour, minute, second, ms } = match.groups;
  const y = parseInt(year, 10);
  const mo = parseInt(month, 10) - 1;
  const d = parseInt(day, 10);
  const h = parseOptionalInt_(hour);
  const mi = parseOptionalInt_(minute);
  const s = parseOptionalInt_(second);
  const msec = ms ? parseInt(ms.padEnd(3, '0'), 10) : 0;

  // Digits are unsigned. Reject invalid fields before Date can carry them into the next day.
  if (mo < 0 || mo > 11 || h > 23 || mi > 59 || s > 59) {
    return null;
  }

  const date = new Date(0);

  // Set all three fields together so year 0000's leap day is never evaluated in 1900.
  date.setUTCFullYear(y, mo, d);

  // Day zero and days beyond this month's end normalize to a different day.
  if (date.getUTCDate() !== d) {
    return null;
  }

  date.setUTCHours(h, mi, s, msec);

  return date;
};

/**
 * Formats a date as the UTC `YYYY-MM-DD HH:MM:SS` string the typed-entry field shows.
 * @param date The instant to format.
 * @returns The formatted UTC string.
 */
export const formatUtcDateTime = (date: Date): string => date.toISOString().slice(0, 19).replace('T', ' ');
