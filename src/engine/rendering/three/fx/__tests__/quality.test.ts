import { describe, expect, it } from 'vitest';
import { pickByQuality, QUALITY_LEVELS } from '../quality';

describe('pickByQuality', () => {
  it('gives each level its own value', () => {
    const values = { potato: 0, low: 1, medium: 2, high: 3, ultra: 4 };

    expect(QUALITY_LEVELS.map((level) => pickByQuality(level, values))).toEqual([0, 1, 2, 3, 4]);
  });
});
