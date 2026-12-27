/* eslint-disable camelcase */

import { settingsManager } from '@app/engine/core/engine-settings';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { getLineLayer } from '@app/engine/rendering/three/lines';
import { vec3, vec4 } from 'gl-matrix';
import { GlUtils } from '../gl-utils';

/**
 * The draw state a line reads from the line pass (the line manager provides it). Lines draw only inside that pass, so
 * a custom line subclass types its `draw` parameter with this instead of the line manager.
 */
export interface LineDrawContext {
  readonly uniforms_: Readonly<Record<'u_color' | 'worldOffset' | 'u_ecfMode' | 'u_anchorMode', WebGLUniformLocation>>;
  readonly attribs: { readonly a_position: { readonly location: number } };
  readonly passWorldOffset: readonly [number, number, number];
  readonly cameraAnchorWorldOffset: readonly [number, number, number];
}

/** A long line that stays on the graphics card. Keep one object per line: the layer recognizes it by identity. */
export interface LinePath {
  /** x, y, z, alpha per point */
  points: Float32Array;
  /** Add 1 after a change to the contents of the array. A new array is noticed without it. */
  version: number;
}

export interface LineOptions {
  color: ArrayLike<number>;
  /** Added to every point. In the globe view with the world shift, so that it is small near the camera. */
  offset: ArrayLike<number>;
  /** Points turn with the Earth */
  isEarthFixed?: boolean;
  /** Drawn through the Earth */
  isOnTop?: boolean;
}

/**
 * Takes the lines of a frame, in place of {@link LineDrawContext} when three.js draws them. The plugin API reaches this
 * file, so the types of the layer itself stay out of it.
 */
export interface LineRequests {
  path(path: LinePath, options: LineOptions): void;
  /** Two points per segment: x, y, z, alpha each */
  segments(points: ArrayLike<number>, options: LineOptions): void;
  /** Three points per triangle */
  triangles(points: ArrayLike<number>, options: LineOptions): void;
}

/** What the line overlay exposes of a line outside the renderer: no drawing code, GL context or buffers. */
export interface LineHandleDescription {
  kind: string;
  detail?: string;
}

/** A line the host draws, as events and the plugin API show it. The renderer's `Line` class implements it. */
export interface LineHandle {
  readonly isCameraAnchored: boolean;
  readonly isGarbage: boolean;
  opacity: number;
  readonly referenceFrame: 'TEME' | 'J2000';
  /** Takes this line off the screen; the host drops it at the next frame. Only the line's own handle does this. */
  remove(): void;
  getDescription(): LineHandleDescription;
  update(): void;
}

export type LineColor = (typeof LineColors)[keyof typeof LineColors] | vec4;

/**
 * A UI-facing summary of a line. The engine stays locale-free: `kind` is a stable
 * key that the UI maps to a localized label, and `detail` is optional human context
 * (a satellite name, an axis, etc.). Lines that share a `kind` + `detail` are grouped
 * together in the line-management UI.
 */
export interface LineDescription {
  kind: string;
  detail?: string;
}

export const LineColors = {
  RED: [1.0, 0.0, 0.0, 1.0] as vec4,
  ORANGE: [1.0, 0.5, 0.0, 1.0] as vec4,
  YELLOW: [1.0, 1.0, 0.0, 1.0] as vec4,
  GREEN: [0.0, 1.0, 0.0, 1.0] as vec4,
  BLUE: [0.0, 0.0, 1.0, 1.0] as vec4,
  CYAN: [0.0, 1.0, 1.0, 1.0] as vec4,
  PURPLE: [1.0, 0.0, 1.0, 1.0] as vec4,
  WHITE: [1.0, 1.0, 1.0, 1.0] as vec4,
  GRAY: [0.5, 0.5, 0.5, 1.0] as vec4,
  BROWN: [0.6, 0.4, 0.2, 1.0] as vec4,
};

/**
 * A line with a start and end point.
 *
 * It requires a precompiled shader program and its attributes to work.
 */
