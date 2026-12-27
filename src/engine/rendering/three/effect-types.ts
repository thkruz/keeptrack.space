import type * as THREE from 'three/webgpu';
import type { ThreeEffect } from './fx/effect';

/** What the engine offers to the code that connects an effect */
export interface EffectTools {
  isWebGpu: boolean;
  renderer: THREE.WebGPURenderer;
  /** Lets three.js read a picture of the engine without a copy. Ask again for every frame: the engine can replace it. */
  picture(source: WebGLTexture, kind?: 'image' | 'layers' | 'depth'): THREE.Texture;
}

export type EffectMaker<Input = unknown> = (tools: EffectTools) => ThreeEffect<Input>;
