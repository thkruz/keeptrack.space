import type { mat3, mat4 } from 'gl-matrix';
import type { EarthshineResult } from '../mesh/earthshine';
import type { SatelliteShadowQuality } from '../mesh/mesh-shadow';
import type { MeshModel } from '../mesh-manager';

/**
 * Where the model is drawn: on the canvas, into the HDR scenery, or only its depth (on the canvas, after the scenery was
 * drawn with the model in it).
 */
export type ModelPass = 'canvas' | 'scenery' | 'depth';

/** The flag on the side of the model that faces the camera. Positions and directions are in model space. */
export interface ModelFlag {
  atlas: import('three/webgpu').Texture;
  /** Rect of the flag in the atlas: u0, v0, width, height */
  cell: ArrayLike<number>;
  center: ArrayLike<number>;
  direction: ArrayLike<number>;
  right: ArrayLike<number>;
  up: ArrayLike<number>;
  halfSize: number;
  alpha: number;
}

/** The satellite model of one frame. */
export interface ModelFrame {
  model: MeshModel;
  /** Model to world */
  matrix: mat4;
  /** Model normals to world */
  normalMatrix: mat3;
  /** Toward the Sun, in world space */
  sun: ArrayLike<number>;
  /** 0 in the Earth's shadow, 1 in full sunlight */
  inSun: number;
  earthshine: EarthshineResult;
  /** Toward the Earth, in model space */
  earthModel: ArrayLike<number>;
  shadowQuality: SatelliteShadowQuality;
  /** Toward the Sun in model space. Null when the model is not in sunlight. */
  sunModel: ArrayLike<number> | null;
  flag: ModelFlag | null;
  /** Layers of `surface-textures.ts`, or a neutral stand-in while `hasDetail` is false */
  detail: import('three/webgpu').Texture;
  hasDetail: boolean;
}
