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
import { errorManagerInstance } from '@app/engine/utils/errorManager';
import { TemeVec3 } from '@ootk/src/main';
import { vec3 } from 'gl-matrix';
import { RingGeometry } from '../../ring-geometry';
import { CelestialBody } from './celestial-body';
import { Uranus } from './uranus';

/**
 * [radius km, width km, optical depth] of the main rings, 6 to epsilon. NASA Uranus Rings fact sheet; the middle of
 * each published range. Left out: the slight eccentricity of each ring and the two faint, wide outer rings.
 */
export const URANUS_RINGS: readonly (readonly [number, number, number])[] = [
  [41837, 1.5, 0.3],
  [42234, 2, 0.5],
  [42571, 2, 0.3],
  [44718, 7, 0.4],
  [45661, 8, 0.3],
  [47176, 1.6, 0.4],
  [47627, 2.5, 0.3],
  [48300, 5, 0.5],
  [50024, 2, 0.1],
  [51149, 58, 1.4],
];

/** The rings are a few km wide: far less than a pixel. They are drawn at least this wide so they can be seen at all. */
const MIN_DRAWN_WIDTH_KM = 60;
const DRAWN_RINGS = URANUS_RINGS.map(([radius, width, depth]) => [radius, Math.max(width, MIN_DRAWN_WIDTH_KM), depth] as const);
const INNER_KM = 41500;
const OUTER_KM = 51500;

/** Uranus's thin, dark rings, drawn from their measured radii rather than from a picture. */
export class UranusRings extends CelestialBody {
  readonly RADIUS = OUTER_KM;
  /** Radial steps. The mesh must stay under the 65,536 points a 16-bit index can reach. */
  protected readonly NUM_HEIGHT_SEGS = 2;
  protected readonly NUM_WIDTH_SEGS = 512;
  private readonly uranus_: Uranus;
  eci: TemeVec3;

  constructor(uranus_: Uranus) {
    super();
    this.uranus_ = uranus_;
  }

  init(graphics: GraphicsDevice): Promise<void> {
    try {
      this.graphics_ = graphics;
      const geometry = new RingGeometry({
        innerRadius: INNER_KM,
        outerRadius: OUTER_KM,
        thetaSegments: this.NUM_WIDTH_SEGS,
        phiSegments: this.NUM_HEIGHT_SEGS,
        thetaStart: 0,
        thetaLength: Math.PI * 2,
        isSkipTexture: false,
      });
      this.geometry_ = geometry;
      this.isLoaded_ = true;
    } catch (e) {
      errorManagerInstance.warn(t7e('errorMsgs.Rendering.bodyInitError').replace('{name}', this.getName()), e);
    }

    return Promise.resolve();
  }

  getTexturePath(): string {
    return '';
  }

  useHighestQualityTexture(): void {
    // No texture.
  }

  getName(): SolarBody {
    return SolarBody.Uranus;
  }

  /** Uranus updates itself first; the rings share its position and attitude. */
  updatePosition(): void {
    this.position = [...this.uranus_.position] as EciArr3;
    this.rotation = [...this.uranus_.rotation];
  }

  draw(sunPosition: vec3, _tgtBuffer: WebGLFramebuffer | null = null) {
    if (this.isLoaded_ && !settingsManager.isDisablePlanets) this.drawWithThree_(sunPosition);
  }

  protected sceneryExtras_() {
    return { kind: 'thinRings', rings: DRAWN_RINGS, values: { planetRadius: this.uranus_.RADIUS } };
  }
}
