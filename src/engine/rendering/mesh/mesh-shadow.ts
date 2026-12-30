import { settingsManager } from '@app/engine/core/engine-settings';

export type SatelliteShadowQuality = 'off' | 'low' | 'high';

/** Texels across the Sun picture, and across one tile of the ambient atlas. */
export const SHADOW_SIZES: Record<Exclude<SatelliteShadowQuality, 'off'>, { sun: number; tile: number }> = {
  low: { sun: 1024, tile: 128 },
  high: { sun: 2048, tile: 256 },
};
/** Redraw the Sun picture when the Sun has moved this far in the model's frame (cosine of 0.02 degrees). */
export const SUN_MOVED_COS = Math.cos((0.02 * Math.PI) / 180);
/** Atlas directions drawn per frame while a new model is being prepared. */
export const DIRECTIONS_PER_FRAME = 8;

/** The setting, lowered on phones. */
export const shadowQuality = (): SatelliteShadowQuality => {
  const setting = settingsManager.satelliteShadowQuality;

  return settingsManager.isMobileModeEnabled && setting === 'high' ? 'low' : setting;
};

/** Directions in the ambient atlas, spread evenly over the sphere. Must fit AMBIENT_GRID. */
export const AMBIENT_DIRECTIONS = 32;
/** Atlas layout: columns, rows. */
export const AMBIENT_GRID: readonly [number, number] = [8, 4];

export type Axes = { x: readonly number[]; y: readonly number[]; z: readonly number[] };

/** Right-handed axes around a unit direction (Duff et al. 2017, "Building an Orthonormal Basis, Revisited"). */
export const axesAround = (d: ArrayLike<number>): Axes => {
  const sign = d[2] >= 0 ? 1 : -1;
  const a = -1 / (sign + d[2]);
  const b = d[0] * d[1] * a;

  return { x: [1 + sign * d[0] * d[0] * a, sign * b, -sign * d[0]], y: [b, sign + d[1] * d[1] * a, -d[1]], z: [d[0], d[1], d[2]] };
};

/** Direction `i` of the ambient atlas: a Fibonacci spiral over the sphere. Points from the model outward. */
export const ambientDirection = (i: number): [number, number, number] => {
  const z = 1 - (2 * i + 1) / AMBIENT_DIRECTIONS;
  const r = Math.sqrt(1 - z * z);
  const phi = i * Math.PI * (3 - Math.sqrt(5));

  return [r * Math.cos(phi), r * Math.sin(phi), z];
};
