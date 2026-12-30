import { abs, clamp, dot, exp, float, length, max, mix, pow, select, sqrt, step, vec2 } from 'three/tsl';
import type { Float, Vec2, Vec3 } from '../pass';
import { type PlanetPicture, ringOpticalDepth } from './nodes';

/** How the ground or the clouds of a body send light back. The names say what each was made for. */
export type PlanetFinish = 'plain' | 'jupiter' | 'mars' | 'moon' | 'saturn';

/** Rings that shade the body, for the finish `saturn` */
export interface PlanetRingShadow {
  /** Unit vector to the north pole */
  pole: Vec3;
  /** Radius (km) of the body at the equator and at the pole */
  radiiKm: Vec2;
  /** Inner and outer radius (km) of the rings */
  ringRadiiKm: Vec2;
  /** Red = opacity seen straight on, from the outer edge (u = 0) inward */
  opacity: PlanetPicture;
  /** 0 or 1 */
  hasRings: Float;
}

/** All directions are unit vectors in scene axes. */
export interface FinishInput {
  /** Lit color of the ground */
  lit: Vec3;
  normal: Vec3;
  toCamera: Vec3;
  toSun: Vec3;
  rings?: PlanetRingShadow;
}

const peakOf = (color: Vec3): Float => max(color.r, max(color.g, color.b));
/** Keeps bright ground below white. */
const compress = (color: Vec3, amount: number): Vec3 => {
  const peak = peakOf(color).toVar();

  return color.div(peak.mul(peak).mul(amount).add(1));
};

/** Turns the lit color of the ground into what the camera sees. */
export const PLANET_FINISHES: Readonly<Record<PlanetFinish, (input: FinishInput) => Vec3>> = {
  plain: ({ lit }) => lit,
  /** Bright cloud tops */
  jupiter: ({ lit }) => compress(lit, 0.4),
  /** Dust that darkens less toward the edge of the disk than plain ground does (Minnaert) */
  mars: ({ lit, normal, toCamera, toSun }) => {
    const mu0 = max(dot(normal, toSun), 0);
    const mu = max(dot(normal, toCamera), 0.05);

    return compress(
      lit
        .mul(0.8)
        .mul(pow(max(mu0.mul(mu), 0.02), -0.3))
        .toVar(),
      0.5
    );
  },
  /** Dark, loose ground: the full disk is evenly bright (Lommel-Seeliger). The floor keeps the edge of the night side dark. */
  moon: ({ lit, normal, toCamera, toSun }) => {
    const mu0 = max(dot(normal, toSun), 0);
    const mu = max(dot(normal, toCamera), 0);

    return compress(
      lit
        .mul(1.3)
        .div(max(mu0.add(mu), 0.6))
        .toVar(),
      0.4
    );
  },
  /** Cloud tops in the shadow of the rings */
  saturn: ({ lit, normal, toSun, rings }) => {
    if (!rings) {
      throw new Error('The finish "saturn" needs the rings');
    }
    const { pole } = rings;
    const sinLat = dot(normal, pole).toVar();
    const r2 = rings.radiiKm.mul(rings.radiiKm).toVar();
    // Point of the flattened planet whose surface faces along the normal.
    const point = r2.x
      .mul(normal.sub(pole.mul(sinLat)))
      .add(pole.mul(r2.y.mul(sinLat)))
      .div(sqrt(r2.x.mul(float(1).sub(sinLat.mul(sinLat))).add(r2.y.mul(sinLat).mul(sinLat))))
      .toVar();
    const sunSin = dot(toSun, pole).toVar();
    const toPlane = dot(point, pole)
      .negate()
      .div(select(abs(sunSin).lessThan(1e-4), float(1e-4), sunSin))
      .toVar();
    const u = length(point.add(toSun.mul(toPlane)))
      .sub(rings.ringRadiiKm.x)
      .div(rings.ringRadiiKm.y.sub(rings.ringRadiiKm.x))
      .toVar();
    const depth = ringOpticalDepth(rings.opacity.sample(vec2(float(1).sub(clamp(u, 0, 1)), 0.5)).r);
    const isCrossing = rings.hasRings.mul(step(0, toPlane)).mul(step(0, u)).mul(step(u, 1));
    const sunlight = mix(1, exp(depth.negate().div(max(abs(sunSin), 0.2))), isCrossing);

    // A little light reaches the shadow from the lit rings and the hazy air.
    return compress(lit.mul(mix(0.06, 0.85, sunlight)).toVar(), 0.25);
  },
};
