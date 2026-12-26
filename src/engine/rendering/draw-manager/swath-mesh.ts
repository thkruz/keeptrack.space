/* eslint-disable camelcase */
import { CameraType } from '@app/engine/camera/camera-type';
import { Scene } from '@app/engine/core/scene';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { glsl } from '@app/engine/utils/development/formatter';
import { liftToEllipsoid } from '@ootk/src/main';
import { mat4 } from 'gl-matrix';
import { DepthManager } from '../depth-manager';
import type { SurfaceShape } from '../three/surface-types';
import { CustomMesh } from './custom-mesh';

/** Which strip a draw range belongs to: the nadir swath or the field of regard. */
export type SwathStripKind = 'nadir' | 'regard';

/** One triangle strip inside a {@link SwathMesh} vertex buffer. */
export interface SwathDrawRange {
  /** First vertex of the strip. */
  first: number;
  /** Vertex count (2 per sample: left, right). */
  count: number;
  kind: SwathStripKind;
  /** False for samples whose sub-point is below the minimum Sun elevation. */
  lit: boolean;
}

/** RGBA colours used by the swath layer. */
export interface SwathColors {
  nadir: [number, number, number, number];
  regard: [number, number, number, number];
  fan: [number, number, number, number];
}

/** Alpha multiplier for strips whose sub-point is in darkness. */
export const SWATH_UNLIT_ALPHA_SCALE = 0.4;

const WHITE = [1, 1, 1, 1];
const liftIn_ = { x: 0, y: 0, z: 0 };
const liftOut_ = { x: 0, y: 0, z: 0 };

/**
 * Raises a WGS84 surface point `liftKm` above the ellipsoid along its geodetic normal, writing into
 * `out` at `o`. The geometry is computed on the ellipsoid (true widths) and the globe is drawn on
 * the same ellipsoid, so the point keeps its geodetic latitude/longitude and sits on the right
 * texture pixel. (The old version kept the geocentric direction and rescaled to the 6371 km
 * sphere, which moved points up to 0.19 deg equatorward against the texture.)
 */
export const liftSurfacePoint = (x: number, y: number, z: number, liftKm: number, out: Float32Array | Float64Array, o: number): void => {
  liftIn_.x = x;
  liftIn_.y = y;
  liftIn_.z = z;
  liftToEllipsoid(liftIn_, liftKm, liftOut_);

  out[o] = liftOut_.x;
  out[o + 1] = liftOut_.y;
  out[o + 2] = liftOut_.z;
};

/**
 * Static ground-swath ribbon: Earth-fixed (ECEF) triangle strips, built on demand by
 * {@link SwathMeshFactory} and rotated to the inertial render frame by the current GMST in
 * the vertex shader, so the per-frame cost is one uniform upload and the draw calls.
 * Hidden in flat-map mode.
 */
export class SwathMesh extends CustomMesh {
  /** Uint16 index space caps a mesh at 65k vertices; the plan keeps each well under it. */
  static readonly MAX_VERTICES = 32000;

  uniforms_ = {
    u_pMatrix: null as unknown as WebGLUniformLocation,
    u_camMatrix: null as unknown as WebGLUniformLocation,
    u_mvMatrix: null as unknown as WebGLUniformLocation,
    u_color: null as unknown as WebGLUniformLocation,
    u_rot: null as unknown as WebGLUniformLocation,
    u_worldShift: null as unknown as WebGLUniformLocation,
    logDepthBufFC: null as unknown as WebGLUniformLocation,
  };

  /** Draw ranges, in draw order (field of regard before nadir so nadir sits on top). */
  ranges: SwathDrawRange[] = [];
  /** Vertices currently held in the GPU buffer. */
  vertexCount = 0;
  colors: SwathColors;

  private capacity_ = 0;
  private shape_: SurfaceShape | null = null;
  /** The two colors that `shape_` was built with */
  private shapeColors_: number[] = [];
  private readonly matrix_ = mat4.create();
  private readonly color_ = new Float32Array(4);
  private static readonly IDENTITY_MATRIX_ = mat4.create();

  constructor(colors: SwathColors) {
    super();
    this.colors = colors;
  }

  initGeometry_(): void {
    this.vertices_ = new Float32Array(0);
    this.indices_ = new Uint16Array(0);
  }

