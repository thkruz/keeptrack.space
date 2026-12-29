import type { DepthTexture, Texture } from 'three/webgpu';
import type { SceneryExposureSettings, SceneryFocusSettings } from '../scenery-passes';
import type { SceneryReprojection } from '../scenery-reprojection';

/** Kind of the effect that runs the steps between the scenery picture and the canvas */
export const SCENERY_FINISH = 'sceneryFinish';

export interface SceneryFinishInput {
  color: Texture;
  depth: DepthTexture;
  /** Size of these two */
  width: number;
  height: number;
  outputWidth: number;
  outputHeight: number;
  gamma: number;
  logDepthFC: number;
  /** How far the scenery was moved, in its own pixels: right and up. Null while frames are not averaged. */
  jitter: readonly [number, number] | null;
  /** Null after a cut */
  motion: SceneryReprojection | null;
  focus: SceneryFocusSettings | null;
  /** View depth of the selected satellite (km), or 0 */
  subjectKm: number;
  exposure: SceneryExposureSettings | null;
  /** Multiplies the light, on top of the automatic exposure */
  gain: number;
  /** Null for none */
  bloom: { threshold: number; radius: number } | null;
  /** Edge contrast to give back after averaging */
  sharpen: number;
  /** Depth below this belongs to the satellite model, which draws its own depth later. */
  modelDepth: number;
  nowMs: number;
}
