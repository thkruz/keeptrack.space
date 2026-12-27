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
import { glsl } from '@app/engine/utils/development/formatter';
import { errorManagerInstance } from '@app/engine/utils/errorManager';
import { TemeVec3 } from '@ootk/src/main';
import { vec3 } from 'gl-matrix';
import { DepthManager } from '../../depth-manager';
import { GLSL3 } from '../../material';
import { Mesh } from '../../mesh';
import { RingGeometry } from '../../ring-geometry';
import { ShaderMaterial } from '../../shader-material';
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

const glslFloat = (n: number): string => (Number.isInteger(n) ? `${n}.0` : `${n}`);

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

  init(gl: WebGL2RenderingContext): Promise<void> {
    try {
      this.gl_ = gl;
      const geometry = new RingGeometry(gl, {
        innerRadius: INNER_KM,
        outerRadius: OUTER_KM,
        thetaSegments: this.NUM_WIDTH_SEGS,
        phiSegments: this.NUM_HEIGHT_SEGS,
        thetaStart: 0,
        thetaLength: Math.PI * 2,
        isSkipTexture: false,
      });
      const material = new ShaderMaterial(gl, {
        uniforms: {
          sunPos: null as unknown as WebGLUniformLocation,
          uranusRadius: null as unknown as WebGLUniformLocation,
        },
        map: null,
        vertexShader: this.shaders.vert,
        fragmentShader: this.shaders.frag,
        glslVersion: GLSL3,
      });

      this.mesh = new Mesh(gl, geometry, material, {
        name: `${this.getName()}-rings`,
        precision: 'highp',
        disabledUniforms: {
          modelMatrix: true,
          viewMatrix: true,
          normalMatrix: true,
          cameraPosition: true,
        },
      });
      this.mesh.geometry.initVao(this.mesh.program);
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

  draw(sunPosition: vec3, tgtBuffer: WebGLFramebuffer | null = null) {
    if (!this.isLoaded_ || !this.modelViewMatrix_ || settingsManager.isDisablePlanets || this.drawWithThree_(sunPosition)) {
      return;
    }
    const gl = this.gl_;

    this.mesh.program.use();
    gl.bindFramebuffer(gl.FRAMEBUFFER, tgtBuffer);
    this.setUniforms_(gl, sunPosition);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.enable(gl.DEPTH_TEST);
    gl.depthMask(false);
    gl.bindVertexArray(this.mesh.geometry.vao);
    gl.drawElements(gl.TRIANGLES, this.mesh.geometry.indexLength, gl.UNSIGNED_SHORT, 0);
    gl.bindVertexArray(null);
    gl.depthMask(true);
    gl.disable(gl.BLEND);
  }

  protected sceneryExtras_() {
    return { kind: 'thinRings', rings: DRAWN_RINGS, values: { planetRadius: this.uranus_.RADIUS } };
  }

  protected setUniforms_(gl: WebGL2RenderingContext, sunPosition: vec3) {
    super.setUniforms_(gl, sunPosition);
    gl.uniform1f(this.mesh.material.uniforms.uranusRadius, this.uranus_.RADIUS);
  }

  protected get shaders() {
    return {
      frag: glsl`
        uniform float uranusRadius;
        uniform vec3 sunPos;

        in vec3 v_fromCenter;

        out vec4 fragColor;

        // Share of this pixel covered by one ring.
        float ringCover(float r, float pixelKm, float radius, float width, float depth) {
          float halfWidth = 0.5 * max(width, ${glslFloat(MIN_DRAWN_WIDTH_KM)});
          float overlap = min(r + 0.5 * pixelKm, radius + halfWidth) - max(r - 0.5 * pixelKm, radius - halfWidth);
          return clamp(overlap / pixelKm, 0.0, 1.0) * (1.0 - exp(-depth));
        }

        void main(void) {
          float r = length(v_fromCenter);
          float pixelKm = max(fwidth(r), 1.0);
          float cover = 0.0;
          ${URANUS_RINGS.map(([radius, width, depth]) => `cover += ringCover(r, pixelKm, ${glslFloat(radius)}, ${glslFloat(width)}, ${glslFloat(depth)});`).join('\n          ')}
          if (cover < 0.004) discard;

          // Uranus's shadow.
          vec3 toSun = normalize(sunPos);
          float along = dot(v_fromCenter, toSun);
          float missDistance = length(v_fromCenter - toSun * along);
          float sunlight = along < 0.0 ? smoothstep(uranusRadius * 0.99, uranusRadius * 1.01, missDistance) : 1.0;

          // Charcoal gray: the real rings reflect about 2% of the light. Drawn brighter so they show against black.
          vec3 color = vec3(0.34, 0.34, 0.35) * mix(0.03, 1.0, sunlight);

          fragColor = vec4(color, min(cover, 1.0));
          ${DepthManager.getLogDepthFragCode()}
        }
      `,
      vert: glsl`
        out vec3 v_fromCenter;
        void main(void) {
          vec4 worldPosition = modelViewMatrix * vec4(position, 1.0);
          worldPosition.xyz += worldOffset;
          v_fromCenter = mat3(modelViewMatrix) * position;
          gl_Position = projectionMatrix * worldPosition;
          ${DepthManager.getLogDepthVertCode()}
        }
      `,
    };
  }
}
