import { mat3, type mat4 } from 'gl-matrix';
import type { PbrGpu, PbrMaterial } from './pbr-material';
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

/** Locations and scratch storage are cached; no WebGL queries or allocations per draw. */
export class PbrBindings {
  private readonly enabled_: WebGLUniformLocation | null;
  private readonly rotation_: WebGLUniformLocation | null;
  private readonly factors_: WebGLUniformLocation | null;
  private readonly maps_: WebGLUniformLocation | null;
  private readonly doubleSided_: WebGLUniformLocation | null;
  private readonly surface_: WebGLUniformLocation | null;
  private readonly scratch_ = mat3.create();
  private detail_: WebGLTexture | null = null;
  private hasDetail_ = false;
  private featureSize_ = 0.3;

  constructor(
    private readonly gl_: WebGL2RenderingContext,
    program: WebGLProgram,
    private readonly placeholder_: WebGLTexture
  ) {
    this.enabled_ = gl_.getUniformLocation(program, 'uPbrEnabled');
    this.rotation_ = gl_.getUniformLocation(program, 'uPbrViewRotation');
    this.factors_ = gl_.getUniformLocation(program, 'uPbrFactors');
    this.maps_ = gl_.getUniformLocation(program, 'uPbrMaps');
    this.doubleSided_ = gl_.getUniformLocation(program, 'uPbrDoubleSided');
    this.surface_ = gl_.getUniformLocation(program, 'uSurface');
    gl_.uniform1i(gl_.getUniformLocation(program, 'uSurfaceDetail'), SURFACE_DETAIL_UNIT);
    // A neutral stand-in until the real layers arrive.
    this.uploadDetail_(Array.from({ length: SURFACE_LAYER_COUNT }, () => [new Uint8Array([128, 128, 0, 128])]));
    ['uPbrBase', 'uPbrMR', 'uPbrNormal', 'uPbrAO'].forEach((name, i) => {
      gl_.uniform1i(gl_.getUniformLocation(program, name), i + 2);
    });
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

  model(radiusKm: number): void {
    const gl = this.gl_;

    this.featureSize_ = featureSize(radiusKm);
    gl.activeTexture(gl.TEXTURE0 + SURFACE_DETAIL_UNIT);
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.detail_);
    gl.activeTexture(gl.TEXTURE0);
  }

  view(camera: mat4): void {
    mat3.fromMat4(this.scratch_, camera);
    this.gl_.uniformMatrix3fv(this.rotation_, false, this.scratch_);
  }

  bind(material: PbrMaterial | null, gpu?: PbrGpu): void {
    const gl = this.gl_;
    gl.uniform1i(this.enabled_, material ? 1 : 0);
    for (let i = 0; i < 4; i++) {
      gl.activeTexture(gl.TEXTURE0 + i + 2);
      gl.bindTexture(gl.TEXTURE_2D, material && material.maps[i] >= 0 ? gpu!.textures[material.maps[i]] : this.placeholder_);
    }
    gl.activeTexture(gl.TEXTURE0);
    if (material) {
      gl.uniform4f(this.factors_, material.metallic, material.roughness, material.normalScale, material.occlusionStrength);
      gl.uniform4f(this.surface_, material.surface ?? SurfaceClass.PLAIN, this.featureSize_, cellsPerUv(material, this.featureSize_), this.hasDetail_ ? 1 : 0);
      gl.uniform4f(this.maps_, ...mapFlags(material));
      gl.uniform1i(this.doubleSided_, material.doubleSided ? 1 : 0);
      if (material.doubleSided) {
        gl.disable(gl.CULL_FACE);
      } else {
        gl.enable(gl.CULL_FACE);
        gl.cullFace(gl.BACK);
      }
    } else {
      gl.disable(gl.CULL_FACE);
    }
  }
}
