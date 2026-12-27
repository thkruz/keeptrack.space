import { describe, expect, it } from 'vitest';
import { exposureTarget, planMeter } from '../scenery-passes';

describe('automatic exposure', () => {
  const s = { key: 0.25, strength: 0.6, minEv: -0.8, maxEv: 2.5, dimRate: 3, brightenRate: 1 };

  it('leaves a picture at the key alone, brightens a dark one and dims a bright one, within limits', () => {
    expect(exposureTarget(0.25, s)).toBeCloseTo(0, 10);
    expect(exposureTarget(0.125, s)).toBeCloseTo(0.6, 10);
    expect(exposureTarget(0.5, s)).toBeCloseTo(-0.6, 10);
    expect(exposureTarget(0, s)).toBe(2.5);
    expect(exposureTarget(100, s)).toBe(-0.8);
  });

  it('shrinks the picture until the last step can be read texel by texel', () => {
    expect(planMeter(3840, 2160)).toEqual([
      { width: 480, height: 270 },
      { width: 60, height: 34 },
      { width: 8, height: 5 },
    ]);
    expect(planMeter(4, 4)).toEqual([{ width: 1, height: 1 }]);
  });
});
