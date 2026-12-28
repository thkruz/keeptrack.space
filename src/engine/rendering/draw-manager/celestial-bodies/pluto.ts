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
import { ChebyshevInterpolator } from '@ootk/src/interpolator/ChebyshevInterpolator';
import { Kilometers, Seconds, SpaceObjectType, TemeVec3 } from '@ootk/src/main';
import { KM_PER_AU } from 'astronomy-engine';
import { vec3 } from 'gl-matrix';
import { PlanetColors } from './celestial-body';
import { DwarfPlanet } from './dwarf-planet';
import { PlanetAtmosphere } from './planet-atmosphere';
import type { BodyAttitude } from './planet-orientation';
import { plutoChebyshevCoeffs } from './pluto-chebyshev';
export enum PlutoTextureQuality {
  POTATO = '512',
  ULTRA = '4k',
}

export class Pluto extends DwarfPlanet {
  readonly RADIUS = 1188.3 as Kilometers;
  protected readonly NUM_HEIGHT_SEGS = 64;
  protected readonly NUM_WIDTH_SEGS = 64;
  orbitalPeriod = (247.94 * 365.25 * 24 * 3600) as Seconds;
  meanDistanceToSun = (39.482 * KM_PER_AU) as Kilometers;
  type: SpaceObjectType = SpaceObjectType.DWARF_PLANET;
  eci: TemeVec3;
  color = PlanetColors.MARS;
  textureQuality: PlutoTextureQuality = PlutoTextureQuality.POTATO;
  protected interpolator_ = new ChebyshevInterpolator(plutoChebyshevCoeffs);
  /** Every frame, like Charon, so that neither is drawn at an older moment than the other. */
  protected minimumPositionUpdateIntervalMs_ = 0;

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

  async init(graphics: GraphicsDevice): Promise<void> {
    await super.init(graphics);
    await this.atmosphere_.init();
  }

  getName(): SolarBody {
    return 'Pluto' as SolarBody;
  }
  getTexturePath(): string {
    return `${settingsManager.installDirectory}textures/pluto-nh${this.textureQuality}.webp`;
  }

  protected get canStreamMap_(): boolean {
    return true;
  }

  protected get hasSlopeMap_(): boolean {
    return true;
  }

  protected get isStreamedMapGray_(): boolean {
    return true;
  }

  /** The New Horizons pictures have light and shadow of their own. */
  protected readonly reliefHeightKm_ = 0.2;

  protected getBumpTexturePath_(): string {
    return `${settingsManager.installDirectory}textures/pluto-nh-slopes.webp`;
  }

  /** WGCCRE 2015 report. Longitude 0 faces Charon. */
  protected get attitude(): BodyAttitude {
    return { poleRaDeg: 132.993, poleDecDeg: -6.163, primeMeridianDeg: 302.695, spinDegPerDay: 56.3625225 };
  }

  useHighestQualityTexture(): void {
    this.textureQuality = PlutoTextureQuality.ULTRA;
    this.loadTexture();
  }

  drawTranslucent(sunPosition: vec3, tgtBuffer: WebGLFramebuffer | null = null): void {
    if (!this.isLoaded_ || settingsManager.isDisablePlanets) {
      return;
    }
    this.atmosphere_.draw(sunPosition, tgtBuffer);
  }
}