export abstract class Line implements LineHandle {
  /** Null for a line made while three.js draws the lines */
  protected readonly vertBuf_: WebGLBuffer | null = null;
  /** x, y, z, alpha per point */
  protected points_: Float32Array;
  protected color_: vec4;
  protected isDraw_ = true;
  referenceFrame: 'J2000' | 'TEME' = 'TEME';
  /** This flag is set to true when the line is no longer needed. The garbage collector will handle removing it */
  isGarbage = false;
  /**
   * Camera-anchored lines add the camera position instead of the pass world
   * offset, pinning them to the celestial sphere so they never parallax
   * (constellation figures must track the camera-anchored star dots).
   */
  isCameraAnchored = false;
  /**
   * 0-1 multiplier applied to this line's alpha at draw time, for fades that must not
   * disturb the stored color (a proximity fade has to be able to come back exactly).
   */
  opacity = 1;

  /** Takes this line off the screen; the host drops it at the next frame. */
  remove(): void {
    this.isGarbage = true;
  }

  constructor(dataPoints = 2) {
    if (!getLineLayer()) {
      this.vertBuf_ = ServiceLocator.getRenderer().gl.createBuffer();
    }
    this.setPoints_(new Float32Array(dataPoints * 4));
  }

  /** Keeps the points, and uploads them unless three.js draws the lines. */
  protected setPoints_(points: Float32Array): void {
    this.points_ = points;
    if (!getLineLayer()) {
      GlUtils.bindBufferDynamicDraw(ServiceLocator.getRenderer().gl, this.vertBuf_, points);
    }
  }

  /** Asks three.js to draw this line in the current frame. Used in place of {@link draw} when three.js is on. */
  request(layer: LineRequests, lineManager: Pick<LineDrawContext, 'passWorldOffset' | 'cameraAnchorWorldOffset'>): void {
    if (this.isDraw_) {
      layer.segments(this.points_, { color: this.getDrawColor_(), offset: this.isCameraAnchored ? lineManager.cameraAnchorWorldOffset : lineManager.passWorldOffset });
    }
  }

  /**
   * This assumes that LineManager.drawFirst has already run and LineManager.drawLast will run after all lines are drawn.
   */
  draw(gl: WebGL2RenderingContext, lineManager: LineDrawContext): void {
    if (!this.isDraw_) {
      return;
    }

    gl.uniform4fv(lineManager.uniforms_.u_color, this.getDrawColor_());

    if (this.isCameraAnchored) {
      gl.uniform3fv(lineManager.uniforms_.worldOffset, lineManager.cameraAnchorWorldOffset);
    }

    // The two points are inertial. While orbits are drawn in ECF the pass turns its vertices with the Earth, which would
    // fix constellation figures to the ground and pull sensor and satellite lines off their objects.
    gl.uniform1i(lineManager.uniforms_.u_ecfMode, 0);

    gl.bindBuffer(gl.ARRAY_BUFFER, this.vertBuf_);
    gl.vertexAttribPointer(lineManager.attribs.a_position.location, 4, gl.FLOAT, false, 0, 0);

    gl.drawArrays(gl.LINE_STRIP, 0, 2);

    gl.uniform1i(lineManager.uniforms_.u_ecfMode, settingsManager.isOrbitCruncherInEcf ? 1 : 0);

    if (this.isCameraAnchored) {
      gl.uniform3fv(lineManager.uniforms_.worldOffset, lineManager.passWorldOffset);
    }
  }

  abstract update(): void;

  /**
   * Describe this line for the line-management UI. Subclasses override to provide a
   * stable `kind` key (and optional `detail`) so the UI can label and group lines.
   */
  getDescription(): LineDescription {
    return { kind: 'generic' };
  }

  updateVertBuf(points: vec3[]): void {
    this.setPoints_(new Float32Array([points[0][0], points[0][1], points[0][2], 1.0, points[1][0], points[1][1], points[1][2], 1.0]));
  }

  protected validateColor(color: vec4): void {
    if (color[0] < 0 || color[0] > 1 || color[1] < 0 || color[1] > 1 || color[2] < 0 || color[2] > 1 || color[3] < 0 || color[3] > 1) {
      throw new Error('Invalid color');
    }
  }

  /** This line's color with {@link opacity} folded into the alpha. */
  protected getDrawColor_(): vec4 {
    if (this.opacity >= 1) {
      return this.color_;
    }

    return [this.color_[0], this.color_[1], this.color_[2], this.color_[3] * Math.max(this.opacity, 0)];
  }
}
