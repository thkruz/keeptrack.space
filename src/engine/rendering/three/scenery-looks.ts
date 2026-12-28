import {
  abs,
  clamp,
  Discard,
  dot,
  exp,
  Fn,
  float,
  fwidth,
  length,
  max,
  min,
  mix,
  normalize,
  positionWorld,
  pow,
  select,
  smoothstep,
  sqrt,
  varying,
  vec2,
  vec3,
  vec4,
} from 'three/tsl';
import type * as THREE from 'three/webgpu';
import * as earth from './earth-nodes';
import { auroraShell, earthSurface } from './earth-surface';
import type { Float, SceneryParams, Vec3, Vec4 } from './scenery-params';
import { bodyNormal, bodySurface, cloudDeck, FINISHES, fromCenter, groundColor, NIGHT_LIGHT, ringOpticalDepth, slopeAt, surfaceUv } from './scenery-surface';
import type { SceneryOptions } from './scenery-types';

/**
 * How a part mixes with what is behind it.
 * - `covered`: the color is already weighted by its opacity.
 * - `veil`: the color is added, and alpha says how much of what is behind still shows.
 * - `glow`: light that adds up but cannot pass white.
 * - `alpha`: replaces only the alpha, and leaves the color.
 * - `tint`: multiplies what is behind by twice the color, so 0.5 changes nothing.
 */
export type SceneryBlend = 'solid' | 'mixed' | 'covered' | 'sky' | 'added' | 'veil' | 'glow' | 'alpha' | 'tint';

export interface SceneryLook {
  color: Vec4;
  blend: SceneryBlend;
  /** Leaves the alpha of the canvas as it is, for looks whose alpha is not their opacity */
  isAlphaKept?: boolean;
  /** For {@link SceneryLayer.paint}: fills a picture that has no depth */
  isPainted?: boolean;
  isDepthTested?: boolean;
  isDepthWritten?: boolean;
  /** Clip position, for looks that place their own vertices */
  clip?: Vec4;
  /** Vertices of a look without a shape from the engine */
  geometry?: THREE.BufferGeometry;
  /** Depth from 0 to 1, for looks that are not where their vertices are */
  depth?: Float;
  /** Moves the usual depth toward the camera, by a part of the whole depth range */
  depthPull?: Float;
}

/** Shaders of the Earth and of the ground of other bodies, for the looks of plugins, which cannot import them */
export const EARTH_TOOLS = { ...earth, earthSurface, bodyNormal, fromCenter, surfaceUv, groundColor, slopeAt, finishes: FINISHES, nightLight: NIGHT_LIGHT };

export type SceneryTools = typeof EARTH_TOOLS;

export type SceneryLookMaker = (p: SceneryParams, options: SceneryOptions, tools: SceneryTools) => SceneryLook;

/** Half-width of the shadow edge in planet radii; wider than life (about 0.0005) so that it reads as soft. */
const SHADOW_SOFTNESS = 0.006;
/** Display gain on the light that the rings scatter, chosen by eye against the planet. */
const RING_BRIGHTNESS = 1.5;

/** Same look as the shader in skybox-sphere.ts. */
const sky: SceneryLookMaker = (p) => {
  const uv = surfaceUv();
  const distance = varying(length(positionWorld));

  return {
    blend: 'sky',
    isDepthTested: false,
    color: Fn(() => {
      const color = p.picture('map').sample(vec2(float(1).sub(uv.x), uv.y));

      Discard(distance.lessThan(1));

      return color.mul(0.2);
    })() as unknown as Vec4,
  };
};

/** Same look as the shader in saturn-rings.ts. */
const saturnRings: SceneryLookMaker = (p) => ({
  blend: 'covered',
  isDepthWritten: true,
  color: Fn(() => {
    const point = fromCenter();
    const toCamera = normalize(p.vec3('camera').sub(point)).toVar();
    const toSun = p.vec3('sun');
    const pole = p.vec3('pole');
    const radii = p.vec2('radii');
    // The image runs from the outer edge inward; the mesh runs outward.
    const ringUv = vec2(float(1).sub(surfaceUv().x), 0.5).toVar();
    const opacity = p.picture('ringAlpha').sample(ringUv).r.toVar();
    const picture = p.picture('map').sample(ringUv).rgb.toVar();
    // Saturn's shadow, in space stretched along the pole so the flattened planet is a sphere.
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
  })() as unknown as Vec4,
});

/** Same look as the shader in uranus-rings.ts. `rings`: radius, drawn width and opacity of each ring. */
const thinRings: SceneryLookMaker = (p, { rings = [] }) => ({
  blend: 'mixed',
  color: Fn(() => {
    const point = fromCenter();
    const toSun = p.vec3('sun');
    const planet = p.float('planetRadius');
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
  })() as unknown as Vec4,
});

/** Same look as the shader in planet-atmosphere.ts. */
const air: SceneryLookMaker = (p) => ({
  blend: 'covered',
  color: Fn(() => {
    const pole = p.vec3('pole');
    const radius = p.float('radius');
    const height = p.float('scaleHeight');
    // Stretches along the pole so a flattened planet becomes a sphere of its equatorial radius.
    const toSphere = (v: Vec3): Vec3 => v.add(pole.mul(dot(v, pole).mul(p.float('stretch'))));
    const shell = toSphere(fromCenter()).toVar();
    const camera = toSphere(p.vec3('camera')).toVar();
    const sun = normalize(toSphere(p.vec3('sun'))).toVar();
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
      .sub(
        exp(
          p
            .float('opticalDepth')
            .negate()
            .mul(select(isOnGround, down, past))
        )
      )
      .toVar();
    const sunHeight = dot(up, sun).toVar();
    // Air stays lit a little past the day-night line because it stands above the ground.
    const reach = sqrt(height.mul(2).div(radius)).mul(2);
    const daylight = smoothstep(reach.negate(), 0.45, sunHeight);
    const lit = mix(p.vec3('twilightColor'), p.vec3('dayColor'), smoothstep(-0.05, 0.4, sunHeight)).toVar();
    const color = select(isOnGround, lit, mix(p.vec3('edgeColor'), lit, opacity));
    // Dust and haze throw light forward, so the edge brightens when the sun is behind the planet.
    const forward = pow(max(dot(ray, sun), 0), 6)
      .mul(p.float('forward'))
      .add(1);

    return vec4(color.mul(forward), 1).mul(opacity).mul(daylight);
  })() as unknown as Vec4,
});

export const SCENERY_LOOKS: Record<string, SceneryLookMaker> = {
  sky,
  body: (p, options) => ({ blend: 'solid', isDepthWritten: true, color: bodySurface(p, options) }),
  clouds: (p) => ({ blend: 'mixed', color: cloudDeck(p) }),
  saturnRings,
  thinRings,
  air,
  earth: (p) => ({ blend: 'mixed', isDepthWritten: true, color: earthSurface(p) }),
  earthAurora: (p) => ({ blend: 'added', color: auroraShell(p) }),
};
