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

import { settingsManager } from '@app/engine/core/engine-settings';
import { FocusTarget } from '@app/engine/core/focus-target';
import { SolarBody } from '@app/engine/core/interfaces';
import { Scene } from '@app/engine/core/scene';
import { Seconds } from '@ootk/src/main';
import { mat3, mat4, vec3 } from 'gl-matrix';
import { CelestialBody, PlanetColors } from './celestial-body';

export enum MoonTextureQuality {
  POTATO = '512',
  ULTRA = '4k',
}

/** Tilt of Earth's equator to the ecliptic (rad). The Moon's axis stays within 1.6 degrees of the ecliptic pole. */
const OBLIQUITY = (23.4393 * Math.PI) / 180;

/**
 * Rotation (rad, about x then y then z) that turns the same side of the Moon to Earth, as in reality. The middle of the
 * near side is the middle of the texture, which the sphere puts on its +x side.
 * @param position Moon position as seen from Earth's center, in the equatorial frame.
 */
export const nearSideRotation = (position: ArrayLike<number>): [number, number, number] => {
  const eclipticY = position[1] * Math.cos(OBLIQUITY) + position[2] * Math.sin(OBLIQUITY);

  return [OBLIQUITY, 0, Math.atan2(-eclipticY, -position[0])];
};

export class Moon extends CelestialBody {
  readonly RADIUS = 1737.4;
  protected readonly NUM_HEIGHT_SEGS = settingsManager.isMobileModeEnabled ? 48 : 128;
  protected readonly NUM_WIDTH_SEGS = settingsManager.isMobileModeEnabled ? 32 : 128;
  orbitalPeriod = (27.321661 * 24 * 3600) as Seconds;
  readonly parentBody = SolarBody.Earth;
  readonly semiMajorAxisKm = 384400;
  color = PlanetColors.MOON;
  rotation = [0, 0, Math.PI];
  textureQuality: MoonTextureQuality = MoonTextureQuality.POTATO;

  getTexturePath(): string {
    return `${settingsManager.installDirectory}textures/moon-lroc${this.textureQuality}.webp`;
  }

  protected get canStreamMap_(): boolean {
    return true;
  }

  protected get hasSlopeMap_(): boolean {
    return true;
  }

  /** At the default setting of 2.5 this shows the ground 1.25 times as high as it is: near the real look, with plains still readable. */
  protected readonly reliefHeightKm_ = 0.5;

  protected get surfaceFinish_() {
    return 'moon' as const;
  }

  /**
   * Moon dust sends light back the way it came, so a full Moon is evenly bright to its edge and does not look like a ball
   * (Lommel-Seeliger law). The light of the ground, `lit`, already has the sun's angle in it.
   */
  protected get surfaceGlsl_(): string {
    return `
      vec3 finishSurface(vec3 lit, vec3 normal, vec3 toCamera, vec3 toSun) {
        float mu0 = max(dot(normal, toSun), 0.0);
        float mu = max(dot(normal, toCamera), 0.0);
        // The floor keeps the edge of the night side dark.
        vec3 color = 1.3 * lit / max(mu0 + mu, 0.6);
        float peak = max(color.r, max(color.g, color.b));
        return color / (1.0 + 0.4 * peak * peak);
      }
    `;
  }

  /** Slopes from LOLA laser heights. */
  protected getBumpTexturePath_(): string {
    return `${settingsManager.installDirectory}textures/moon-lroc-slopes4k.webp`;
  }

  getName(): SolarBody {
    return SolarBody.Moon;
  }

  useHighestQualityTexture(): void {
    this.textureQuality = MoonTextureQuality.ULTRA;
    this.loadTexture();
  }

  update(simTime: Date) {
    if (!this.isLoaded_) {
      return;
    }
    this.updatePosition(simTime);
    this.rotation = nearSideRotation(this.position);
    this.modelViewMatrix_ = mat4.clone(this.mesh.geometry.localMvMatrix);
    if (!Scene.getInstance().isCenteredOn(this.getName()) || FocusTarget.getInstance().primaryId !== -1) {
      const worldShift = Scene.getInstance().worldShift;

      // Summed in doubles before the single translate, for the reason CelestialBody.update explains.
      mat4.translate(
        this.modelViewMatrix_,
        this.modelViewMatrix_,
        vec3.fromValues(this.position[0] + worldShift[0], this.position[1] + worldShift[1], this.position[2] + worldShift[2])
      );
    }
    mat4.rotateX(this.modelViewMatrix_, this.modelViewMatrix_, this.rotation[0]);
    mat4.rotateY(this.modelViewMatrix_, this.modelViewMatrix_, this.rotation[1]);
    mat4.rotateZ(this.modelViewMatrix_, this.modelViewMatrix_, this.rotation[2]);
    mat3.normalFromMat4(this.normalMatrix_, this.modelViewMatrix_);

    this.calculateRelativeSatPos();
  }

  updatePosition(simTime: Date): void {
    const posTeme = this.getTeme(simTime, SolarBody.Earth).position;

    this.position = [posTeme.x, posTeme.y, posTeme.z];
  }

  draw(sunPosition: vec3, tgtBuffer: WebGLFramebuffer | null = null) {
    if (!this.isLoaded_) {
      return;
    }
    super.draw(sunPosition, tgtBuffer);
  }

  protected calculateRelativeSatPos() {
    // Nothing to do in the test cases we have
  }
}
