/**
 * Hermite smoothstep: 0 at and below `edge0`, 1 at and above `edge1`, `t * t * (3 - 2 * t)` between.
 * Matches GLSL `smoothstep` for edge0 < edge1. When the edges are equal the divide gives Infinity (or NaN at x == edge),
 * so the result is a step at the edge (NaN when x equals it). NaN input gives NaN.
 */
export const smoothstep = (edge0: number, edge1: number, x: number): number => {
  const t = Math.min(1, Math.max(0, (x - edge0) / (edge1 - edge0)));

  return t * t * (3 - 2 * t);
};
