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

/** Filters that read the smaller versions of a picture */
const isMipFilter = (filter: number): boolean => filter >= 0x2700;

/**
 * The picture without its smaller versions, which can be empty. WebGL ignores them with a filter such as LINEAR, but
 * three.js would read them on WebGPU.
 */
const largestOnly = (texture: GPUTexture): GPUTexture =>
  ({
    width: texture.width,
    height: texture.height,
    depthOrArrayLayers: texture.depthOrArrayLayers,
    format: texture.format,
    mipLevelCount: 1,
    createView: (descriptor: GPUTextureViewDescriptor) => texture.createView(descriptor),
  }) as unknown as GPUTexture;

/** What WebGL reads from a texture without a picture. WebGPU cannot read such a texture. */
const black = (isLayers: boolean): THREE.Texture => {
  const pixel = new Uint8Array([0, 0, 0, 255]);
  const picture = isLayers ? new THREE.DataArrayTexture(pixel, 1, 1, 1) : new THREE.DataTexture(pixel, 1, 1);

  // With "nearest", three.js builds a shader that never smooths the real picture that comes later.
  picture.minFilter = THREE.LinearFilter;
  picture.magFilter = THREE.LinearFilter;
  picture.needsUpdate = true;

  return picture;
};
const EMPTY = { image: black(false), layers: black(true) };

/** The part of a texture node that reads one texel of a depth picture. */
export interface DepthTextureNode {
  value: THREE.Texture;
  load(texel: THREE.Node<'ivec2'>): THREE.Node<'float'>;
}

/** Lets three.js read textures that the engine made, without a copy. The engine keeps owning them. */
export class EngineTextures {
  private readonly wrappers_ = new WeakMap<object, { wrapper: THREE.ExternalTexture; minFilter: number }>();

  constructor(private readonly isWebGpu_: boolean) {}

  /** Black while the texture has no picture: it is still loading, or it did not load. */
  get(source: WebGLTexture | THREE.Texture, kind: 'image' | 'layers' | 'depth' = 'image'): THREE.Texture {
    if (source instanceof THREE.Texture) {
      return source;
    }
    // The engine can give a texture new storage. three.js needs a new wrapper then.
    const held = this.isWebGpu_ ? (source as unknown as GlTexture).gpu : source;

    if (!held && kind !== 'depth') {
      return EMPTY[kind];
    }
    if (!held) {
      throw new Error('The depth picture of the engine is empty');
    }
    let known = this.wrappers_.get(held);
    // The engine can add the smaller versions later. Always undefined on WebGL.
    const { minFilter } = source as unknown as GlTexture;

    if (known?.minFilter !== minFilter) {
      known?.wrapper.dispose();
      known = undefined;
    }
    if (!known) {
      known = { wrapper: this.wrap_(held, source, kind), minFilter };
      this.wrappers_.set(held, known);
    }

    return known.wrapper;
  }

  private wrap_(held: object, source: WebGLTexture, kind: 'image' | 'layers' | 'depth'): THREE.ExternalTexture {
    // A framebuffer copy needs the actual GPUTexture. Single-level attachments already expose only level zero.
    const isWhole = !this.isWebGpu_ || (held as GPUTexture).mipLevelCount === 1 || isMipFilter((source as unknown as GlTexture).minFilter);
    const wrapper = new THREE.ExternalTexture((isWhole ? held : largestOnly(held as GPUTexture)) as never);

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
