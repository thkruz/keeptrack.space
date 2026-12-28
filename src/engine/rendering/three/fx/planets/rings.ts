import { abs, clamp, Discard, dot, exp, Fn, float, fwidth, length, max, min, mix, normalize, pow, select, smoothstep, vec2, vec3, vec4 } from 'three/tsl';
import type { Float, Vec2, Vec3, Vec4 } from '../pass';
import { bodyUv, fromBodyCenter, type PlanetPicture, ringOpticalDepth } from './nodes';

/** Half-width of the shadow edge in planet radii; wider than life (about 0.0005) so that it reads as soft. */
const SHADOW_SOFTNESS = 0.006;
/** Display gain on the light that the rings scatter, chosen by eye against the planet. */
const RING_BRIGHTNESS = 1.5;

/** All vectors are in scene axes. The shape is a flat ring; its u runs from the inner edge (0) to the outer edge (1). */
export interface PlanetRingsInput {
  /** Color from the outer edge (u = 0) inward */
  map: PlanetPicture;
  /** Red = opacity seen straight on, in the same order */
  opacity: PlanetPicture;
  /** Unit vector */
  toSun: Vec3;
  /** Camera from the middle of the planet (km) */
  camera: Vec3;
  /** Unit vector to the north pole of the planet */
  pole: Vec3;
  /** Radius (km) of the planet at the equator and at the pole */
  radiiKm: Vec2;
}

/** Broad rings like those of Saturn, with the shadow of the planet. The color is already weighted by alpha. */
export const planetRings = ({ map, opacity: opacityMap, toSun, camera, pole, radiiKm: radii }: PlanetRingsInput): Vec4 =>
  Fn(() => {
    const point = fromBodyCenter();
    const toCamera = normalize(camera.sub(point)).toVar();
    // The image runs from the outer edge inward; the mesh runs outward.
    const ringUv = vec2(float(1).sub(bodyUv().x), 0.5).toVar();
    const opacity = opacityMap.sample(ringUv).r.toVar();
    const picture = map.sample(ringUv).rgb.toVar();
    // The planet's shadow, in space stretched along the pole so the flattened planet is a sphere.
    const sunSin = dot(toSun, pole).toVar();
    const stretch = radii.x.div(radii.y).sub(1);
    const stretched = point.add(pole.mul(dot(point, pole).mul(stretch))).toVar();
    const sunRay = normalize(toSun.add(pole.mul(sunSin.mul(stretch)))).toVar();
    const along = dot(stretched, sunRay).toVar();
    const miss = length(stretched.sub(sunRay.mul(along))).toVar();
    const softness = max(radii.x.mul(SHADOW_SOFTNESS), fwidth(miss)).toVar();

    Discard(opacity.lessThan(0.02));
    const sunlight = select(along.lessThan(0), smoothstep(radii.x.sub(softness), radii.x.add(softness), miss), float(1));
    const depth = ringOpticalDepth(opacity).toVar();
    const cameraSin = dot(toCamera, pole).toVar();
    // Floors keep the rings visible when the sun or the camera is nearly in their plane.
    const mu0 = max(abs(sunSin), 0.06).toVar();
    const mu = max(abs(cameraSin), 0.03).toVar();
    // Light scattered once by the ring particles (Chandrasekhar). Thin rings are bright from behind, dense ones dark.
    const front = mu0.div(mu0.add(mu)).mul(float(1).sub(exp(depth.negate().mul(float(1).div(mu0).add(float(1).div(mu))))));
    const gap = select(abs(mu0.sub(mu)).lessThan(0.004), float(0.004), mu0.sub(mu)).toVar();
    const back = mu0.div(gap).mul(exp(depth.negate().div(mu0)).sub(exp(depth.negate().div(mu0.sub(gap)))));
    const forward = pow(max(dot(toCamera.negate(), toSun), 0), 4);
    const light = select(sunSin.mul(cameraSin).greaterThan(0), front, back).mul(RING_BRIGHTNESS).mul(forward.add(1));
    // A slanted sight line crosses more ring.
    const cover = float(1)
      .sub(exp(depth.negate().div(max(mu, 0.3))))
      .toVar();
    // Particles of the thin C ring and Cassini Division reflect less than half as much as those of the A and B rings.
    const albedo = mix(0.4, 1, smoothstep(0.1, 0.5, depth));

    return vec4(picture.mul(cover.mul(0.004).add(light.mul(albedo).mul(sunlight))), cover);
  })() as unknown as Vec4;

/** Radius (km), drawn width (km) and optical depth of a ring */
export type ThinRing = readonly [radiusKm: number, widthKm: number, opticalDepth: number];

export interface ThinPlanetRingsInput {
  rings: readonly ThinRing[];
  /** Unit vector in scene axes */
  toSun: Vec3;
  planetRadiusKm: Float;
}

/** Narrow dark rings like those of Uranus, never thinner than they can be drawn. Alpha is the opacity; the color is not weighted. */
export const thinPlanetRings = ({ rings, toSun, planetRadiusKm: planet }: ThinPlanetRingsInput): Vec4 =>
  Fn(() => {
    const point = fromBodyCenter();
    const r = length(point).toVar();
    const pixel = max(fwidth(r), 1).toVar();
    const cover = float(0).toVar();

    for (const [radius, width, depth] of rings) {
      const overlap = min(r.add(pixel.mul(0.5)), radius + width / 2).sub(max(r.sub(pixel.mul(0.5)), radius - width / 2));

      cover.addAssign(clamp(overlap.div(pixel), 0, 1).mul(1 - Math.exp(-depth)));
    }
    Discard(cover.lessThan(0.004));
    const along = dot(point, toSun).toVar();
    const miss = length(point.sub(toSun.mul(along)));
    const sunlight = select(along.lessThan(0), smoothstep(planet.mul(0.99), planet.mul(1.01), miss), float(1));

    // Charcoal gray: the real rings reflect about 2% of the light. Drawn brighter so they show against black.
    return vec4(vec3(0.34, 0.34, 0.35).mul(mix(0.03, 1, sunlight)), min(cover, 1));
  })() as unknown as Vec4;
