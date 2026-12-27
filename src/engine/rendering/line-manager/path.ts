/* eslint-disable camelcase */

import { CameraType } from '@app/engine/camera/camera-type';
import { settingsManager } from '@app/engine/core/engine-settings';
import { SolarBody } from '@app/engine/core/interfaces';
import { Scene } from '@app/engine/core/scene';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { vec3, vec4 } from 'gl-matrix';
import { Line, type LineDrawContext, type LinePath, type LineRequests } from './line';

/**
 * A line with a start and end point.
 *
 * It requires a precompiled shader program and its attributes to work.
 */
export abstract class Path extends Line {
  private pathLength_: number;
  private readonly path3d_: LinePath = { points: new Float32Array(0), version: 0 };
  isFollowCenterBody = true;
  centerBody = SolarBody.Earth;
  referenceFrame: 'J2000' | 'TEME' = 'TEME';
  /** This flag is set to true when the line is no longer needed. The garbage collector will handle removing it */
  isGarbage = false;
  /** Vertices are Earth-fixed (ECEF) instead of inertial: drawn with the ECF shader branch so they follow the rotating Earth. */
  isEcefData = false;
  /** Restrict drawing to the flat map ('flat') or to every other view ('other'). Undefined draws in all views. */
  viewFilter?: 'flat' | 'other';

  constructor(dataPoints = 2, centerBody = SolarBody.Earth) {
    super(dataPoints);
    this.centerBody = centerBody;

    if (this.centerBody === SolarBody.Earth) {
      this.referenceFrame = 'TEME';
      this.isFollowCenterBody = true;
    }
  }

  /**
   * This assumes that LineManager.drawFirst has already run and LineManager.drawLast will run after all lines are drawn.
   */
  draw(gl: WebGL2RenderingContext, lineManager: LineDrawContext): void {
    if (!this.isDraw_ || this.isFilteredOut_()) {
      return;
    }

    gl.uniform4fv(lineManager.uniforms_.u_color, this.getDrawColor_());

    // Celestial/orbit paths are stored as absolute inertial positions
    // (heliocentric or ECI/TEME) and their dots render unrotated, so they must
    // ALWAYS draw in ECI - never the GMST-rotated ECF branch. In ECF mode
    // setWorldUniforms leaves u_ecfMode=1 for the whole line pass, which would
    // spin these paths off their bodies; force it (and the anchor override) off.
    gl.uniform1i(lineManager.uniforms_.u_ecfMode, this.isEcefData ? 1 : 0);
    gl.uniform1i(lineManager.uniforms_.u_anchorMode, 0);

    gl.uniform3fv(lineManager.uniforms_.worldOffset, this.worldOffset_());

    gl.bindBuffer(gl.ARRAY_BUFFER, this.vertBuf_);
    gl.vertexAttribPointer(lineManager.attribs.a_position.location, 4, gl.FLOAT, false, 0, 0);

    gl.drawArrays(gl.LINE_STRIP, 0, this.pathLength_);

    // Restore the pass-level ECF mode so a non-Path line drawn after this one is
    // unaffected (the general line pass sets u_ecfMode from isOrbitCruncherInEcf).
    gl.uniform1i(lineManager.uniforms_.u_ecfMode, settingsManager.isOrbitCruncherInEcf ? 1 : 0);
  }

  /** Same line as {@link draw}, drawn by three.js. */
  request(layer: LineRequests): void {
    if (this.isDraw_ && !this.isFilteredOut_()) {
      this.path3d_.points = this.points_;
      layer.path(this.path3d_, { color: this.getDrawColor_(), offset: this.worldOffset_(), isEarthFixed: this.isEcefData });
    }
  }

  private isFilteredOut_(): boolean {
    if (!this.viewFilter) {
      return false;
    }
    const isFlat = ServiceLocator.getMainCamera().cameraType === CameraType.FLAT_MAP;

    return (this.viewFilter === 'flat') !== isFlat;
  }

  /** Where the center body is drawn */
  private worldOffset_(): [number, number, number] {
    const sceneManager = Scene.getInstance();
    const centerBodyEntity = sceneManager.getBodyById(this.centerBody);

    if (this.isFollowCenterBody === false || !centerBodyEntity) {
      return [0, 0, 0];
    }
    if (this.centerBody === SolarBody.Earth) {
      return sceneManager.worldShift as [number, number, number];
    }
    if (this.centerBody === SolarBody.Sun) {
      // The Sun is the one body whose `position` already carries the world shift.
      return centerBodyEntity.position as [number, number, number];
    }
    /*
     * Every other body stores an unshifted position, so the shift has to be added here.
     * Summing in JS doubles first also keeps the uniform small when the camera is inside
     * that body's system - a planet's absolute position only resolves to ~30 km in the
     * float32 uniform, which is fatal for something like a 9375 km orbit around Mars.
     */
    const shift = sceneManager.worldShift;
    const position = centerBodyEntity.position;

    return [position[0] + shift[0], position[1] + shift[1], position[2] + shift[2]];
  }

  abstract update(): void;

  updateVertBuf(points: vec3[] | vec4[]): void {
    this.pathLength_ = points.length;

    // we need a vec4 for each point
    let newData: Float32Array;

    if (points[0].length === 3) {
      newData = new Float32Array(points.map((p) => [p[0], p[1], p[2], p[3] ?? 1.0]).flat());
    } else {
      newData = new Float32Array(points.flat() as ArrayLike<number>);
    }

    this.setPoints_(newData);
  }

  /** Update the vertex buffer directly from a pre-built vec4 Float32Array, bypassing vec3→vec4 conversion. */
  updateVertBufDirect(data: Float32Array, pointCount: number): void {
    this.pathLength_ = pointCount;
    // A new view of the array each time: callers may fill the same array again.
    this.setPoints_(data.subarray(0, pointCount * 4));
  }

  protected validateColor(color: vec4): void {
    if (color[0] < 0 || color[0] > 1 || color[1] < 0 || color[1] > 1 || color[2] < 0 || color[2] > 1 || color[3] < 0 || color[3] > 1) {
      throw new Error('Invalid color');
    }
  }
}
