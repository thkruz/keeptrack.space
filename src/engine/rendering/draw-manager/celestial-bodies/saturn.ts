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
import { SATURN_RING_INNER_KM, SATURN_RING_OUTER_KM, SATURN_RING_SHADING_GLSL, SaturnRings } from './saturn-rings';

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

  async init(gl: WebGL2RenderingContext): Promise<void> {
    await super.init(gl);
    await this.rings_.init(gl);
    await this.atmosphere_.init(gl);
  }

  get zoomFloorRadiusKm(): number {
    return Saturn.EQUATORIAL_RADIUS_KM;
  }

  protected createGeometry_(gl: WebGL2RenderingContext): BufferGeometry {
    return new SphereGeometry(gl, {
      radius: this.RADIUS,
      ellipsoid: { a: Saturn.EQUATORIAL_RADIUS_KM, b: Saturn.POLAR_RADIUS_KM },
      widthSegments: 128,
      heightSegments: this.NUM_HEIGHT_SEGS,
    });
  }

  protected get surfaceUniforms_(): string[] {
    return ['uPole', 'uRadii', 'uRingRadii', 'ringAlphaMap', 'uHasRings'];
  }

  protected get surfaceFinish_() {
    return 'saturn' as const;
  }

  /** The rings' shadow: follow the sun ray from each cloud-top point to the ring plane and read the ring opacity there. */
  protected get surfaceGlsl_(): string {
    return `
      uniform vec3 uPole;
      uniform vec2 uRadii; // equatorial, polar
      uniform vec2 uRingRadii; // inner, outer
      uniform sampler2D ringAlphaMap;
      uniform float uHasRings;
      ${SATURN_RING_SHADING_GLSL}

      vec3 finishSurface(vec3 lit, vec3 normal, vec3 toCamera, vec3 toSun) {
        float sinLat = dot(normal, uPole);
        vec2 r2 = uRadii * uRadii;
        // Point of the flattened planet whose surface faces along the normal.
        vec3 point = (r2.x * (normal - uPole * sinLat) + r2.y * uPole * sinLat)
          / sqrt(r2.x * (1.0 - sinLat * sinLat) + r2.y * sinLat * sinLat);
        float sunSin = dot(toSun, uPole);
        float safeSunSin = abs(sunSin) < 1e-4 ? 1e-4 : sunSin;
        float toPlane = -dot(point, uPole) / safeSunSin;
        float u = (length(point + toSun * toPlane) - uRingRadii.x) / (uRingRadii.y - uRingRadii.x);
        float depth = ringOpticalDepth(texture(ringAlphaMap, vec2(1.0 - clamp(u, 0.0, 1.0), 0.5)).r);
        float isCrossing = uHasRings * step(0.0, toPlane) * step(0.0, u) * step(u, 1.0);
        float sunlight = mix(1.0, exp(-depth / max(abs(sunSin), 0.2)), isCrossing);
        // A little light reaches the shadow from the lit rings and the hazy air.
        vec3 color = lit * mix(0.06, 0.85, sunlight);
        float peak = max(color.r, max(color.g, color.b));
        return color / (1.0 + 0.25 * peak * peak);
      }
    `;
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

  protected setUniforms_(gl: WebGL2RenderingContext, sunPosition: vec3) {
    super.setUniforms_(gl, sunPosition);
    const uniforms = this.mesh.material.uniforms;
    const ringAlpha = this.rings_.alphaTexture;

    gl.uniform3fv(uniforms.uPole, [this.modelViewMatrix_[8], this.modelViewMatrix_[9], this.modelViewMatrix_[10]]);
    gl.uniform2f(uniforms.uRadii, Saturn.EQUATORIAL_RADIUS_KM, Saturn.POLAR_RADIUS_KM);
    gl.uniform2f(uniforms.uRingRadii, SATURN_RING_INNER_KM, SATURN_RING_OUTER_KM);
    gl.uniform1i(uniforms.ringAlphaMap, 2);
    gl.uniform1f(uniforms.uHasRings, ringAlpha ? 1 : 0);
    gl.activeTexture(gl.TEXTURE2);
    gl.bindTexture(gl.TEXTURE_2D, ringAlpha ?? this.mesh.material.map);
    gl.activeTexture(gl.TEXTURE0);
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
