import { uniformTexture } from 'three/tsl';
import * as THREE from 'three/webgpu';
import type { GlTexture } from '../webgpu/gl-objects';

/** The WebGL numbers of wrap modes and filters */
const CONSTANTS: Record<number, number> = {
  0x2901: THREE.RepeatWrapping,
  0x812f: THREE.ClampToEdgeWrapping,
  0x8370: THREE.MirroredRepeatWrapping,
  0x2600: THREE.NearestFilter,
  0x2601: THREE.LinearFilter,
  0x2700: THREE.NearestMipmapNearestFilter,
  0x2701: THREE.LinearMipmapNearestFilter,
  0x2702: THREE.NearestMipmapLinearFilter,
  0x2703: THREE.LinearMipmapLinearFilter,
};

/** The part of a texture node that reads one texel of a depth picture. */
export interface DepthTextureNode {
  value: THREE.Texture;
  load(texel: THREE.Node<'ivec2'>): THREE.Node<'float'>;
}

/** Lets three.js read textures that the engine made, without a copy. The engine keeps owning them. */
export class EngineTextures {
  private readonly wrappers_ = new WeakMap<object, THREE.ExternalTexture>();

  constructor(private readonly isWebGpu_: boolean) {}

  get(source: WebGLTexture, kind: 'image' | 'layers' | 'depth' = 'image'): THREE.ExternalTexture {
    // The engine can give a texture new storage. three.js needs a new wrapper then.
    const held = this.isWebGpu_ ? (source as unknown as GlTexture).gpu : source;

    if (!held) {
      throw new Error('The engine texture has no picture yet');
    }
    let wrapper = this.wrappers_.get(held);

    if (!wrapper) {
      wrapper = this.wrap_(held, source, kind);
      this.wrappers_.set(held, wrapper);
    }

    return wrapper;
  }

  private wrap_(held: object, source: WebGLTexture, kind: 'image' | 'layers' | 'depth'): THREE.ExternalTexture {
    const wrapper = new THREE.ExternalTexture(held as never);

    if (kind === 'layers') {
      Object.assign(wrapper, { isArrayTexture: true });
    }
    if (!this.isWebGpu_) {
      return wrapper; // WebGL reads wrap modes and filters from the texture itself
    }
    if (kind === 'depth') {
      // Not on WebGL: three.js would read it upside down there, as it does with its own depth pictures.
      Object.assign(wrapper, { isDepthTexture: true, compareFunction: null });
    }
    const { wrapS, wrapT, minFilter, magFilter, anisotropy } = source as unknown as GlTexture;

    wrapper.wrapS = CONSTANTS[wrapS] as THREE.Wrapping;
    wrapper.wrapT = CONSTANTS[wrapT] as THREE.Wrapping;
    wrapper.minFilter = CONSTANTS[minFilter] as THREE.MinificationTextureFilter;
    wrapper.magFilter = CONSTANTS[magFilter] as THREE.MagnificationTextureFilter;
    wrapper.anisotropy = anisotropy;

    return wrapper;
  }
}

/** A depth picture in a shader. Assign `value` to use another one. */
export const depthTexture = (first: THREE.Texture): DepthTextureNode => {
  const node = uniformTexture(first) as unknown as { value: THREE.Texture; load(texel: THREE.Node<'ivec2'>): THREE.Node<'vec4'> };

  return {
    get value() {
      return node.value;
    },
    set value(picture: THREE.Texture) {
      node.value = picture;
    },
    load: (texel) => node.load(texel).r as unknown as THREE.Node<'float'>,
  };
};
