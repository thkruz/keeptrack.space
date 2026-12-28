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
import { BufferGeometry } from '../../buffer-geometry';
import { SphereGeometry } from '../../sphere-geometry';
import { CelestialBody, PlanetColors } from './celestial-body';
import { PlanetAtmosphere } from './planet-atmosphere';
import { SATURN_RING_INNER_KM, SATURN_RING_OUTER_KM, SaturnRings } from './saturn-rings';

export enum SaturnTextureQuality {
  POTATO = '512',
  HIGH = '2k',
  ULTRA = '4k',
}

export class Saturn extends CelestialBody {
  /** Radii at the 1 bar level, NASA Saturn fact sheet. RADIUS is the volumetric mean. */
  static readonly EQUATORIAL_RADIUS_KM = 60268;
  static readonly POLAR_RADIUS_KM = 54364;
  readonly RADIUS = 58232;
  protected readonly NUM_HEIGHT_SEGS = 64;
  protected readonly NUM_WIDTH_SEGS = 64;
  orbitalPeriod = (29.4571 * 365.25 * 24 * 3600) as Seconds;
  meanDistanceToSun = 1426666422 as Kilometers;
  eci: TemeVec3;
  type: SpaceObjectType = SpaceObjectType.GAS_GIANT;
  private readonly rings_: SaturnRings;
  color = PlanetColors.SATURN;
  textureQuality: SaturnTextureQuality = SaturnTextureQuality.POTATO;

  private readonly atmosphere_ = new PlanetAtmosphere(this, {
    equatorialRadiusKm: Saturn.EQUATORIAL_RADIUS_KM,
    polarRadiusKm: Saturn.POLAR_RADIUS_KM,
    scaleHeightKm: 59.5,
    heightExaggeration: 5,
    verticalOpticalDepth: 0.05,
    dayColor: [0.84, 0.74, 0.56],
    twilightColor: [0.62, 0.5, 0.36],
  });

  constructor() {
    super();
    this.rings_ = new SaturnRings(this);
  }

  async init(graphics: GraphicsDevice): Promise<void> {
    await super.init(graphics);
    await this.rings_.init(graphics);
    await this.atmosphere_.init();
  }

  get zoomFloorRadiusKm(): number {
    return Saturn.EQUATORIAL_RADIUS_KM;
  }

  protected createGeometry_(): BufferGeometry {
    return new SphereGeometry({
      radius: this.RADIUS,
      ellipsoid: { a: Saturn.EQUATORIAL_RADIUS_KM, b: Saturn.POLAR_RADIUS_KM },
      widthSegments: 128,
      heightSegments: this.NUM_HEIGHT_SEGS,
    });
  }

  protected get surfaceFinish_() {
    return 'saturn' as const;
  }

  protected sceneryExtras_() {
    const ringAlpha = this.rings_.alphaTexture;

    return {
      values: {
        radii: [Saturn.EQUATORIAL_RADIUS_KM, Saturn.POLAR_RADIUS_KM],
        ringRadii: [SATURN_RING_INNER_KM, SATURN_RING_OUTER_KM],
        hasRings: ringAlpha ? 1 : 0,
      },
      pictures: { ringAlpha: { source: ringAlpha } },
    };
  }

  getTexturePath(): string {
    return `${settingsManager.installDirectory}textures/saturn${this.textureQuality}.jpg`;
  }

  useHighestQualityTexture(): void {
    this.textureQuality = SaturnTextureQuality.ULTRA;
    this.loadTexture();
  }

  getName(): SolarBody {
    return SolarBody.Saturn;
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
    this.atmosphere_.draw(sunPosition, tgtBuffer);
  }
}
