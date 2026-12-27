import { DepthManager } from '@app/engine/rendering/depth-manager';
import { cameraProjectionMatrix, float, log2, max, positionView, select, uniform, varying } from 'three/tsl';
import type { Node } from 'three/webgpu';

const FLATTENED_DEPTH = 1e-4;

/**
 * The polar view is orthographic but keeps the logarithmic depth: every point has w = 1, so the engine shaders give them
 * all one depth and nothing is cut off near or far. three.js still cuts at the real clip z, so that is made tiny here.
 */
export const keepInDepthRange = (projection: number[]): void => {
  const isPerspective = projection[15] !== 1;

  if (isPerspective) {
    return;
  }
  for (const zRow of [2, 6, 10, 14]) {
    projection[zRow] *= FLATTENED_DEPTH;
  }
};

export interface LogDepthOptions {
  /** Below 1.0 pulls the surface toward the camera, like the `wScale` of `DepthManager.getLogDepthFragCode`. */
  wScale?: number;
  /** Keeps millimetres apart below 10 m. Needs the 32-bit depth buffer of WebGPU to have an effect. */
  isClose?: boolean;
  /** Clip position from the vertex shader. Only for materials that set their own `vertexNode`. */
  clip?: Node<'vec4'>;
  /** Always plain depth, for passes that never used the logarithmic one: lines in the polar view */
  isPlain?: boolean;
}

/**
 * KeepTrack's logarithmic depth for three.js materials. three.js has its own formula, which does not match ours, so
 * three.js objects and engine objects would hide each other wrongly.
 *
 * Every three.js material that draws into the main canvas needs `material.depthNode = depth.logDepth()`.
 */
export class DepthNodes {
  /** `logDepthBufFC` of the engine shaders. 0 on the flat map, which uses plain depth. */
  private readonly factor_ = uniform(0);

  /** @param isWebGpu clip z runs from 0 to 1 on WebGPU and from -1 to 1 on WebGL2 */
  constructor(private readonly isWebGpu: boolean) {}

  /** Undoes {@link keepInDepthRange}. */
  private readonly plainScale_ = uniform(1);

  update(isFlatMap: boolean, isOrthographic = false): void {
    this.plainScale_.value = isOrthographic && !isFlatMap ? 1 / FLATTENED_DEPTH : 1;
    this.factor_.value = isFlatMap ? 0 : DepthManager.getConfig().logDepthBufFC;
  }

  get factor(): number {
    return this.factor_.value;
  }

  /** Same encoding as `DepthManager.getLogDepthFragCode()`. */
  logDepth({ wScale = 1, isClose = false, clip, isPlain = false }: LogDepthOptions = {}): Node<'float'> {
    if (isPlain) {
      const clipZ = varying(this.plainClipZ_(clip ?? cameraProjectionMatrix.mul(positionView)));

      return clipZ.mul(0.5).add(0.5);
    }
    const position = varying(clip ?? cameraProjectionMatrix.mul(positionView));
    const w = max(position.w.mul(wScale), 1e-9);
    const half = this.factor_.mul(0.5);
    const far = log2(w.add(1)).mul(half);
    const near = w
      .mul(float(1).sub(w.mul(float(0.5).sub(w.div(3)))))
      .mul(1.442695041)
      .mul(half);
    const perspective = isClose ? select(w.lessThan(0.01), near, far) : far;
    const flat = position.z.div(position.w);

    return select(this.factor_.greaterThan(0), perspective, this.isWebGpu ? flat : flat.mul(0.5).add(0.5));
  }

  /** Clip z from -1 to 1 of an orthographic view, before it was flattened */
  private plainClipZ_(clip: Node<'vec4'>): Node<'float'> {
    return (this.isWebGpu ? clip.z.mul(2).sub(1) : clip.z).mul(this.plainScale_);
  }
}
