import { settingsManager } from '@app/engine/core/engine-settings';
import { t7e } from '@app/engine/locales/keys';
import { errorManagerInstance } from '@app/engine/utils/errorManager';
import { type ReadonlyVec3, vec3 } from 'gl-matrix';
import type { MeshModel } from '../mesh-manager';
import { AMBIENT_DIRECTIONS, AMBIENT_GRID, type Axes, ambientDirection, axesAround, MESH_DEPTH_FRAG, MESH_DEPTH_VERT } from './mesh-shadow-shader';

export type SatelliteShadowQuality = 'off' | 'low' | 'high';

/** Texels across the Sun picture, and across one tile of the ambient atlas. */
export const SHADOW_SIZES: Record<Exclude<SatelliteShadowQuality, 'off'>, { sun: number; tile: number }> = {
  low: { sun: 1024, tile: 128 },
  high: { sun: 2048, tile: 256 },
};
/** Redraw the Sun picture when the Sun has moved this far in the model's frame (cosine of 0.02 degrees). */
export const SUN_MOVED_COS = Math.cos((0.02 * Math.PI) / 180);
/** Atlas directions drawn per frame while a new model is being prepared. */
export const DIRECTIONS_PER_FRAME = 8;

/** The setting, lowered on phones. */
export const shadowQuality = (): SatelliteShadowQuality => {
  const setting = settingsManager.satelliteShadowQuality;

  return settingsManager.isMobileModeEnabled && setting === 'high' ? 'low' : setting;
};

const UNIFORMS = [
  'uShadowOn',
  'uAmbientOn',
  'uShadowMap',
  'uAmbientMap',
  'uShadowCenter',
  'uShadowScale',
  'uShadowX',
  'uShadowY',
  'uShadowZ',
  'uShadowEarth',
  'uShadowSize',
] as const;

interface DepthTarget {
  framebuffer: WebGLFramebuffer;
  texture: WebGLTexture;
  width: number;
  height: number;
}

/** What another renderer needs to use the shadow pictures. The same values as the uniforms in `bind`. */
export interface ShadowPictures {
  /** A picture without shadows while there is none */
  sun: WebGLTexture;
  ambient: WebGLTexture;
  hasSun: boolean;
  hasAmbient: boolean;
  center: ReadonlyVec3;
  /** 1 / radius of the model */
  scale: number;
  axes: Axes;
  /** Texels across the Sun picture, and across one tile of the ambient atlas */
  sunSize: number;
  tileSize: number;
}

const NO_CENTER: ReadonlyVec3 = [0, 0, 0];

/**
 * Lets a satellite model cast shadows on itself: sharp shadows from the Sun, and soft darkening where parts block the
 * light that comes from all around. The Sun picture is redrawn when the model turns in the sunlight. The ambient atlas
 * depends only on the model, so it is drawn once, a few directions per frame, and used when it is complete.
 */
export class MeshShadow {
  private readonly program_: WebGLProgram | null;
  private readonly depthUniforms_: Record<'uCenter' | 'uAxisX' | 'uAxisY' | 'uAxisZ', WebGLUniformLocation | null>;
  private readonly uniforms_: Record<(typeof UNIFORMS)[number], WebGLUniformLocation | null>;
  private quality_: SatelliteShadowQuality = 'off';
  private sun_: DepthTarget | null = null;
  private ambient_: DepthTarget | null = null;
  private model_: MeshModel | null = null;
  private vertexBuffer_: WebGLBuffer | null = null;
  private empty_: DepthTarget | null = null;
  private ambientDrawn_ = 0;
  private isSunDrawn_ = false;
  private isFailed_ = false;
  private readonly sunAxis_ = vec3.create();
  private axes_: Axes = axesAround([0, 0, 1]);

  /** @param placeholder_ bound while there is no picture, so the samplers always have a texture. */
  constructor(
    private readonly gl_: WebGL2RenderingContext,
    meshProgram: WebGLProgram,
    private readonly placeholder_: WebGLTexture | null,
    private readonly units_: { sun: number; ambient: number }
  ) {
    this.uniforms_ = Object.fromEntries(UNIFORMS.map((name) => [name, gl_.getUniformLocation(meshProgram, name)])) as typeof this.uniforms_;
    gl_.uniform1i(this.uniforms_.uShadowMap, units_.sun);
    gl_.uniform1i(this.uniforms_.uAmbientMap, units_.ambient);
    this.program_ = this.link_();
    const location = (name: string) => (this.program_ ? gl_.getUniformLocation(this.program_, name) : null);

    this.depthUniforms_ = { uCenter: location('uCenter'), uAxisX: location('uAxisX'), uAxisY: location('uAxisY'), uAxisZ: location('uAxisZ') };
  }

