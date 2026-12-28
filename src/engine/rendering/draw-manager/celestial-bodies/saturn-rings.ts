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
import { EciArr3, SolarBody } from '@app/engine/core/interfaces';
import { t7e } from '@app/engine/locales/keys';
import type { GraphicsDevice } from '@app/engine/rendering/graphics-device';
import { StaticImages } from '@app/engine/rendering/three/static-images';
import { errorManagerInstance } from '@app/engine/utils/errorManager';
import { TemeVec3 } from '@ootk/src/main';
import { vec3 } from 'gl-matrix';
import type { Texture } from 'three/webgpu';
import { RingGeometry } from '../../ring-geometry';
import { CelestialBody } from './celestial-body';
import { Saturn } from './saturn';

/** Radii covered by the ring images. */
export const SATURN_RING_INNER_KM = 74500;
export const SATURN_RING_OUTER_KM = 140220;

export enum SaturnRingsTextureQuality {
  HIGH = '2k',
  ULTRA = '1k',
}

export class SaturnRings extends CelestialBody {
  readonly RADIUS = SATURN_RING_OUTER_KM;
  /** Radial steps. A flat ring needs few, and the mesh must stay under the 65,536 points a 16-bit index can reach. */
  protected readonly NUM_HEIGHT_SEGS = 8;
  protected readonly NUM_WIDTH_SEGS = 512;
  private readonly saturn_: Saturn;
  private alpha_: Texture | null = null;
  eci: TemeVec3;

  constructor(saturn_: Saturn) {
    super();
    this.saturn_ = saturn_;
  }

  async init(graphics: GraphicsDevice): Promise<void> {
    try {
      this.graphics_ = graphics;
      const geometry = new RingGeometry({
        innerRadius: SATURN_RING_INNER_KM,
        outerRadius: SATURN_RING_OUTER_KM,
        thetaSegments: this.NUM_WIDTH_SEGS,
        phiSegments: this.NUM_HEIGHT_SEGS,
        thetaStart: 0,
        thetaLength: Math.PI * 2,
        isSkipTexture: false,
      });
      const texture = await StaticImages.load(graphics, this.getTexturePath());
      const alphaTexture = await StaticImages.load(graphics, this.getAlphaPath()).catch((error) => {
        texture.dispose();
        throw error;
      });
      this.map_?.dispose();
      this.alpha_?.dispose();
      this.geometry_ = geometry;
      this.map_ = texture;
      this.alpha_ = alphaTexture;
      this.isLoaded_ = true;
    } catch (e) {
      errorManagerInstance.warn(t7e('errorMsgs.Rendering.bodyInitError').replace('{name}', this.getName()), e);
    }
  }

  getTexturePath(): string {
    return `${settingsManager.installDirectory}textures/saturn-rings${SaturnRingsTextureQuality.ULTRA}.jpg`;
  }

  useHighestQualityTexture(): void {
    // Do nothing for now
  }

  getAlphaPath(): string {
    return `${settingsManager.installDirectory}textures/saturn-rings-alpha${SaturnRingsTextureQuality.ULTRA}.png`;
  }

  getName(): SolarBody {
    return SolarBody.Saturn;
  }

  /** Ring opacity by radius, for the shadow on the planet. Null until loaded. */
  get alphaTexture(): Texture | null {
    return this.isLoaded_ ? this.alpha_ : null;
  }

  /** Saturn updates itself first; the rings share its position and attitude. */
  updatePosition(): void {
    this.position = [...this.saturn_.position] as EciArr3;
    this.rotation = [...this.saturn_.rotation];
  }

  draw(sunPosition: vec3, _tgtBuffer: WebGLFramebuffer | null = null) {
    if (this.isLoaded_ && !settingsManager.isDisablePlanets) this.drawWithThree_(sunPosition);
  }

  protected sceneryExtras_() {
    return {
      kind: 'saturnRings',
      values: { radii: [Saturn.EQUATORIAL_RADIUS_KM, Saturn.POLAR_RADIUS_KM] },
      pictures: { ringAlpha: { source: this.alpha_ } },
    };
  }
}
