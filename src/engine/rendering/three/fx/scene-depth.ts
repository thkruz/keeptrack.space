import type { Float } from './pass';

/**
 * The depth numbers of the project that uses an effect, as shader code. An effect never assumes how depth is stored:
 * a project can use normal, reversed or logarithmic depth. `distance` is measured along the view direction, not along
 * the ray, in the length unit of the effect.
 */
export interface SceneDepth {
  /** Number to write, for something at this distance */
  fromDistance(distance: Float): Float;
  /** Distance of a stored number. Must be very large where nothing was drawn. */
  toDistance(depth: Float): Float;
}