  /**
   * Bring the pictures up to date. Changes the program, framebuffer and buffer bindings, so call it before the model's own
   * draw state is set. The viewport, blending and scissor state are put back.
   *
   * @param sunModel unit vector toward the Sun in model space, or null when the model is not in sunlight.
   */
  update(model: MeshModel, sunModel: ReadonlyVec3 | null): void {
    this.setQuality_(shadowQuality());
    const radius = model.bounds?.radius ?? 0;

    if (this.quality_ === 'off' || radius <= 0 || !model.layout) {
      this.model_ = null;

      return;
    }
    if (model !== this.model_ || model.buffers.vertexBuffer !== this.vertexBuffer_) {
      this.model_ = model;
      this.vertexBuffer_ = model.buffers.vertexBuffer;
      this.ambientDrawn_ = 0;
      this.isSunDrawn_ = false;
    }
    if (!sunModel) {
      this.isSunDrawn_ = false;
    }
    const isSunDue = sunModel !== null && !(this.isSunDrawn_ && vec3.dot(sunModel, this.sunAxis_) > SUN_MOVED_COS);

    if (!isSunDue && this.ambientDrawn_ >= AMBIENT_DIRECTIONS) {
      return;
    }
    this.withDepthState_(model, () => {
      if (isSunDue && this.sun_) {
        vec3.copy(this.sunAxis_, sunModel);
        this.axes_ = axesAround(sunModel);
        this.begin_(this.sun_, true);
        this.gl_.viewport(0, 0, this.sun_.width, this.sun_.height);
        this.drawFrom_(model, this.axes_, radius);
        this.isSunDrawn_ = true;
      }
      if (this.ambient_ && this.ambientDrawn_ < AMBIENT_DIRECTIONS) {
        this.drawAmbient_(model, this.ambient_, radius);
      }
    });
  }

  /** Frees the pictures while another renderer draws its own. `update` makes them again. */
  release(): void {
    this.setQuality_('off');
  }

  /** The state after `update`. Null when the GPU cannot make depth pictures. */
  get pictures(): ShadowPictures | null {
    this.empty_ ??= this.createTarget_(1, 1);
    if (!this.empty_) {
      return null;
    }
    const { hasSun, hasAmbient } = this.ready_();
    const bounds = this.model_?.bounds;

    return {
      sun: hasSun ? this.sun_!.texture : this.empty_.texture,
      ambient: hasAmbient ? this.ambient_!.texture : this.empty_.texture,
      hasSun,
      hasAmbient,
      center: bounds?.center ?? NO_CENTER,
      scale: bounds ? 1 / bounds.radius : 1,
      axes: this.axes_,
      ...this.sizes_(),
    };
  }

  /** Set the uniforms and textures of the model's program, which must be in use. `earthModel`: toward the Earth, in model space. */
  bind(earthModel: ReadonlyVec3): void {
    const gl = this.gl_;
    const bounds = this.model_?.bounds;
    const { hasSun, hasAmbient } = this.ready_();

    gl.activeTexture(gl.TEXTURE0 + this.units_.sun);
    gl.bindTexture(gl.TEXTURE_2D, hasSun ? this.sun_!.texture : this.placeholder_);
    gl.activeTexture(gl.TEXTURE0 + this.units_.ambient);
    gl.bindTexture(gl.TEXTURE_2D, hasAmbient ? this.ambient_!.texture : this.placeholder_);
    gl.activeTexture(gl.TEXTURE0);
    gl.uniform1f(this.uniforms_.uShadowOn, hasSun ? 1 : 0);
    gl.uniform1f(this.uniforms_.uAmbientOn, hasAmbient ? 1 : 0);
    if (!bounds || (!hasSun && !hasAmbient)) {
      return;
    }
    const { sunSize, tileSize } = this.sizes_();

    gl.uniform3fv(this.uniforms_.uShadowCenter, bounds.center);
    gl.uniform1f(this.uniforms_.uShadowScale, 1 / bounds.radius);
    gl.uniform3fv(this.uniforms_.uShadowX, this.axes_.x);
    gl.uniform3fv(this.uniforms_.uShadowY, this.axes_.y);
    gl.uniform3fv(this.uniforms_.uShadowZ, this.axes_.z);
    gl.uniform3fv(this.uniforms_.uShadowEarth, earthModel);
    gl.uniform2f(this.uniforms_.uShadowSize, sunSize, tileSize);
  }

  private ready_(): { hasSun: boolean; hasAmbient: boolean } {
    const hasBounds = Boolean(this.model_?.bounds);

    return {
      hasSun: hasBounds && this.isSunDrawn_ && this.sun_ !== null,
      hasAmbient: hasBounds && this.ambient_ !== null && this.ambientDrawn_ >= AMBIENT_DIRECTIONS,
    };
  }

  private sizes_(): { sunSize: number; tileSize: number } {
    return { sunSize: this.sun_?.width ?? 1, tileSize: (this.ambient_?.width ?? 1) / AMBIENT_GRID[0] };
  }

  private drawAmbient_(model: MeshModel, target: DepthTarget, radius: number): void {
    const tile = target.width / AMBIENT_GRID[0];

    this.begin_(target, this.ambientDrawn_ === 0);
    const end = Math.min(AMBIENT_DIRECTIONS, this.ambientDrawn_ + DIRECTIONS_PER_FRAME);

    for (let i = this.ambientDrawn_; i < end; i++) {
      this.gl_.viewport((i % AMBIENT_GRID[0]) * tile, Math.floor(i / AMBIENT_GRID[0]) * tile, tile, tile);
      this.drawFrom_(model, axesAround(ambientDirection(i)), radius);
    }
    this.ambientDrawn_ = end;
  }

