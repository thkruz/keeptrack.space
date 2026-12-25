import { glsl } from '@app/engine/utils/development/formatter';
import { type mat3, mat4, vec3 } from 'gl-matrix';
import type { MeshModel } from '../mesh-manager';

/** Texture unit the Sun depth map is read from. */
export const SUN_DEPTH_UNIT = 7;
const MAP_SIZE = 2048;
/** Redraw when the Sun has moved this far across the model (0.05 degrees, about one texel). */
const REDRAW_COS = Math.cos((0.05 * Math.PI) / 180);

/** Lookup side, included in the mesh fragment shader. */
export const SHADOW_SHADER = `
uniform highp sampler2D uSunDepth;
/** Model space to shadow map: xy texture position, z depth, all 0..1. */
uniform mat4 uSunMatrix;
/** x: 1 when the map is ready, y: size of one texel in model units. */
uniform vec2 uSunShadow;
uniform vec3 uSunModelDir;

float sunDepthAt(vec2 uv) {
  return dot(textureLod(uSunDepth, uv, 0.0), vec4(1.0, 1.0 / 255.0, 1.0 / 65025.0, 1.0 / 16581375.0));
}
/** 1 in sunlight, 0 where another part of the spacecraft is in the way. */
float sunVisibility() {
  if (uSunShadow.x < 0.5) return 1.0;
  vec3 n = normalize(vModelNormal);
  float cosSun = dot(n, uSunModelDir);
  if (cosSun < 0.0) n = -n;
  // Step off the surface, further when the Sun grazes it, so a part does not shadow itself.
  vec3 p = vModelPos + n * uSunShadow.y * (0.8 + 2.0 * sqrt(max(1.0 - cosSun * cosSun, 0.0)));
  vec3 s = (uSunMatrix * vec4(p, 1.0)).xyz;
  float size = ${MAP_SIZE.toFixed(1)};
  vec2 at = s.xy * size - 0.5;
  vec2 cell = floor(at);
  vec2 f = at - cell;
  float lit = 0.0;
  // 4x4 texels weighted as a smooth 3x3 box.
  for (int y = -1; y <= 2; y++) {
    for (int x = -1; x <= 2; x++) {
      float wx = x == -1 ? 1.0 - f.x : (x == 2 ? f.x : 1.0);
      float wy = y == -1 ? 1.0 - f.y : (y == 2 ? f.y : 1.0);
      lit += wx * wy * step(s.z, sunDepthAt((cell + vec2(float(x), float(y)) + 0.5) / size) + 0.00015);
    }
  }
  return lit / 9.0;
}
`;

const VERT = glsl`#version 300 es
  in vec3 aVertexPosition;
  uniform mat4 uSunMatrix;
  out float vDepth;
  void main(void) {
    vec3 s = (uSunMatrix * vec4(aVertexPosition, 1.0)).xyz;
    vDepth = s.z;
    gl_Position = vec4(s * 2.0 - 1.0, 1.0);
  }
`;
// Depth is packed in RGBA8: every WebGL2 and WebGPU device can draw to it and read it with a plain sampler.
const FRAG = glsl`#version 300 es
  precision highp float;
  in float vDepth;
  out vec4 fragColor;
  void main(void) {
    vec4 e = fract(clamp(vDepth, 0.0, 0.999999) * vec4(1.0, 255.0, 65025.0, 16581375.0));
    fragColor = e - e.yzww * vec4(1.0 / 255.0, 1.0 / 255.0, 1.0 / 255.0, 0.0);
  }
`;

/**
 * Shadows a spacecraft casts on itself. One depth map from the Sun, fitted to the model, and redrawn only when the
 * model or the Sun direction across it changes.
 */
export class MeshShadow {
  private program_: WebGLProgram | null = null;
  private position_ = -1;
  private matrixLocation_: WebGLUniformLocation | null = null;
  private framebuffer_: WebGLFramebuffer | null = null;
  private texture_: WebGLTexture | null = null;
  private state_: 'new' | 'ready' | 'failed' = 'new';
  private drawnModel_: MeshModel | null = null;
  private readonly drawnSun_ = vec3.create();
  private readonly sun_ = vec3.create();
  private readonly view_ = mat4.create();
  private readonly eye_ = vec3.create();
  private readonly up_ = vec3.create();
  private readonly center_ = vec3.create();
  /** Model space to 0..1 shadow space for the map as drawn. */
  readonly matrix = mat4.create();
  texelSize = 0;

  constructor(private readonly gl_: WebGL2RenderingContext) {}

  /** The Sun direction the current map was drawn with, in model space. */
  get sunDirection(): vec3 {
    return this.drawnSun_;
  }

  get texture(): WebGLTexture | null {
    return this.texture_;
  }

