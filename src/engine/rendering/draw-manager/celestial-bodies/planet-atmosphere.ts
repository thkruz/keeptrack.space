/**
 * /////////////////////////////////////////////////////////////////////////////
 *
 * https://keeptrack.space
 *
 * @Copyright (C) 2026 Kruczek Labs LLC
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
import { t7e } from '@app/engine/locales/keys';
import { errorManagerInstance } from '@app/engine/utils/errorManager';
import type { vec3 } from 'gl-matrix';
import type { BufferGeometry } from '../../buffer-geometry';
import { SphereGeometry } from '../../sphere-geometry';
import { bodyPlace, getSceneryLayer } from '../../three/scenery';
import type { CelestialBody, PlanetAtmosphereSettings } from './celestial-body';

/** Scale heights drawn above the surface; the density there is e^-6, about 0.2%. */
const SHELL_SCALE_HEIGHTS = 6;

/**
 * A thin layer of air around a planet: a soft edge past the limb, a light veil over the disk, and a day-night line
 * that fades instead of stopping. One shell mesh and one pass with no texture; the density along each sight line is
 * a closed formula (exponential atmosphere, Chapman's grazing limit), so there is no ray marching.
 *
 * The owning planet or moon draws it after itself, in its own place and attitude. Not a CelestialBody: that would make
 * a circle of imports.
 */
export class PlanetAtmosphere {
  private static readonly SEGMENTS_ = 96;
  private geometry_: BufferGeometry;
  private isLoaded_ = false;

  constructor(
    private readonly planet_: CelestialBody,
    private readonly settings_: PlanetAtmosphereSettings
  ) {}

  private get drawnScaleHeightKm_(): number {
    return this.settings_.scaleHeightKm * this.settings_.heightExaggeration;
  }

  private createGeometry_(gl: WebGL2RenderingContext): BufferGeometry {
    const { equatorialRadiusKm, polarRadiusKm } = this.settings_;

    return new SphereGeometry(gl, {
      cpuOnly: true,
      radius: equatorialRadiusKm,
      ellipsoid: { a: equatorialRadiusKm, b: polarRadiusKm, height: this.drawnScaleHeightKm_ * SHELL_SCALE_HEIGHTS },
      widthSegments: PlanetAtmosphere.SEGMENTS_,
      heightSegments: PlanetAtmosphere.SEGMENTS_,
    });
  }

  init(gl: WebGL2RenderingContext): Promise<void> {
    try {
      this.geometry_ = this.createGeometry_(gl);
      this.isLoaded_ = true;
    } catch (e) {
      errorManagerInstance.warn(t7e('errorMsgs.Rendering.atmosphereInitError').replace('{name}', this.planet_.getName()), e);
    }

    return Promise.resolve();
  }

  draw(sunPosition: vec3, _tgtBuffer: WebGLFramebuffer | null = null) {
    const worldMatrix = this.planet_.worldMatrix;

    if (!this.isLoaded_ || !worldMatrix || settingsManager.isDisablePlanets || !settingsManager.isDrawAtmosphere) return;
    const scenery = getSceneryLayer();
    const shape = this.geometry_.sceneryShape;

    if (!scenery || !shape) {
      return;
    }
    const { equatorialRadiusKm, polarRadiusKm, verticalOpticalDepth, dayColor, twilightColor, edgeColor, forwardScattering } = this.settings_;
    const place = bodyPlace(worldMatrix, this.planet_.worldOffset, sunPosition);

    scenery.add({
      owner: this,
      kind: 'air',
      shape,
      ...place,
      values: {
        ...place.values,
        radius: equatorialRadiusKm,
        stretch: equatorialRadiusKm / polarRadiusKm - 1,
        scaleHeight: this.drawnScaleHeightKm_,
        opticalDepth: verticalOpticalDepth,
        dayColor,
        twilightColor,
        edgeColor: edgeColor ?? dayColor,
        forward: forwardScattering ?? 0.6,
      },
    });
  }
}
