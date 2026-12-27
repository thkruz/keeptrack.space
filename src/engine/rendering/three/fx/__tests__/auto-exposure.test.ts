import { describe, expect, it } from 'vitest';
import { planSteps } from '../auto-exposure';

describe('planSteps', () => {
  it('ends at a picture of at most 8 by 8 pixels', () => {
    expect(planSteps(1920, 1080)).toEqual([
      { width: 240, height: 135 },
      { width: 30, height: 17 },
      { width: 4, height: 3 },
    ]);
  });

  it('makes one step for a tiny picture', () => {
    expect(planSteps(3, 1)).toEqual([{ width: 1, height: 1 }]);
  });

  it('needs at most four steps for the largest picture', () => {
    expect(planSteps(32768, 32768)).toHaveLength(4);
  });
});
