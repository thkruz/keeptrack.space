import type { mat3, mat4 } from 'gl-matrix';
import type { EarthshineResult } from '../mesh/earthshine';
import type { ShadowPictures } from '../mesh/mesh-shadow';
import type { MeshModel } from '../mesh-manager';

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
  shadow: ShadowPictures;
  /** Layers of `surface-textures.ts`, or a neutral stand-in while `hasDetail` is false */
  detail: WebGLTexture;
  hasDetail: boolean;
}
