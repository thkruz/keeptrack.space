import { describe, expect, it } from 'vitest';
import { type BundleSizes, budgetFor, findViolations } from './bundle-budget-lib';

const base: BundleSizes = {
  entryJsBytes: 6_000_000, entryJsGzip: 1_500_000, entryJsBrotli: 1_200_000,
  totalJsBytes: 19_000_000, totalJsGzip: 5_400_000, totalJsBrotli: 4_500_000, cssBytes: 0, transferGzip: 5_500_000,
};

describe('bundle budget', () => {
  it('adds headroom and rounds up', () => {
    expect(budgetFor(1000, 0.02)).toBe(1020);
    expect(budgetFor(0, 0.02)).toBe(0);
  });

  it('passes at the baseline and at the budget edge', () => {
    expect(findViolations(base, base, 0.02)).toEqual([]);
    expect(findViolations({ ...base, entryJsBytes: 6_120_000 }, base, 0.02)).toEqual([]);
  });

  it('fails when the entry chunk grows by 200 KB', () => {
    const v = findViolations({ ...base, entryJsBytes: base.entryJsBytes + 200_000 }, base, 0.02);

    expect(v.map((x) => x.metric)).toEqual(['entryJsBytes']);
  });

  it('fails when css appears from a zero baseline', () => {
    expect(findViolations({ ...base, cssBytes: 1 }, base, 0.02).map((x) => x.metric)).toEqual(['cssBytes']);
  });
});
