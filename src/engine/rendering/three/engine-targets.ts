import * as THREE from 'three/webgpu';
import type { GlTexture } from '../webgpu/gl-objects';
import { EngineTextures } from './model-textures';

/** A framebuffer of the engine with one color texture and maybe a depth texture, one sample per pixel. */
export interface EngineTarget {
  framebuffer: WebGLFramebuffer;
  color: WebGLTexture;
  depth: WebGLTexture | null;
  width: number;
  height: number;
}

/** The camera and depth resolve agree on bottom-first storage, including native HDR scenery. */
const bottomFirst = new WeakSet<object>();

export const markBottomFirst = (target: THREE.RenderTarget): void => {
  bottomFirst.add(target);
};
export const isBottomFirstTarget = (target: object | null | undefined): boolean => Boolean(target && bottomFirst.has(target));

/** Lets three.js draw into framebuffers that the engine made. The engine keeps owning the textures. */
export class EngineTargets {
  private readonly targets_ = new WeakMap<WebGLFramebuffer, { target: THREE.RenderTarget; source: EngineTarget }>();
  private readonly textures_: EngineTextures;

  constructor(
    private readonly renderer_: THREE.WebGPURenderer,
    private readonly isWebGpu_: boolean
  ) {
    this.textures_ = new EngineTextures(isWebGpu_);
  }

  get(source: EngineTarget): THREE.RenderTarget {
    const known = this.targets_.get(source.framebuffer);

    if (known && known.source.color === source.color && known.source.depth === source.depth && known.source.width === source.width && known.source.height === source.height) {
      return known.target;
    }
    known?.target.dispose();
    const target = this.create_(source);

    this.targets_.set(source.framebuffer, { target, source: { ...source } });

    return target;
  }

  private create_({ color, depth, width, height }: EngineTarget): THREE.RenderTarget {
    const target = new THREE.RenderTarget(width, height, { depthBuffer: depth !== null, stencilBuffer: false, samples: 0 });

    target.texture = this.attachment_(color, 'image', width, height);
    target.texture.type = THREE.HalfFloatType;
    markBottomFirst(target);
    if (!depth) {
      return target;
    }
    target.depthTexture = this.attachment_(depth, 'depth', width, height) as unknown as THREE.DepthTexture;
    // three.js clears the depth of a target the first time it draws there, even without autoClear. This one has a picture.
    (this.renderer_ as unknown as { _textures: { get(key: object): { depthInitialized?: boolean } } })._textures.get(target).depthInitialized = true;

    return target;
  }

  private attachment_(source: WebGLTexture, kind: 'image' | 'depth', width: number, height: number): THREE.Texture {
    const wrapper = this.textures_.get(source, kind);

    Object.assign(wrapper, { image: { width, height, depth: 1 } });
    if (this.isWebGpu_) {
      // three.js does not ask an external texture for its format; share-webgpu.ts hands this one over.
      wrapper.userData.gpuFormat = (source as unknown as GlTexture).info?.format;
    }

    return wrapper;
  }
}
