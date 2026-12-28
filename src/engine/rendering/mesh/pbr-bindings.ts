import type { PbrMaterial } from './pbr-material';
import { SurfaceClass } from './surface-class';
import { SURFACE_LAYER_COUNT, SURFACE_TEXTURE_SIZE } from './surface-textures';

/** Texture unit of the procedural detail layers. */
export const SURFACE_DETAIL_UNIT = 6;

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

/** Uploads mip chains for the shared Three.js texture bridge. */
export class SurfaceDetail {
  private detail_: WebGLTexture | null = null;
  private hasDetail_ = false;
  constructor(private readonly gl_: WebGL2RenderingContext) {
    this.uploadDetail_(Array.from({ length: SURFACE_LAYER_COUNT }, () => [new Uint8Array([128, 128, 0, 128])]));
  }

  get detail(): WebGLTexture | null {
    return this.detail_;
  }

  get hasDetail(): boolean {
    return this.hasDetail_;
  }

  /** Mip chains from `buildSurfaceLayer`, one per layer. */
  setSurfaceDetail(layers: Uint8Array[][]): void {
    this.gl_.deleteTexture(this.detail_);
    this.uploadDetail_(layers);
    this.hasDetail_ = true;
  }

  private uploadDetail_(layers: Uint8Array[][]): void {
    const gl = this.gl_;
    const levels = layers[0].length;
    const size = levels > 1 ? SURFACE_TEXTURE_SIZE : 1;

    this.detail_ = gl.createTexture();
    gl.activeTexture(gl.TEXTURE0 + SURFACE_DETAIL_UNIT);
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.detail_);
    gl.texStorage3D(gl.TEXTURE_2D_ARRAY, levels, gl.RGBA8, size, size, layers.length);
    layers.forEach((mips, layer) => {
      mips.forEach((data, level) => {
        gl.texSubImage3D(gl.TEXTURE_2D_ARRAY, level, 0, 0, layer, size >> level, size >> level, 1, gl.RGBA, gl.UNSIGNED_BYTE, data);
      });
    });
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_S, gl.REPEAT);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_T, gl.REPEAT);
    const anisotropy = gl.getExtension('EXT_texture_filter_anisotropic');

    if (anisotropy) {
      gl.texParameterf(gl.TEXTURE_2D_ARRAY, anisotropy.TEXTURE_MAX_ANISOTROPY_EXT, 4);
    }
    gl.activeTexture(gl.TEXTURE0);
  }
}
