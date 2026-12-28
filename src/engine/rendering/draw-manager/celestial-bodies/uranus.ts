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
import { SolarBody } from '@app/engine/core/interfaces';
import type { GraphicsDevice } from '@app/engine/rendering/graphics-device';
import { Kilometers, Seconds, SpaceObjectType, TemeVec3 } from '@ootk/src/main';
import { vec3 } from 'gl-matrix';
import { CelestialBody, PlanetColors } from './celestial-body';
import { UranusRings } from './uranus-rings';

export enum UranusTextureQuality {
  POTATO = '512',
  ULTRA = '2k',
}

export class Uranus extends CelestialBody {
  /** Volumetric mean radius, NASA Uranus fact sheet. */
  readonly RADIUS = 25362;
  protected readonly NUM_HEIGHT_SEGS = 64;
  protected readonly NUM_WIDTH_SEGS = 64;
  orbitalPeriod = (84 * 365.25 * 24 * 3600) as Seconds;
  meanDistanceToSun = 2870658186 as Kilometers;
  eci: TemeVec3;
  type: SpaceObjectType = SpaceObjectType.ICE_GIANT;
  private readonly rings_: UranusRings;
  color = PlanetColors.URANUS;
  textureQuality: UranusTextureQuality = UranusTextureQuality.POTATO;

  constructor() {
    super();
    this.rings_ = new UranusRings(this);
  }
  async init(graphics: GraphicsDevice): Promise<void> {
    await super.init(graphics);
    await this.rings_.init(graphics);
  }

  getTexturePath(): string {
    return `${settingsManager.installDirectory}textures/uranus${this.textureQuality}.jpg`;
  }

  useHighestQualityTexture(): void {
    this.textureQuality = UranusTextureQuality.ULTRA;
    this.loadTexture();
  }

  getName(): SolarBody {
    return SolarBody.Uranus;
  }

  update(simTime: Date): void {
    super.update(simTime);
    this.rings_.update(simTime);
  }

  draw(sunPosition: vec3, tgtBuffer: WebGLFramebuffer | null = null) {
    if (!this.isLoaded_ || settingsManager.isDisablePlanets) {
      return;
    }

    super.draw(sunPosition, tgtBuffer);
  }

  drawTranslucent(sunPosition: vec3, tgtBuffer: WebGLFramebuffer | null = null): void {
    if (!this.isLoaded_ || settingsManager.isDisablePlanets) {
      return;
    }
    this.rings_.draw(sunPosition, tgtBuffer);
  }
}
