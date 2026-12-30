/** What callers hand to {@link LineLayer}. No three.js here, so engine code can import it freely. */
import type { LineOptions } from '../line-manager/line';

export interface LineView {
  /**
   * - globe: points in space
   * - flat: the flat map, points are projected to it
   * - polar: the sky above a sensor, points are Earth-fixed
   */
  mode: 'globe' | 'flat' | 'polar';
  gmst: number;
  /** Middle of the flat map in kilometers */
  flatMapCenterX: number;
  sensorEcef: ArrayLike<number>;
  /** Column-major 3x3 */
  ecefToEnu: ArrayLike<number>;
}

export interface PathOptions extends LineOptions {
  /** Replaces the first point. Always inertial. */
  head?: ArrayLike<number> | null;
  /** Added to `head` in place of `offset` */
  headOffset?: ArrayLike<number>;
}
