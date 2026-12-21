import { formatUtcDateTime, parseUtcDateTime } from '@app/plugins/date-time-manager/parse-utc-date-time';

describe('parseUtcDateTime', () => {
  it('parses the full YYYY-MM-DD HH:MM:SS form as UTC', () => {
    expect(parseUtcDateTime('2024-08-15 12:34:56')?.toISOString()).toBe('2024-08-15T12:34:56.000Z');
  });

  it('accepts a T separator, milliseconds and a trailing Z', () => {
    expect(parseUtcDateTime('2024-08-15T12:34:56.5Z')?.toISOString()).toBe('2024-08-15T12:34:56.500Z');
  });

  it('defaults missing time fields to zero', () => {
    expect(parseUtcDateTime('2024-08-15')?.toISOString()).toBe('2024-08-15T00:00:00.000Z');
    expect(parseUtcDateTime(' 2024-08-15 07:05 ')?.toISOString()).toBe('2024-08-15T07:05:00.000Z');
  });

  it('keeps early years literal instead of mapping them to 19xx', () => {
    expect(parseUtcDateTime('0050-01-01')?.getUTCFullYear()).toBe(50);
  });

  it.each(['', 'yesterday', '2024-13-01', '2024-02-30', '2024-08-15 24:00:00', '2024-08-15 12:60', '24-08-15', '2024/08/15'])('rejects "%s"', (val) => {
    expect(parseUtcDateTime(val)).toBeNull();
  });

  it.each([
    ['0000-02-29', '0000-02-29T00:00:00.000Z'],
    ['2000-02-29  23:59:59.999 Z', '2000-02-29T23:59:59.999Z'],
    ['9999-12-31T23:59:59.01Z', '9999-12-31T23:59:59.010Z'],
    ['2024-2-9 1:02:03.004', '2024-02-09T01:02:03.004Z'],
  ])('preserves UTC fields in "%s"', (input, iso) => {
    expect(parseUtcDateTime(input)?.toISOString()).toBe(iso);
  });

  it.each([
    '1900-02-29',
    '2100-02-29',
    '2024-00-01',
    '2024-01-00',
    '2024-12-31 23:59:60',
    '2024-06-01 12:30:60',
    '2024-01-01TT10:30',
    '2024-01-01T T10:30',
    'prefix2024-01-01',
    '2024-01-01Zsuffix',
    '2024-01-01T10:30:00.1234Z',
    '2024-01-01T10:30+01:00',
  ])('rejects rollover or malformed UTC text "%s"', (input) => {
    expect(parseUtcDateTime(input)).toBeNull();
  });

  it('formats a date in the same UTC shape it parses', () => {
    const date = new Date(Date.UTC(2024, 7, 15, 1, 2, 3, 456));

    expect(formatUtcDateTime(date)).toBe('2024-08-15 01:02:03');
    expect(parseUtcDateTime(formatUtcDateTime(date))?.getTime()).toBe(Date.UTC(2024, 7, 15, 1, 2, 3));
  });
});
