/** Number, or two to four numbers, that a shader of the scenery reads. */
export type SceneryValue = number | ArrayLike<number>;

export interface SceneryPicture {
  /** Null while it is not loaded: the shader then reads white. */
  source: WebGLTexture | null;
  /** Tiles in an array texture */
  isLayers?: boolean;
}

/** One vertex: position 3, normal 3, texture coordinates 2 */
export const SCENERY_VERTEX_FLOATS = 8;

export interface SceneryShape {
  vertices: Float32Array;
  indices: Uint16Array | Uint32Array;
}

/** Last step of the surface shader of a body: how its ground or clouds send light back. */
export type SurfaceFinish = 'plain' | 'jupiter' | 'mars' | 'moon' | 'saturn';

/** Choices that make another shader. They stay the same for one owner. */
export interface SceneryOptions {
  finish?: SurfaceFinish;
  relief?: 'none' | 'heights' | 'slopes';
  tiles?: 'none' | 'color' | 'gray';
  /** Numbers of each copy, for looks that draw many of the same thing */
  instances?: Float32Array;
  /** Radius (km), drawn width (km) and optical depth of each thin ring */
  rings?: readonly (readonly [number, number, number])[];
}

/** Something that is drawn behind the dots and lines: the sky, a planet, its rings or its air. */
export interface SceneryPart {
  /** Keeps its shader and shape from frame to frame */
  owner: object;
  /** Name of a registered look */
  kind: string;
  options?: SceneryOptions;
  /** Null for looks that make their own vertices */
  shape: SceneryShape | null;
  /** Place and attitude, column-major. Leave out for none. */
  matrix?: ArrayLike<number>;
  /** Added after the matrix (km) */
  offset?: ArrayLike<number>;
  values: Record<string, SceneryValue>;
  pictures?: Record<string, SceneryPicture>;
}
