import { Discard, dot, exp, Fn, float, length, max, min, mix, normalize, pow, select, smoothstep, sqrt, vec4 } from 'three/tsl';
import type { Float, Vec3, Vec4 } from '../pass';
import { fromBodyCenter } from './nodes';

/** All vectors are in scene axes. The shape is a closed shell around the body. */
export interface PlanetAirInput {
  /** Unit vector */
  toSun: Vec3;
  /** Camera from the middle of the body (km) */
  camera: Vec3;
  /** Unit vector to the north pole */
  pole: Vec3;
  /** At the equator */
  radiusKm: Float;
  /** Equatorial radius over polar radius, minus 1. 0 for a ball. */
  stretch: Float;
  /** Height (km) in which the air gets thinner by a factor of e */
  scaleHeightKm: Float;
  /** Of the whole air, looking straight down */
  opticalDepth: Float;
  dayColor: Vec3;
  twilightColor: Vec3;
  /** Color of the thin air above the edge of the disk */
  edgeColor: Vec3;
  /** How much brighter the air gets when the Sun is behind it */
  forward: Float;
}

/** The thin air of a body, seen from outside it. The color is already weighted by alpha. */
export const planetAir = (input: PlanetAirInput): Vec4 =>
  Fn(() => {
    const { pole, radiusKm: radius, scaleHeightKm: height } = input;
    // Stretches along the pole so a flattened planet becomes a sphere of its equatorial radius.
    const toSphere = (v: Vec3): Vec3 => v.add(pole.mul(dot(v, pole).mul(input.stretch)));
    const shell = toSphere(fromBodyCenter()).toVar();
    const camera = toSphere(input.camera).toVar();
    const sun = normalize(toSphere(input.toSun)).toVar();
    const ray = normalize(shell.sub(camera)).toVar();

    // Far side of the shell: the near side already covers this sight line.
    Discard(dot(ray, shell).greaterThan(0));
    const closest = camera.sub(ray.mul(dot(camera, ray))).toVar();
    const closestR = length(closest).toVar();
    const isOnGround = closestR.lessThan(radius).toVar();
    // Air mass of a sight line that leaves the surface horizontally (Chapman's limit).
    const grazing = sqrt(radius.div(height).mul(1.5708)).toVar();
    const ground = closest.sub(ray.mul(sqrt(max(radius.mul(radius).sub(closestR.mul(closestR)), 0))));
    const up = select(isOnGround, ground.div(radius), closest.div(closestR)).toVar();
    const down: Float = float(1).div(max(dot(ray, up).negate(), 0).add(float(1).div(grazing)));
    const past: Float = grazing.mul(2).mul(exp(min(radius.sub(closestR).div(height), 0)));
    const opacity = float(1)
      .sub(exp(input.opticalDepth.negate().mul(select(isOnGround, down, past))))
      .toVar();
    const sunHeight = dot(up, sun).toVar();
    // Air stays lit a little past the day-night line because it stands above the ground.
    const reach = sqrt(height.mul(2).div(radius)).mul(2);
    const daylight = smoothstep(reach.negate(), 0.45, sunHeight);
    const lit = mix(input.twilightColor, input.dayColor, smoothstep(-0.05, 0.4, sunHeight)).toVar();
    const color = select(isOnGround, lit, mix(input.edgeColor, lit, opacity));
    // Dust and haze throw light forward, so the edge brightens when the sun is behind the planet.
    const forward = pow(max(dot(ray, sun), 0), 6)
      .mul(input.forward)
      .add(1);

    return vec4(color.mul(forward), 1).mul(opacity).mul(daylight);
  })() as unknown as Vec4;