  private begin_(target: DepthTarget, isClear: boolean): void {
    this.gl_.bindFramebuffer(this.gl_.FRAMEBUFFER, target.framebuffer);
    if (isClear) {
      this.gl_.clear(this.gl_.DEPTH_BUFFER_BIT);
    }
  }

  private drawFrom_(model: MeshModel, axes: Axes, radius: number): void {
    const gl = this.gl_;
    const scaled = (v: readonly number[]) => [v[0] / radius, v[1] / radius, v[2] / radius];

    gl.uniform3fv(this.depthUniforms_.uAxisX, scaled(axes.x));
    gl.uniform3fv(this.depthUniforms_.uAxisY, scaled(axes.y));
    gl.uniform3fv(this.depthUniforms_.uAxisZ, scaled(axes.z));
    gl.drawElements(gl.TRIANGLES, model.buffers.indexCount, model.buffers.useUint32Indices ? gl.UNSIGNED_INT : gl.UNSIGNED_SHORT, 0);
  }

  private withDepthState_(model: MeshModel, draw: () => void): void {
    const gl = this.gl_;
    const viewport = gl.getParameter(gl.VIEWPORT) as Int32Array;
    const wasBlend = gl.isEnabled(gl.BLEND);
    const wasScissor = gl.isEnabled(gl.SCISSOR_TEST);
    const wasCull = gl.isEnabled(gl.CULL_FACE);
    const position = model.layout!.attributeMap.position;

    gl.useProgram(this.program_);
    gl.uniform3fv(this.depthUniforms_.uCenter, model.bounds!.center);
    gl.bindBuffer(gl.ARRAY_BUFFER, model.buffers.vertexBuffer);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, position.size, gl[position.type as 'FLOAT'], position.normalized, position.stride, position.offset);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, model.buffers.indexBuffer);
    gl.disable(gl.BLEND);
    gl.disable(gl.SCISSOR_TEST);
    // Panels are often a single sheet, so both sides must block the light.
    gl.disable(gl.CULL_FACE);
    gl.enable(gl.DEPTH_TEST);
    gl.depthMask(true);
    draw();
    gl.disableVertexAttribArray(0);
    gl.viewport(viewport[0], viewport[1], viewport[2], viewport[3]);
    if (wasBlend) {
      gl.enable(gl.BLEND);
    }
    if (wasScissor) {
      gl.enable(gl.SCISSOR_TEST);
    }
    if (wasCull) {
      gl.enable(gl.CULL_FACE);
    }
  }

  private setQuality_(quality: SatelliteShadowQuality): void {
    const wanted = this.isFailed_ || !this.program_ || !(quality in SHADOW_SIZES) ? 'off' : quality;

    if (wanted === this.quality_) {
      return;
    }
    for (const target of [this.sun_, this.ambient_]) {
      if (target) {
        this.gl_.deleteFramebuffer(target.framebuffer);
        this.gl_.deleteTexture(target.texture);
      }
    }
    this.sun_ = null;
    this.ambient_ = null;
    this.model_ = null;
    this.quality_ = wanted;
    if (wanted === 'off') {
      return;
    }
    const { sun, tile } = SHADOW_SIZES[wanted];

    this.sun_ = this.createTarget_(sun, sun);
    this.ambient_ = this.createTarget_(tile * AMBIENT_GRID[0], tile * AMBIENT_GRID[1]);
    if (!this.sun_ || !this.ambient_) {
      this.isFailed_ = true;
      this.setQuality_('off');
    }
  }

  private createTarget_(width: number, height: number): DepthTarget | null {
    const gl = this.gl_;
    const texture = gl.createTexture();
    const framebuffer = gl.createFramebuffer();

    if (!texture || !framebuffer) {
      return null;
    }
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.DEPTH_COMPONENT24, width, height, 0, gl.DEPTH_COMPONENT, gl.UNSIGNED_INT, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.bindTexture(gl.TEXTURE_2D, null);
    gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, texture, 0);
    gl.drawBuffers([gl.NONE]);
    gl.readBuffer(gl.NONE);
    const isComplete = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;

    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    if (!isComplete) {
      gl.deleteFramebuffer(framebuffer);
      gl.deleteTexture(texture);

      return null;
    }

    return { framebuffer, texture, width, height };
  }

  private link_(): WebGLProgram | null {
    const gl = this.gl_;
    const program = gl.createProgram();

    for (const [type, source] of [
      [gl.VERTEX_SHADER, MESH_DEPTH_VERT],
      [gl.FRAGMENT_SHADER, MESH_DEPTH_FRAG],
    ] as const) {
      const shader = gl.createShader(type);

      if (!program || !shader) {
        return null;
      }
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      gl.attachShader(program, shader);
    }
    gl.bindAttribLocation(program, 0, 'aVertexPosition');
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      errorManagerInstance.warn(t7e('errorMsgs.Rendering.shaderInitFailed'));

      return null;
    }

    return program;
  }
}
