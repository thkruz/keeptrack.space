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
import { PlanetAtmosphere } from './planet-atmosphere';

export enum MarsTextureQuality {
  POTATO = '512',
  ULTRA = '4k',
}

export class Mars extends CelestialBody {
  readonly RADIUS = 3389.5;
  protected readonly NUM_HEIGHT_SEGS = 64;
  protected readonly NUM_WIDTH_SEGS = 64;
  orbitalPeriod = (1.8808 * 365.25 * 24 * 3600) as Seconds;
  meanDistanceToSun = 227943824 as Kilometers;
  eci: TemeVec3;
  color = PlanetColors.MARS;
  textureQuality = MarsTextureQuality.POTATO;
  /** Radii and scale height: NASA Mars fact sheet. */
  private readonly atmosphere_ = new PlanetAtmosphere(this, {
    equatorialRadiusKm: this.RADIUS,
    polarRadiusKm: this.RADIUS,
    scaleHeightKm: 11,
    heightExaggeration: 2.5,
    verticalOpticalDepth: 0.035,
    dayColor: [0.82, 0.66, 0.54],
    twilightColor: [0.42, 0.5, 0.64],
  });

  async init(gl: WebGL2RenderingContext): Promise<void> {
    await super.init(gl);
    await this.atmosphere_.init(gl);
  }

  protected get canStreamMap_(): boolean {
    return true;
  }

  protected get hasSlopeMap_(): boolean {
    return true;
  }

  /** The Viking pictures have light and shadow of their own, so the slopes (MOLA heights) add less than on the Moon. */
  protected readonly reliefHeightKm_ = 0.3;

  protected getBumpTexturePath_(): string {
    return `${settingsManager.installDirectory}textures/mars-mola-slopes.webp`;
  }

  protected get surfaceFinish_() {
    return 'mars' as const;
  }

  /**
   * Mars is dusty, so its disk is more evenly bright than a smooth ball (Minnaert's law with k = 0.7), and the brightest
   * plains are rolled off so automatic exposure does not turn them white.
   */
  protected get surfaceGlsl_(): string {
    return `
      vec3 finishSurface(vec3 lit, vec3 normal, vec3 toCamera, vec3 toSun) {
        float mu0 = max(dot(normal, toSun), 0.0);
        float mu = max(dot(normal, toCamera), 0.05);
        vec3 color = 0.8 * lit * pow(max(mu0 * mu, 0.02), -0.3);
        float peak = max(color.r, max(color.g, color.b));
        return color / (1.0 + 0.5 * peak * peak);
      }
    `;
  }

  getTexturePath(): string {
    return `${settingsManager.installDirectory}textures/mars-viking${this.textureQuality}.webp`;
  }

  useHighestQualityTexture(): void {
    this.textureQuality = MarsTextureQuality.ULTRA;
    this.loadTexture();
  }

  getName(): SolarBody {
    return SolarBody.Mars;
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
    this.atmosphere_.draw(sunPosition, tgtBuffer);
  }
}
