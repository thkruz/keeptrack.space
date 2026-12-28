import type { GraphicsDevice } from '@app/engine/rendering/graphics-device';
import * as THREE from 'three/webgpu';
import { StaticImages } from '../three/static-images';
import { releaseMipPixels } from './model-mipmaps';
import type { PbrMaterial } from './pbr-material';
import { SurfaceClass } from './surface-class';
import { SURFACE_LAYER_COUNT, SURFACE_TEXTURE_SIZE } from './surface-textures';

/** Panels, blankets and tiles are sized to suit the spacecraft. In meters. */
export const featureSize = (radiusKm: number): number => Math.min(0.7, Math.max(0.05, radiusKm * 1000 * 0.2));

/** Solar cells per texture-coordinate unit, so that each cell comes out at a real size. */
export const cellsPerUv = (material: PbrMaterial, feature: number): number => {
  if (material.surface !== SurfaceClass.CELL || !material.uvMetres) {
    return 0;
  }
  const cell = Math.min(0.08, Math.max(0.03, feature * 0.15));

  return Math.max(1, Math.round(material.uvMetres / cell));
};

/** Which maps a material has: base (2 for a small repeating pattern), metallic/roughness, normal, occlusion. */
export const mapFlags = ({ maps, isPatternBase }: PbrMaterial): [number, number, number, number] => {
  const [base, mr, normal, ao] = maps.map((index) => (index >= 0 ? 1 : 0));

  return [base && isPatternBase ? 2 : base, mr, normal, ao];
};

/** Three's array texture with explicit mipmaps accepts RGBA data on both backends.
 * DataArrayTexture only uploads level zero, which loses the worker's roughness correction.
 */
function detailMap(layers: Uint8Array[][], size: number, anisotropy: number): THREE.CompressedArrayTexture {
  const mips = layers[0].map((_, level) => {
    const width = Math.max(1, size >> level);
    const stride = width * width * 4;
    const data = new Uint8Array(layers.length * stride);
    layers.forEach((layer, i) => {
      if (layer[level]?.length !== stride) {
        throw new Error('Invalid surface detail mip');
      }
      data.set(layer[level], i * stride);
    });
    return { data, width, height: width };
  });
  const texture = new THREE.CompressedArrayTexture(mips, size, size, layers.length);
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.minFilter = mips.length > 1 ? THREE.LinearMipmapLinearFilter : THREE.LinearFilter;
  texture.anisotropy = anisotropy;
  if (size > 1) {
    texture.onUpdate = releaseMipPixels;
  }
  texture.needsUpdate = true;
  return texture;
}

export class SurfaceDetail {
  private detail_ = detailMap(
    Array.from({ length: SURFACE_LAYER_COUNT }, () => [new Uint8Array([128, 128, 0, 128])]),
    1,
    1
  );
  constructor(private readonly graphics_: GraphicsDevice) {}

  get detail(): THREE.CompressedArrayTexture {
    return this.detail_;
  }
  get hasDetail(): boolean {
    return this.detail_.image.width > 1;
  }

  setSurfaceDetail(layers: Uint8Array[][]): void {
    if (layers.length !== SURFACE_LAYER_COUNT || layers.some((layer) => layer.length !== 1 + Math.log2(SURFACE_TEXTURE_SIZE))) {
      throw new Error('Incomplete surface detail layers');
    }
    const texture = detailMap(layers, SURFACE_TEXTURE_SIZE, Math.min(4, StaticImages.anisotropy(this.graphics_)));
    this.detail_.dispose();
    this.detail_ = texture;
  }
}
