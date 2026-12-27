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
import { Kilometers, Seconds, SpaceObjectType, TemeVec3 } from '@ootk/src/main';
import { vec3 } from 'gl-matrix';
import { BufferGeometry } from '../../buffer-geometry';
import { SphereGeometry } from '../../sphere-geometry';
import { CelestialBody, PlanetColors } from './celestial-body';
import { PlanetAtmosphere } from './planet-atmosphere';

export enum JupiterTextureQuality {
  POTATO = '512',
  HIGH = '2k',
  ULTRA = '4k',
}

export class Jupiter extends CelestialBody {
  /** Radii at 1 bar, NASA Jupiter fact sheet. Jupiter spins in ten hours, so it is visibly flattened. */
  static readonly EQUATORIAL_RADIUS_KM = 71492;
  static readonly POLAR_RADIUS_KM = 66854;
  readonly RADIUS = 69911;
  protected readonly NUM_HEIGHT_SEGS = 64;
  protected readonly NUM_WIDTH_SEGS = 64;
  orbitalPeriod = (11.862 * 365.25 * 24 * 3600) as Seconds;
  meanDistanceToSun = 778340821 as Kilometers;
  type: SpaceObjectType = SpaceObjectType.GAS_GIANT;
  eci: TemeVec3;
  color = PlanetColors.JUPITER;
  textureQuality: JupiterTextureQuality = JupiterTextureQuality.POTATO;

  private readonly atmosphere_ = new PlanetAtmosphere(this, {
    equatorialRadiusKm: Jupiter.EQUATORIAL_RADIUS_KM,
    polarRadiusKm: Jupiter.POLAR_RADIUS_KM,
    scaleHeightKm: 27,
    heightExaggeration: 5,
    verticalOpticalDepth: 0.04,
    dayColor: [0.78, 0.74, 0.68],
    twilightColor: [0.55, 0.45, 0.38],
  });

  async init(gl: WebGL2RenderingContext): Promise<void> {
    await super.init(gl);
    await this.atmosphere_.init(gl);
  }

  get zoomFloorRadiusKm(): number {
    return Jupiter.EQUATORIAL_RADIUS_KM;
  }

  protected get surfaceFinish_() {
    return 'jupiter' as const;
  }

  /** Rolls off the white zones so automatic exposure does not burn out their cloud detail. */
  protected get surfaceGlsl_(): string {
    return `
      vec3 finishSurface(vec3 lit, vec3 normal, vec3 toCamera, vec3 toSun) {
        float peak = max(lit.r, max(lit.g, lit.b));
        return lit / (1.0 + 0.4 * peak * peak);
      }
    `;
  }

  protected createGeometry_(gl: WebGL2RenderingContext): BufferGeometry {
    return new SphereGeometry(gl, {
      radius: this.RADIUS,
      ellipsoid: { a: Jupiter.EQUATORIAL_RADIUS_KM, b: Jupiter.POLAR_RADIUS_KM },
      widthSegments: 128,
      heightSegments: this.NUM_HEIGHT_SEGS,
    });
  }

  getTexturePath(): string {
    return `${settingsManager.installDirectory}textures/jupiter${this.textureQuality}.jpg`;
  }

  getName(): SolarBody {
    return SolarBody.Jupiter;
  }

  useHighestQualityTexture(): void {
    this.textureQuality = JupiterTextureQuality.ULTRA;
    this.loadTexture();
  }

  drawTranslucent(sunPosition: vec3, tgtBuffer: WebGLFramebuffer | null = null): void {
    if (!this.isLoaded_ || settingsManager.isDisablePlanets) {
      return;
    }
    this.atmosphere_.draw(sunPosition, tgtBuffer);
  }

  draw(sunPosition: vec3, tgtBuffer: WebGLFramebuffer | null = null) {
    if (!this.isLoaded_ || settingsManager.isDisablePlanets) {
      return;
    }
    super.draw(sunPosition, tgtBuffer);
  }
}
