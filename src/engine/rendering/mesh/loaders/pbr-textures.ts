import * as THREE from 'three/webgpu';
import { StaticImages } from '../../three/static-images';
import { releaseMipPixels } from '../model-mipmaps';
import type { PbrGpu, PbrSource, PbrTexture } from '../pbr-material';

// glTF sampler enums are WebGL numbers, distinct from the Three.js constants.
const wrap = (value: number) => {
  if (value === 10497) {
    return THREE.RepeatWrapping;
  }
  return value === 33648 ? THREE.MirroredRepeatWrapping : THREE.ClampToEdgeWrapping;
};
const filter = (value: number) => (value === 9728 ? THREE.NearestFilter : THREE.LinearFilter);
const mipFilters = [THREE.NearestMipmapNearestFilter, THREE.LinearMipmapNearestFilter, THREE.NearestMipmapLinearFilter, THREE.LinearMipmapLinearFilter] as const;
const compressedFormats: Record<string, THREE.CompressedPixelFormat> = {
  bc7: THREE.RGBA_BPTC_Format,
  astc: THREE.RGBA_ASTC_4x4_Format,
  etc2: THREE.RGBA_ETC2_EAC_Format,
};

function workerTexture(result: NonNullable<PbrTexture['transcoded']>): THREE.Texture {
  const { levels, target } = result;
  const { width, height, data } = levels[0];
  if (result.compressed) {
    const format = compressedFormats[target];
    if (!format) {
      throw new Error('Unsupported compressed GLB texture');
    }
    return new THREE.CompressedTexture(levels, width, height, format);
  }
  const texture = new THREE.DataTexture(data, width, height);
  texture.mipmaps = levels;
  return texture;
}

/** Upload one decoded picture at a time so the bitmap can be released before the next decode. */
export async function uploadPbrTextures(gl: WebGLRenderingContext, source: PbrSource): Promise<PbrGpu> {
  const textures: THREE.Texture[] = [];
  let pixels = 0;
  let textureBytes = 0;
  const textureFormats: string[] = [];
  const widths: number[] = [];
  const anisotropy = Math.min(8, StaticImages.anisotropy(gl));
  try {
    for (const image of source.textures) {
      const result = image.mimeType === 'image/ktx2' ? image.transcoded : undefined;
      if (image.mimeType === 'image/ktx2' && !result?.levels.length) {
        throw new Error('KTX2 texture was not transcoded by worker');
      }
      const bitmap = result
        ? null
        : // biome-ignore lint/performance/noAwaitInLoops: bound decoded image memory to one image at a time
          await createImageBitmap(new Blob([image.bytes as Uint8Array<ArrayBuffer>], { type: image.mimeType }), {
            colorSpaceConversion: 'none',
            premultiplyAlpha: 'none',
            imageOrientation: 'none',
          });
      try {
        const { width, height } = result ? result.levels[0] : bitmap!;
        pixels += width * height;
        if (width > 4096 || height > 4096 || pixels > 16 * 1024 * 1024) {
          throw new Error('GLB texture resolution budget exceeded');
        }
        widths.push(width);
        const texture = result ? workerTexture(result) : new THREE.Texture(bitmap!);
        textures.push(texture);
        texture.colorSpace = image.srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
        texture.flipY = false;
        texture.wrapS = wrap(image.wrapS);
        texture.wrapT = wrap(image.wrapT);
        texture.minFilter = mipFilters[image.minFilter - 9984] ?? filter(image.minFilter);
        texture.magFilter = filter(image.magFilter);
        texture.anisotropy = anisotropy;
        texture.generateMipmaps = !result && image.minFilter >= 9984;
        texture.needsUpdate = true;
        if (result) {
          texture.onUpdate = releaseMipPixels;
        }
        StaticImages.initialize(gl, texture);
        textureFormats.push(result?.target ?? (image.srgb ? 'srgb8-alpha8' : 'rgba8'));
        if (result) {
          for (const level of result.levels) {
            textureBytes += level.data.byteLength;
          }
        } else {
          for (let w = width, h = height; ; w = Math.max(1, w >> 1), h = Math.max(1, h >> 1)) {
            textureBytes += w * h * 4;
            if (!texture.generateMipmaps || (w === 1 && h === 1)) {
              break;
            }
          }
        }
      } finally {
        bitmap?.close();
      }
    }
    for (const { material } of source.groups) {
      if (material && material.maps[0] >= 0) {
        material.isPatternBase = widths[material.maps[0]] <= 128;
      }
    }
    return { groups: source.groups, textures, textureBytes, textureFormats, referenceTextures: () => textures.map((texture) => StaticImages.reference(gl, texture)) };
  } catch (error) {
    for (const texture of textures) {
      texture.dispose();
    }
    throw error;
  }
}
