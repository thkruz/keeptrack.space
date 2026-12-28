import { settingsManager } from '@app/engine/core/engine-settings';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { RADIUS_OF_SUN } from '@app/engine/utils/constants';
import { mat4, vec2, vec4 } from 'gl-matrix';
import { getEffectLayer, registerThreeEffect } from '../three/effects';
import { getSceneryLayer, registerSceneryLook } from '../three/scenery';
import type { ThreeView } from '../three/three-host';
import { Sun, type SunEffectInput, type SunOccluder, type SunSurface, type SunView } from './sun';
import { keepingGlTarget } from './sun-three';

registerThreeEffect('sunRays', async () => (await import('../three/god-rays-look')).sunRaysEffect);
registerSceneryLook('sunRays', async () => (await import('../three/god-rays-look')).sunRaysLook);
/* eslint-disable no-useless-escape */
/* eslint-disable camelcase */

/**
 * /////////////////////////////////////////////////////////////////////////////
 *
 * https://keeptrack.space
 *
 * @Copyright (C) 2025 Kruczek Labs LLC
 *
 * KeepTrack is free software: you can redistribute it and/or modify it under the
 * terms of the GNU Affero General Public License as published by the Free Software
 * Foundation, either version 3 of the License, or (at your option) any later version.
 *
 * KeepTrack is distributed in the hope that it will be useful, but WITHOUT ANY WARRANTY;
 * without even the implied warranty of MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.
 * See the GNU Affero General Public License for more details.
 *
 * You should have received a copy of the GNU Affero General Public License along with
 * KeepTrack. If not, see <http://www.gnu.org/licenses/>.
 *
 * /////////////////////////////////////////////////////////////////////////////
 */

export class Godrays {
  private sun_: Sun;
  private gl_: WebGL2RenderingContext;
  private isLoaded_ = false;
  /** Draw the disc, occluders and radial composite with the Three.js effect layer. */
  drawWithThree(view: SunView, sun: SunSurface, occluders: SunOccluder[]): boolean {
    const effects = getEffectLayer();
    const scenery = getSceneryLayer();

    if (!this.isLoaded_ || settingsManager.isDisableGodrays || !effects || !scenery) {
      return false;
    }
    const sunPosition = this.getScreenCoords_(view.projection as mat4, view.view as mat4);

    if (!Number.isFinite(sunPosition[0]) || !Number.isFinite(sunPosition[1])) {
      return true; // No finite screen position to composite.
    }
    const { width, height } = ServiceLocator.getScene().scenerySize;
    const input: SunEffectInput = { width, height, projection: view.projection, view: view.view, sun, occluders };

    return keepingGlTarget(this.gl_, () => {
      if (!effects.run('sunRays', this, input, view.stage)) {
        return false;
      }
      scenery.begin(view as ThreeView);
      const isDrawn = scenery.add({
        owner: this,
        kind: 'sunRays',
        shape: null,
        values: {
          sunPosition: sunPosition as Float32Array,
          resolution: [width, height],
          sunRadius: this.screenRadius_(),
          hdrBoost: ServiceLocator.getScene().sunHdrBoost,
        },
      });

      scenery.finish();

      return isDrawn;
    });
  }

  /** Radius of the disc on the screen: 0.02 far away, up to 1 close by. */
  private screenRadius_(): number {
    const sunPosArr = [this.sun_.eci.x, this.sun_.eci.y, this.sun_.eci.z];
    const distanceFromSun = ServiceLocator.getMainCamera().getDistFromEntity(sunPosArr);

    return Math.min(Math.max((RADIUS_OF_SUN / distanceFromSun) * 6250, 0.02), 1.0);
  }

  init(gl: WebGL2RenderingContext, sun: Sun): void {
    this.gl_ = gl;
    this.sun_ = sun;

    this.isLoaded_ = true;
  }

  /**
   * CPU mirror of the composite shader's sun-visibility box gate (the
   * `sunVisible` bounds test in the fragment shader). When the sun projects far
   * enough outside the viewport that the composite would emit no rays on any
   * pixel, the caller can skip the entire sun -> occlusion -> composite chain for
   * the frame. The margin here is deliberately wider than the shader's 0.15, so a
   * frame we skip is always one the composite would have left untouched (no edge
   * pop as the sun crosses the border). Returns true (do not skip) when the sun is
   * behind the camera or the projection is degenerate, preserving existing behavior.
   */
  isSunPotentiallyVisible(pMatrix: mat4, camMatrix: mat4): boolean {
    if (!this.isLoaded_) {
      return true;
    }
    const posVec4 = vec4.fromValues(this.sun_.position[0], this.sun_.position[1], this.sun_.position[2], 1);

    vec4.transformMat4(posVec4, posVec4, camMatrix);
    vec4.transformMat4(posVec4, posVec4, pMatrix);

    if (posVec4[3] <= 0) {
      return true; // sun behind camera / degenerate w: leave the chain untouched
    }

    const sx = (posVec4[0] / posVec4[3] + 1) * 0.5;
    const sy = (posVec4[1] / posVec4[3] + 1) * 0.5;
    const margin = 0.25;

    return sx > -margin && sx < 1 + margin && sy > -margin && sy < 1 + margin;
  }

  private getScreenCoords_(pMatrix: mat4, camMatrix: mat4): vec2 {
    const posVec4 = vec4.fromValues(this.sun_.position[0], this.sun_.position[1], this.sun_.position[2], 1);

    vec4.transformMat4(posVec4, posVec4, camMatrix);
    vec4.transformMat4(posVec4, posVec4, pMatrix);

    // In 0.0 to 1.0 space
    const screenPosition = <vec2>[posVec4[0] / posVec4[3], posVec4[1] / posVec4[3]];

    screenPosition[0] = (screenPosition[0] + 1) * 0.5; // * window.innerWidth;
    screenPosition[1] = (-screenPosition[1] + 1) * 0.5; // * window.innerHeight;

    return screenPosition;
  }
}
