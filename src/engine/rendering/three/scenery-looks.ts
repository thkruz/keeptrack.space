import { Discard, Fn, float, length, positionWorld, varying, vec2 } from 'three/tsl';
import type * as THREE from 'three/webgpu';
import * as earth from './earth-nodes';
import { auroraShell, earthSurface, sunlightLeft } from './earth-surface';
import { type PlanetSurfaceInput, planetAir, planetCloudDeck, planetRings, planetSurface, thinPlanetRings } from './fx/planets';
import { bodyNormal, fromBodyCenter as fromCenter, bodyUv as surfaceUv } from './fx/planets/nodes';
import type { Float, SceneryParams, Vec4 } from './scenery-params';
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
  /** Release any pictures owned by the look itself. */
  dispose?(): void;
  color: Vec4;
  blend: SceneryBlend;
  /** For the `sky` blend: how much faint light is brightened, from 0 to 1. Without it, 0.45. */
  boost?: Float;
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

export type SceneryLookMaker = (p: SceneryParams, options: SceneryOptions, tools: SceneryTools) => SceneryLook;

const sky: SceneryLookMaker = (p) => {
  const uv = surfaceUv();
  const distance = varying(length(positionWorld));

  return {
    blend: 'sky',
    boost: p.float('boost'),
    isDepthTested: false,
    color: Fn(() => {
      const color = p.picture('map').sample(vec2(float(1).sub(uv.x), uv.y));

      Discard(distance.lessThan(1));

      return color.mul(0.2);
    })() as unknown as Vec4,
  };
};

/** Ground or cloud tops of a planet or moon. */
const worldGround = (p: SceneryParams, { finish = 'plain', relief = 'none', tiles = 'none' }: SceneryOptions): Vec4 => {
  const isSaturn = finish === 'saturn';
  const input: PlanetSurfaceInput = { map: p.picture('map'), toSun: p.vec3('sun'), camera: p.vec3('camera'), tint: p.vec3('tint'), finish };

  if (tiles !== 'none') {
    input.mapTiles = { tiles: p.picture('mapTiles'), table: p.picture('mapTable'), gutter: p.float('mapGutter'), isGray: tiles === 'gray' };
  }
  if (isSaturn) {
    input.rings = { pole: p.vec3('pole'), radiiKm: p.vec2('radii'), ringRadiiKm: p.vec2('ringRadii'), opacity: p.picture('ringAlpha'), hasRings: p.float('hasRings') };
  }
  if (relief === 'slopes') {
    input.relief = { kind: 'slopes', picture: p.picture('relief'), scale: p.float('reliefScale'), pole: p.vec3('pole') };
    if (tiles !== 'none') {
      input.relief.tiles = { tiles: p.picture('slopeTiles'), table: p.picture('slopeTable'), gutter: p.float('slopeGutter'), layersUp: p.float('slopeLayer') };
    }
  } else if (relief !== 'none') {
    input.relief = { kind: 'heights', picture: p.picture('relief'), scaleKm: p.float('reliefScale'), radiusKm: p.float('radius') };
  }

  return planetSurface(input);
};

/** The clouds around a world that has a ground below them. */
const worldClouds = (p: SceneryParams): Vec4 =>
  planetCloudDeck({ map: p.picture('map'), toSun: p.vec3('sun'), camera: p.vec3('camera'), tint: p.vec3('tint'), opacity: p.float('opacity') });

/** Shaders of the engine for the looks of plugins, which cannot import them */
export const SCENERY_TOOLS = { ...earth, earthSurface, sunlightLeft, bodyNormal, fromCenter, surfaceUv, worldGround, worldClouds };

export type SceneryTools = typeof SCENERY_TOOLS;

/** Saturn's textured rings and the shadow cast by the planet. */
const saturnRings: SceneryLookMaker = (p) => ({
  blend: 'covered',
  isDepthWritten: true,
  color: planetRings({
    map: p.picture('map'),
    opacity: p.picture('ringAlpha'),
    toSun: p.vec3('sun'),
    camera: p.vec3('camera'),
    pole: p.vec3('pole'),
    radiiKm: p.vec2('radii'),
  }),
});

/** Uranus rings use the radius, drawn width and optical depth of each band. */
const thinRings: SceneryLookMaker = (p, { rings = [] }) => ({
  blend: 'mixed',
  color: thinPlanetRings({ rings, toSun: p.vec3('sun'), planetRadiusKm: p.float('planetRadius') }),
});

/** Atmospheric scattering around a planet or moon, including an oblate limb. */
const air: SceneryLookMaker = (p) => ({
  blend: 'covered',
  color: planetAir({
    toSun: p.vec3('sun'),
    camera: p.vec3('camera'),
    pole: p.vec3('pole'),
    radiusKm: p.float('radius'),
    stretch: p.float('stretch'),
    scaleHeightKm: p.float('scaleHeight'),
    opticalDepth: p.float('opticalDepth'),
    dayColor: p.vec3('dayColor'),
    twilightColor: p.vec3('twilightColor'),
    edgeColor: p.vec3('edgeColor'),
    forward: p.float('forward'),
  }),
});

export const SCENERY_LOOKS: Record<string, SceneryLookMaker> = {
  sky,
  body: (p, options) => ({ blend: 'solid', isDepthWritten: true, color: worldGround(p, options) }),
  clouds: (p) => ({ blend: 'mixed', color: worldClouds(p) }),
  saturnRings,
  thinRings,
  air,
  earth: (p) => ({ blend: 'mixed', isDepthWritten: true, color: earthSurface(p) }),
  earthAurora: (p) => ({ blend: 'added', color: auroraShell(p) }),
};
