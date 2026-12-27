import { epochMs, findProblems, serialize, type VimpelEntry } from '../lib/offline-vimpel';

const NOW = Date.UTC(2026, 11, 25);
const TLE2 = '2       064.8350 009.7330 1627170 165.9900 359.1946 12.12185514 00010';
const line1 = (epoch: string) => `1      V 12104    ${epoch} +.00000000 +00000+0 +00000-0 0  9990`;
const catalog = (epoch: string, count = 10_000): VimpelEntry[] => Array.from({ length: count }, () => ({ TLE1: line1(epoch), TLE2 }));

describe('offline Vimpel catalog', () => {
  it('reads the epoch from TLE line 1', () => {
    expect(epochMs(line1('26001.50000000'))).toBe(Date.UTC(2026, 0, 1, 12));
    expect(epochMs('1 broken')).toBeNaN();
  });

  it('accepts a complete, recent catalog', () => {
    expect(findProblems(catalog('26348.00000000'), NOW)).toEqual([]);
  });

  it('rejects the snapshot that shipped from April 2025', () => {
    expect(findProblems(catalog('25056.30972222'), NOW)).toEqual(['its newest epoch is 2025-02-25, more than 60 days old']);
  });

  it('accepts old objects as long as the newest epoch is recent', () => {
    expect(findProblems([...catalog('25363.00000000'), ...catalog('26348.00000000', 1)], NOW)).toEqual([]);
  });

  it('rejects a short, malformed or non-array file', () => {
    expect(findProblems(catalog('26348.00000000', 5), NOW)[0]).toContain('5 objects');
    expect(findProblems([...catalog('26348.00000000'), {}], NOW)[0]).toContain('1 objects have no readable');
    expect(findProblems([], NOW).at(-1)).toContain('missing');
    expect(findProblems({ error: 'x' }, NOW)).toEqual(['it is not a JSON array']);
  });

  it('writes one object per line and reads back unchanged', () => {
    const entries = catalog('26348.00000000', 3);
    const text = serialize(entries);

    expect(JSON.parse(text)).toEqual(entries);
    expect(text.trimEnd().split('\n')).toHaveLength(5);
  });
});
