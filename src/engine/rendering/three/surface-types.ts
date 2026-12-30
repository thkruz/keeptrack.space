/** What callers hand to {@link SurfaceLayer}. No three.js here, so engine and plugin code can import it freely. */
import type { mat4 } from 'gl-matrix';

export type Rgba = readonly number[] | Float32Array;

/** Geometry that stays on the graphics card. Keep one object per mesh: the layer recognizes it by identity. */
export interface SurfaceShape {
  /** x, y, z per vertex */
  vertices: Float32Array;
  /** Triangles */
  indices: Uint16Array | Uint32Array;
  /** Red, green, blue, alpha per vertex, multiplied by the color of the draw */
  colors?: Float32Array;
  /** u, v per vertex, v from the bottom. Needs `image`. */
  uvs?: Float32Array;
  image?: HTMLCanvasElement;
  /** Add 1 after a change to the contents of the arrays. A new array is noticed without it. */
  version: number;
}

export interface FillOptions {
  /** Ground fills sit above streamed terrain, while the globe still hides the far side. */
  isGround?: boolean;
  /** Drawn over everything, without a depth test */
  isOnTop?: boolean;
  /** Pulled slightly toward the camera, for shapes that lie on another surface */
  isPulled?: boolean;
}

/** Ground area of a sensor, decided per pixel on the flat map. Angles in degrees, except where noted. */
export interface FlatCoverage {
  /** Latitude and longitude in radians */
  sensorLatLon: readonly [number, number];
  /** Start and width */
  azLimits: readonly [number, number];
  elLimits: readonly [number, number];
  /** Kilometers */
  rngLimits: readonly [number, number];
}

export interface SurfaceOptions extends FillOptions {
  color: Rgba;
  /** Applied before `shift` */
  matrix?: mat4;
  /** World shift in kilometers */
  shift?: ArrayLike<number>;
  coverage?: FlatCoverage;
}
