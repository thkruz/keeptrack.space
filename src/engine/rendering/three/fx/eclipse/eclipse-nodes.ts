import { abs, acos, clamp, float, If, length, max, normalize, sqrt } from 'three/tsl';
import type { Float, Vec3, Vec4 } from '../pass';
import { ECLIPSE_CRESCENT_DIMMING } from './eclipse-math';

/** One frame for all, in km. The origin must be near the planet, so that the numbers of the GPU are exact enough. */
export interface EclipseShadowInput {
  /** Place on the ground */
  point: Vec3;
  /** Center of the Sun, and its radius in w */
  sun: Vec4;
  /** Center of the moon, and its radius in w. A radius of 0 turns the shadow off, at the cost of one test. */
  moon: Vec4;
}

/** Same as `sunlightLeftAt` in eclipse-math.ts */
const lightLeftAt = (ratio: Float, apart: Float): Float => {
  const r2 = ratio.mul(ratio).toVar();
  const area = max(r2.oneMinus(), 0).toVar();

  If(apart.greaterThan(abs(ratio.oneMinus())), () => {
    const d2 = apart.mul(apart).toVar();
    const sunAngle = acos(clamp(d2.add(1).sub(r2).div(apart.mul(2)), -1, 1));
    const moonAngle = acos(clamp(d2.add(r2).sub(1).div(apart.mul(2).mul(ratio)), -1, 1));
    const kite = sqrt(max(ratio.add(1).sub(apart).mul(apart.add(1).sub(ratio)).mul(apart.sub(1).add(ratio)).mul(apart.add(1).add(ratio)), 0));

    area.assign(clamp(sunAngle.add(r2.mul(moonAngle)).sub(kite.mul(0.5)).div(Math.PI).oneMinus(), 0, 1));
  });

  return area.add(area.mul(area.oneMinus()).mul(area.sub(0.5)).mul(ECLIPSE_CRESCENT_DIMMING)) as unknown as Float;
};

/**
 * Part of the Sun's light that is left at a place, 0 (total eclipse) to 1. Multiply the direct light of the Sun with it.
 * Same as `sunlightLeft` in eclipse-math.ts. Call it inside `Fn`.
 */
export const eclipseSunlight = ({ point, sun, moon }: EclipseShadowInput): Float => {
  const left = float(1).toVar();

  If(moon.w.greaterThan(0), () => {
    const toSun = sun.xyz.sub(point).toVar();
    const toMoon = moon.xyz.sub(point).toVar();
    const sunSize = sun.w.div(length(toSun)).toVar();
    const ratio = moon.w.div(length(toMoon)).div(sunSize).toVar() as unknown as Float;
    const apart = length(normalize(toSun).sub(normalize(toMoon)))
      .div(sunSize)
      .toVar() as unknown as Float;

    If(apart.lessThan(ratio.add(1)), () => {
      left.assign(lightLeftAt(ratio, apart));
    });
  });

  return left as unknown as Float;
};
