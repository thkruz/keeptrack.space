import { smoothstep } from '../smoothstep';

describe('smoothstep', () => {
  it('is 0 at and below edge0 and 1 at and above edge1', () => {
    expect(smoothstep(2, 6, 2)).toBe(0);
    expect(smoothstep(2, 6, -10)).toBe(0);
    expect(smoothstep(2, 6, 6)).toBe(1);
    expect(smoothstep(2, 6, 99)).toBe(1);
  });

  it('is 0.5 at the midpoint and follows t*t*(3-2t) between', () => {
    expect(smoothstep(0, 1, 0.5)).toBe(0.5);
    expect(smoothstep(0, 1, 0.25)).toBeCloseTo(0.15625, 12);
    expect(smoothstep(10, 20, 17.5)).toBeCloseTo(0.84375, 12);
  });

  it('works with reversed edges (a falling ramp)', () => {
    expect(smoothstep(1, 0, 0.25)).toBeCloseTo(0.84375, 12);
    expect(smoothstep(1, 0, 2)).toBe(0);
    expect(smoothstep(1, 0, -1)).toBe(1);
  });

  it('is a step at the edge when edge0 equals edge1', () => {
    expect(smoothstep(3, 3, 2)).toBe(0);
    expect(smoothstep(3, 3, 4)).toBe(1);
    expect(smoothstep(3, 3, 3)).toBeNaN();
  });

  it('returns NaN for NaN input', () => {
    expect(smoothstep(0, 1, NaN)).toBeNaN();
  });

  it('is monotonic increasing across the ramp', () => {
    let prev = -1;

    for (let i = 0; i <= 20; i++) {
      const v = smoothstep(0, 1, i / 20);

      expect(v).toBeGreaterThanOrEqual(prev);
      prev = v;
    }
  });
});
