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
import type { BufferGeometry } from '@app/engine/rendering/buffer-geometry';
import { SphereGeometry } from '@app/engine/rendering/sphere-geometry';
import { ChebyshevInterpolator } from '@ootk/src/interpolator/ChebyshevInterpolator';
import { Kilometers, Seconds, SpaceObjectType, TemeVec3 } from '@ootk/src/main';
import { KM_PER_AU } from 'astronomy-engine';
import { PlanetColors } from './celestial-body';
import { ceresChebyshevCoeffs } from './ceres-chebyshev';
import { DwarfPlanet } from './dwarf-planet';
import type { BodyAttitude } from './planet-orientation';

export enum CeresTextureQuality {
  POTATO = '512',
  ULTRA = '4k',
}

export class Ceres extends DwarfPlanet {
  readonly RADIUS = 469.7;
  protected readonly NUM_HEIGHT_SEGS = 64;
  protected readonly NUM_WIDTH_SEGS = 64;
  orbitalPeriod = (4.6 * 365.25 * 24 * 3600) as Seconds;
  meanDistanceToSun = (2.77 * KM_PER_AU) as Kilometers;
  type: SpaceObjectType = SpaceObjectType.DWARF_PLANET;
  eci: TemeVec3;
  color = PlanetColors.CERES;
  textureQuality: CeresTextureQuality = CeresTextureQuality.POTATO;
  protected interpolator_ = new ChebyshevInterpolator(ceresChebyshevCoeffs);

  getName(): SolarBody {
    return 'Ceres' as SolarBody;
  }
  getTexturePath(): string {
    return `${settingsManager.installDirectory}textures/ceres-hamo${this.textureQuality}.webp`;
  }

  protected get canStreamMap_(): boolean {
    return true;
  }

  protected get hasSlopeMap_(): boolean {
    return true;
  }

  /** The Dawn pictures have light and shadow of their own, strong toward the poles. */
  protected readonly reliefHeightKm_ = 0.2;

  protected getBumpTexturePath_(): string {
    return `${settingsManager.installDirectory}textures/ceres-hamo-slopes.webp`;
  }

  /** Semi-axes: Park et al. 2016 (Nature 537, 515). The slopes are measured from this shape. */
  protected createGeometry_(gl: WebGL2RenderingContext): BufferGeometry {
    return new SphereGeometry(gl, {
      cpuOnly: true,
      radius: this.RADIUS,
      ellipsoid: { a: 482.1, b: 445.9 },
      isMapPlanetocentric: true,
      widthSegments: this.NUM_WIDTH_SEGS,
      heightSegments: this.NUM_HEIGHT_SEGS,
    });
  }

  /** WGCCRE 2015 report. */
  protected get attitude(): BodyAttitude {
    return { poleRaDeg: 291.418, poleDecDeg: 66.764, primeMeridianDeg: 170.65, spinDegPerDay: 952.1532 };
  }

  useHighestQualityTexture(): void {
    this.textureQuality = CeresTextureQuality.ULTRA;
    this.loadTexture();
  }
}