  protected initBuffers_(): void {
    const gl = this.gl_;

    this.buffers_.vertPosBuf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buffers_.vertPosBuf);
    gl.bufferData(gl.ARRAY_BUFFER, this.vertices_, gl.STATIC_DRAW);
  }

  protected initVao_(): void {
    const gl = this.gl_;

    this.vao_ = gl.createVertexArray();
    gl.bindVertexArray(this.vao_);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buffers_.vertPosBuf);
    gl.enableVertexAttribArray(this.attribs_.a_position.location);
    gl.vertexAttribPointer(this.attribs_.a_position.location, 3, gl.FLOAT, false, 0, 0);
    gl.bindVertexArray(null);
  }

  /** CPU copy of the uploaded vertices (ECEF km, 3 per vertex). */
  get vertices(): Float32Array {
    return this.vertices_;
  }

  /**
   * Replace the ribbon. `vertices` holds `vertexCount` ECEF positions; the mesh keeps its own
   * copy and only reallocates the GPU buffer when the new geometry outgrows it.
   */
  setGeometry(vertices: Float32Array, vertexCount: number, ranges: SwathDrawRange[]): void {
    if (vertexCount > SwathMesh.MAX_VERTICES) {
      throw new Error(`SwathMesh holds at most ${SwathMesh.MAX_VERTICES} vertices`);
    }
    const floats = vertexCount * 3;
    const isGrown = floats > this.capacity_;

    if (isGrown) {
      this.vertices_ = new Float32Array(floats);
      this.capacity_ = floats;
    }
    this.vertices_.set(vertices.subarray(0, floats));
    this.vertexCount = vertexCount;
    this.ranges = ranges;

    if (this.surfaces_) {
      this.releaseShape_();

      return;
    }
    const gl = this.gl_;

    gl.bindBuffer(gl.ARRAY_BUFFER, this.buffers_.vertPosBuf);
    if (isGrown) {
      gl.bufferData(gl.ARRAY_BUFFER, this.vertices_, gl.STATIC_DRAW);
    } else {
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, this.vertices_, 0, floats);
    }
  }

  private releaseShape_(): void {
    if (this.shape_) {
      this.surfaces_?.release(this.shape_);
      this.shape_ = null;
    }
  }

  /** The strips as triangles, with the color of each strip on its vertices. Strips share no vertices. */
  private toShape_(): SurfaceShape {
    const wanted = [...this.colors.nadir, ...this.colors.regard];

    if (this.shape_ && wanted.every((value, i) => value === this.shapeColors_[i])) {
      return this.shape_;
    }
    this.releaseShape_();

    const colors = new Float32Array(this.vertexCount * 4);
    const indices: number[] = [];

    for (const { first, count, kind, lit } of this.ranges) {
      const [r, g, b, a] = this.colors[kind];

      for (let i = first; i < first + count; i++) {
        colors.set([r, g, b, lit ? a : a * SWATH_UNLIT_ALPHA_SCALE], i * 4);
      }
      for (let i = first; i < first + count - 2; i++) {
        indices.push(i, i + 1, i + 2);
      }
    }
    this.shapeColors_ = wanted;
    this.shape_ = { vertices: this.vertices_.slice(0, this.vertexCount * 3), indices: new Uint16Array(indices), colors, version: 0 };

    return this.shape_;
  }

  draw(pMatrix: mat4, camMatrix: mat4, tgtBuffer?: WebGLFramebuffer): void {
    if (!this.isLoaded_ || this.vertexCount === 0 || ServiceLocator.getMainCamera().cameraType === CameraType.FLAT_MAP) {
      return;
    }
    const gmst = ServiceLocator.getTimeManager().gmst;
    const worldShift = Scene.getInstance().worldShift;

    if (this.surfaces_) {
      this.surfaces_.surface(this.toShape_(), { color: WHITE, matrix: mat4.fromZRotation(this.matrix_, gmst), shift: worldShift, isPulled: true });

      return;
    }
    const gl = this.gl_;

    gl.useProgram(this.program_);
    if (tgtBuffer) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, tgtBuffer);
    }
    gl.uniformMatrix4fv(this.uniforms_.u_mvMatrix, false, SwathMesh.IDENTITY_MATRIX_);
    gl.uniformMatrix4fv(this.uniforms_.u_pMatrix, false, pMatrix);
    gl.uniformMatrix4fv(this.uniforms_.u_camMatrix, false, camMatrix);
    gl.uniform2f(this.uniforms_.u_rot, Math.cos(gmst), Math.sin(gmst));
    gl.uniform3f(this.uniforms_.u_worldShift, worldShift[0], worldShift[1], worldShift[2]);
    gl.uniform1f(this.uniforms_.logDepthBufFC, DepthManager.getConfig().logDepthBufFC);

    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.enable(gl.DEPTH_TEST);
    gl.depthMask(false);
    gl.enable(gl.POLYGON_OFFSET_FILL);
    gl.polygonOffset(-1.0, -1.0);

    gl.bindVertexArray(this.vao_);
    for (const range of this.ranges) {
      const base = range.kind === 'nadir' ? this.colors.nadir : this.colors.regard;
      const color = this.color_;

      color[0] = base[0];
      color[1] = base[1];
      color[2] = base[2];
      color[3] = range.lit ? base[3] : base[3] * SWATH_UNLIT_ALPHA_SCALE;
      gl.uniform4fv(this.uniforms_.u_color, color);
      gl.drawArrays(gl.TRIANGLE_STRIP, range.first, range.count);
    }
    gl.bindVertexArray(null);

    gl.depthMask(true);
    gl.disable(gl.BLEND);
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.POLYGON_OFFSET_FILL);
  }

  shaders_ = {
    frag: glsl`#version 300 es
      precision highp float;

      uniform vec4 u_color;

      out vec4 fragColor;

      void main(void) {
        fragColor = u_color;
      }
    `,
    vert: glsl`#version 300 es
      uniform mat4 u_pMatrix;
      uniform mat4 u_camMatrix;
      uniform mat4 u_mvMatrix;
      uniform float logDepthBufFC;
      // (cos gmst, sin gmst): rotates the Earth-fixed ribbon into the inertial render frame.
      uniform vec2 u_rot;
      uniform vec3 u_worldShift;

      in vec3 a_position;

      void main(void) {
        vec3 eci = vec3(
          a_position.x * u_rot.x - a_position.y * u_rot.y,
          a_position.x * u_rot.y + a_position.y * u_rot.x,
          a_position.z
        );
        vec4 worldPosition = u_mvMatrix * vec4(eci + u_worldShift, 1.0);

        gl_Position = u_pMatrix * u_camMatrix * worldPosition;

        ${DepthManager.getLogDepthVertCode()}
      }
    `,
  };
}
