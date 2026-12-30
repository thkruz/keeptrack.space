import type * as THREE from 'three/webgpu';
import type { ThreeEffect } from './fx/effect';

/** What the engine offers to the code that connects an effect */
export interface EffectTools {
  isWebGpu: boolean;
  renderer: THREE.WebGPURenderer;
  /** Prepares work of the graphics card that draws nothing. WebGPU only. Fails when a shader does not build. */
  compileCompute(nodes: THREE.ComputeNode[]): Promise<void>;
}

export type EffectMaker<Input = unknown> = (tools: EffectTools) => ThreeEffect<Input>;
