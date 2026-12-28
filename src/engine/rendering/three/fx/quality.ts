/** Quality levels that every effect accepts, from a slow phone to a fast desktop. */
export const QUALITY_LEVELS = ['potato', 'low', 'medium', 'high', 'ultra'] as const;

export type QualityLevel = (typeof QUALITY_LEVELS)[number];

/** Values of an effect for the levels that differ. A level without a value uses the nearest lower one, then the nearest higher one. */
export const pickByQuality = <T>(level: QualityLevel, values: Partial<Record<QualityLevel, T>>): T => {
  const at = QUALITY_LEVELS.indexOf(level);

  if (at < 0) {
    throw new Error(`Unknown quality level "${level}"`);
  }
  const order = [...QUALITY_LEVELS.slice(0, at + 1).reverse(), ...QUALITY_LEVELS.slice(at + 1)];
  const found = order.find((name) => name in values);

  if (!found) {
    throw new Error('No value for any quality level');
  }

  return values[found] as T;
};
