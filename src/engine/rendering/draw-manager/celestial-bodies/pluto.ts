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
import { ChebyshevInterpolator } from '@ootk/src/interpolator/ChebyshevInterpolator';
import { Kilometers, Seconds, SpaceObjectType, TemeVec3 } from '@ootk/src/main';
import { KM_PER_AU } from 'astronomy-engine';
import { vec3 } from 'gl-matrix';
import { PlanetColors } from './celestial-body';
import { DwarfPlanet } from './dwarf-planet';
import { PlanetAtmosphere } from './planet-atmosphere';
import { plutoChebyshevCoeffs } from './pluto-chebyshev';
export enum PlutoTextureQuality {
  POTATO = '512',
  MEDIUM = '2k',
  HIGH = '4k',
}

export class Pluto extends DwarfPlanet {
  readonly RADIUS = 1188.3 as Kilometers;
  protected readonly NUM_HEIGHT_SEGS = 64;
  protected readonly NUM_WIDTH_SEGS = 64;
  orbitalPeriod = (247.94 * 365.25 * 24 * 3600) as Seconds;
  meanDistanceToSun = (39.482 * KM_PER_AU) as Kilometers;
  type: SpaceObjectType = SpaceObjectType.DWARF_PLANET;
  eci: TemeVec3;
  rotation = [0, 0, (Math.PI * 7) / 10];
  color = PlanetColors.MARS;
  textureQuality: PlutoTextureQuality = PlutoTextureQuality.POTATO;
  protected interpolator_ = new ChebyshevInterpolator(plutoChebyshevCoeffs);

  /**
   * Thin blue haze, seen by New Horizons up to 200 km above the ground. It throws most light forward, so it is a faint
   * line in front light and a bright ring with the sun behind Pluto. Scale height and optical depth: Gladstone et al.
   * 2016 (Science 351, aad8866).
   */
  private readonly atmosphere_ = new PlanetAtmosphere(this, {
    equatorialRadiusKm: this.RADIUS,
    polarRadiusKm: this.RADIUS,
    scaleHeightKm: 50,
    heightExaggeration: 1,
    verticalOpticalDepth: 0.013,
    dayColor: [0.5, 0.62, 0.85],
    twilightColor: [0.45, 0.6, 0.9],
    forwardScattering: 6,
  });

  async init(gl: WebGL2RenderingContext): Promise<void> {
    await super.init(gl);
    await this.atmosphere_.init(gl);
  }

  getName(): SolarBody {
    return 'Pluto' as SolarBody;
  }
  getTexturePath(): string {
    return `${settingsManager.installDirectory}textures/pluto${this.textureQuality}.jpg`;
  }

  useHighestQualityTexture(): void {
    this.textureQuality = PlutoTextureQuality.HIGH;
    this.loadTexture();
  }

  drawTranslucent(sunPosition: vec3, tgtBuffer: WebGLFramebuffer | null = null): void {
    if (!this.isLoaded_ || settingsManager.isDisablePlanets) {
      return;
    }
    this.atmosphere_.draw(sunPosition, tgtBuffer);
  }
}