  /**
   * Leaves its own framebuffer and program bound; the caller binds its own afterwards. Viewport and test flags are put back.
   *
   * @param normalMatrix Rotation from model space to world space.
   * @returns true when the map can be used.
   */
  update(model: MeshModel, normalMatrix: mat3, sunWorld: ArrayLike<number>): boolean {
    if (this.state_ === 'new') {
      this.init_();
    }
    if (this.state_ === 'failed' || !model.bounds || !(model.bounds.radius > 0)) {
      return false;
    }
    // The inverse of a rotation is its transpose.
    const m = normalMatrix;
    const sun = this.sun_;

    vec3.set(
      sun,
      m[0] * sunWorld[0] + m[1] * sunWorld[1] + m[2] * sunWorld[2],
      m[3] * sunWorld[0] + m[4] * sunWorld[1] + m[5] * sunWorld[2],
      m[6] * sunWorld[0] + m[7] * sunWorld[1] + m[8] * sunWorld[2]
    );
    vec3.normalize(sun, sun);
    if (!(vec3.squaredLength(sun) > 0.5)) {
      return false;
    }
    if (this.drawnModel_ !== model || vec3.dot(sun, this.drawnSun_) < REDRAW_COS) {
      vec3.copy(this.drawnSun_, sun);
      this.drawnModel_ = model;
      this.fit_(model.bounds.center, model.bounds.radius * 1.02);
      this.render_(model);
    }

    return true;
  }

  private fit_(center: ArrayLike<number>, radius: number): void {
    vec3.set(this.center_, center[0], center[1], center[2]);
    vec3.scaleAndAdd(this.eye_, this.center_, this.drawnSun_, radius);
    vec3.set(this.up_, 0, 1, 0);
    if (Math.abs(this.drawnSun_[1]) > 0.9) {
      vec3.set(this.up_, 1, 0, 0);
    }
    mat4.lookAt(this.view_, this.eye_, this.center_, this.up_);
    // View space runs from z = 0 at the near side to z = -2 radius at the far side.
    mat4.fromTranslation(this.matrix, [0.5, 0.5, 0]);
    mat4.scale(this.matrix, this.matrix, [0.5 / radius, 0.5 / radius, -0.5 / radius]);
    mat4.multiply(this.matrix, this.matrix, this.view_);
    this.texelSize = (2 * radius) / MAP_SIZE;
  }

  private render_(model: MeshModel): void {
    const gl = this.gl_;
    const { vertexBuffer, indexBuffer, indexCount, useUint32Indices } = model.buffers;
    const position = model.layout!.attributeMap.position;
    // The browser answers these without waiting for the GPU, and this runs only when the map is redrawn.
    const viewport = gl.getParameter(gl.VIEWPORT) as Int32Array;
    const hadScissor = gl.isEnabled(gl.SCISSOR_TEST);
    const hadCull = gl.isEnabled(gl.CULL_FACE);
    const hadBlend = gl.isEnabled(gl.BLEND);

    gl.disable(gl.SCISSOR_TEST);
    gl.disable(gl.CULL_FACE);
    gl.disable(gl.BLEND);
    gl.useProgram(this.program_);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.framebuffer_);
    gl.viewport(0, 0, MAP_SIZE, MAP_SIZE);
    gl.clearBufferfv(gl.COLOR, 0, [1, 1, 1, 1]);
    gl.clearBufferfv(gl.DEPTH, 0, [1]);
    gl.uniformMatrix4fv(this.matrixLocation_, false, this.matrix);
    gl.bindBuffer(gl.ARRAY_BUFFER, vertexBuffer);
    gl.enableVertexAttribArray(this.position_);
    gl.vertexAttribPointer(this.position_, 3, gl.FLOAT, false, position.stride, position.offset);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, indexBuffer);
    gl.drawElements(gl.TRIANGLES, indexCount, useUint32Indices ? gl.UNSIGNED_INT : gl.UNSIGNED_SHORT, 0);
    gl.disableVertexAttribArray(this.position_);

    gl.viewport(viewport[0], viewport[1], viewport[2], viewport[3]);
    if (hadScissor) {
      gl.enable(gl.SCISSOR_TEST);
    }
    if (hadCull) {
      gl.enable(gl.CULL_FACE);
    }
    if (hadBlend) {
      gl.enable(gl.BLEND);
    }
  }

  private init_(): void {
    const gl = this.gl_;

    this.state_ = 'failed';
    const program = gl.createProgram();

    for (const [type, source] of [
      [gl.VERTEX_SHADER, VERT],
      [gl.FRAGMENT_SHADER, FRAG],
    ] as const) {
      const shader = gl.createShader(type);

      if (!shader) {
        return;
      }
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      gl.attachShader(program, shader);
    }
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      return;
    }
    this.position_ = gl.getAttribLocation(program, 'aVertexPosition');
    this.matrixLocation_ = gl.getUniformLocation(program, 'uSunMatrix');

    const texture = gl.createTexture();
    const depth = gl.createRenderbuffer();
    const framebuffer = gl.createFramebuffer();

    gl.activeTexture(gl.TEXTURE0 + SUN_DEPTH_UNIT);
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, MAP_SIZE, MAP_SIZE, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    for (const [name, value] of [
      [gl.TEXTURE_MIN_FILTER, gl.NEAREST],
      [gl.TEXTURE_MAG_FILTER, gl.NEAREST],
      [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE],
      [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE],
    ]) {
      gl.texParameteri(gl.TEXTURE_2D, name, value);
    }
    gl.activeTexture(gl.TEXTURE0);
    gl.bindRenderbuffer(gl.RENDERBUFFER, depth);
    gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT24, MAP_SIZE, MAP_SIZE);
    gl.bindRenderbuffer(gl.RENDERBUFFER, null);
    gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, depth);
    if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) {
      return;
    }
    this.program_ = program;
    this.texture_ = texture;
    this.framebuffer_ = framebuffer;
    this.state_ = 'ready';
  }
}
