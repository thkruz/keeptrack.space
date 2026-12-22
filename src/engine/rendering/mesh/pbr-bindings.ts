import { mat3, type mat4 } from 'gl-matrix';
import type { PbrGpu, PbrMaterial } from './pbr-material';

/** Locations and scratch storage are cached; no WebGL queries or allocations per draw. */
export class PbrBindings {
  private readonly enabled_: WebGLUniformLocation | null;
  private readonly rotation_: WebGLUniformLocation | null;
  private readonly factors_: WebGLUniformLocation | null;
  private readonly maps_: WebGLUniformLocation | null;
  private readonly doubleSided_: WebGLUniformLocation | null;
  private readonly scratch_ = mat3.create();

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
    ['uPbrBase', 'uPbrMR', 'uPbrNormal', 'uPbrAO'].forEach((name, i) => {
      gl_.uniform1i(gl_.getUniformLocation(program, name), i + 2);
    });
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
      gl.uniform4f(this.maps_, material.maps[0] >= 0 ? 1 : 0, material.maps[1] >= 0 ? 1 : 0, material.maps[2] >= 0 ? 1 : 0, material.maps[3] >= 0 ? 1 : 0);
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
