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
import { Kilometers, Seconds, TemeVec3 } from '@ootk/src/main';
import { vec3 } from 'gl-matrix';
import { CelestialBody, PlanetColors } from './celestial-body';

export enum MercuryTextureQuality {
  POTATO = '512',
  ULTRA = '4k',
}

export class Mercury extends CelestialBody {
  readonly RADIUS = 2439.7;
  protected readonly NUM_HEIGHT_SEGS = 64;
  protected readonly NUM_WIDTH_SEGS = 64;
  color = PlanetColors.MERCURY;
  orbitalPeriod = (0.2408467 * 365 * 24 * 3600) as Seconds;
  meanDistanceToSun = 57909227 as Kilometers;
  eci: TemeVec3;
  textureQuality: MercuryTextureQuality = MercuryTextureQuality.POTATO;

  /** Mercury is almost gray. Its albedo from ultraviolet to infrared (Mallama et al. 2017, table 7) as the eye and an sRGB screen see it. */
  tintColor: [number, number, number] = [1.06, 0.99, 0.88];

  /** MESSENGER pictures in gray: their own color is false. */
  getTexturePath(): string {
    return `${settingsManager.installDirectory}textures/mercury-gray${this.textureQuality}.webp`;
  }

  protected get canStreamMap_(): boolean {
    return true;
  }

  protected get hasSlopeMap_(): boolean {
    return true;
  }

  /** At the default setting of 2.5 this shows the ground 1.25 times as high as it is, like the Moon. */
  protected readonly reliefHeightKm_ = 0.5;

  protected getBumpTexturePath_(): string {
    return `${settingsManager.installDirectory}textures/mercury-gray-slopes.webp`;
  }

  getName(): SolarBody {
    return SolarBody.Mercury;
  }

  useHighestQualityTexture(): void {
    this.textureQuality = MercuryTextureQuality.ULTRA;
    this.loadTexture();
  }

  draw(sunPosition: vec3, tgtBuffer: WebGLFramebuffer | null = null) {
    if (!this.isLoaded_ || settingsManager.isDisablePlanets) {
      return;
    }
    super.draw(sunPosition, tgtBuffer);
  }
}
