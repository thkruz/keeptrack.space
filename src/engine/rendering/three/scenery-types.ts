import type { RenderTarget, Texture } from 'three/webgpu';

/** Number, two to four numbers, or a matrix (9 or 16 numbers, column-major), that a shader of the scenery reads. */
export type SceneryValue = number | ArrayLike<number>;

export interface SceneryPicture {
  /** Null while it is not loaded: the shader then reads white. */
  source: WebGLTexture | Texture | null;
  /** Static canvas owned by this material. Leave source null for these pictures. */
  canvas?: HTMLCanvasElement | OffscreenCanvas;
  premultiplyAlpha?: boolean;
  /** A Three.js texture owned and released by the caller. */
  native?: Texture;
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
  /** Choices of a look that a plugin made */
  choices?: Readonly<Record<string, string | number | boolean>>;
  /** Radius (km), drawn width (km) and optical depth of each thin ring */
  rings?: readonly (readonly [number, number, number])[];
}

/** Numbers of each copy, for looks that draw many small squares */
export interface SceneryCopies {
  /** Stays the same array for one owner */
  data: Float32Array;
  /** Numbers of one copy */
  floats: number;
  /** Copies to draw, from the first */
  count: number;
  /** Change it after new numbers were written. */
  version?: number;
  /** This many copies, from the first, have new numbers every time. */
  moving?: number;
}

/** A picture of the engine without depth, which a look fills. Its framebuffer holds only this texture. */
export type SceneryCanvas =
  | RenderTarget
  | {
      framebuffer: WebGLFramebuffer;
      texture: WebGLTexture;
      width: number;
      height: number;
    };

/** Something that is drawn behind the dots and lines: the sky, a planet, its rings or its air. */
export interface SceneryPart {
  /** Keeps its shader and shape from frame to frame */
  owner: object;
  /** Owner of the effect that the look reads, when that is not `owner` */
  effectOwner?: object;
  /**
   * Parts with the same family share one shader, for many parts of one kind such as map tiles. They need the same kind,
   * options, and names of values and pictures.
   */
  family?: object;
  /** Name of a registered look */
  kind: string;
  options?: SceneryOptions;
  /** Null for looks that make their own vertices */
  shape: SceneryShape | null;
  copies?: SceneryCopies;
  /** Place and attitude, column-major. Leave out for none. */
  matrix?: ArrayLike<number>;
  /** Added after the matrix (km) */
  offset?: ArrayLike<number>;
  values: Record<string, SceneryValue>;
  pictures?: Record<string, SceneryPicture>;
}
