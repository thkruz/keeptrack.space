import { parseScreeningCsv } from '@app/plugins/reports/screening-diff';

const HEADER = 'Secondary,Name,TCA (UTC),Miss Distance (km),Pc';

describe('parseScreeningCsv quoted cells', () => {
  it('keeps commas inside a quoted cell and reads the cells after it from the right columns', () => {
    const rows = parseScreeningCsv(`${HEADER}\n12345,"DEB, FRAGMENT",2026-10-19 21:13:09,3.5,1.5e-6`);

    expect(rows).toEqual([{ secondaryId: '12345', tcaMs: Date.parse('2026-10-19T21:13:09Z'), missDistance: 3.5, probabilityOfCollision: 1.5e-6 }]);
  });

  it('unescapes doubled quotes and quoted ids', () => {
    const rows = parseScreeningCsv(`${HEADER}\n"A""1","say ""hi""",2026-10-19 21:13:09,2,N/A`);

    expect(rows[0].secondaryId).toBe('A"1');
    expect(rows[0].probabilityOfCollision).toBeNull();
  });

  it('trims cells and handles CRLF line endings with a blank line between rows', () => {
    const rows = parseScreeningCsv(`${HEADER}\r\n  777 , x ,2026-10-19 00:00:00, 1.25 ,<1e-12\r\n\r\n888,y,2026-10-19 00:00:01,2.5,`);

    expect(rows.map((r) => r.secondaryId)).toEqual(['777', '888']);
    expect(rows[0].missDistance).toBe(1.25);
    expect(rows[0].probabilityOfCollision).toBe(1e-12);
    expect(rows[1].probabilityOfCollision).toBeNull();
  });

  it('works on the older export without a Name or Pc column', () => {
    const rows = parseScreeningCsv('Secondary,TCA (UTC),Miss Distance (km)\n"1,2",2026-10-19 00:00:00,4');

    expect(rows[0].secondaryId).toBe('1,2');
    expect(rows[0].probabilityOfCollision).toBeNull();
  });

  it('returns no rows for empty input', () => {
    expect(parseScreeningCsv('')).toEqual([]);
  });
});
