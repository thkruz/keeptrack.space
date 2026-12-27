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
import { GlUtils } from '../../gl-utils';
import { GLSL3 } from '../../material';
import { Mesh } from '../../mesh';
import { RingGeometry } from '../../ring-geometry';
import { ShaderMaterial } from '../../shader-material';
import { CelestialBody } from './celestial-body';
import { Saturn } from './saturn';

// TODO: Saturn doesn't occlude the sun yet!

/** Radii covered by the ring images. */
export const SATURN_RING_INNER_KM = 74500;
export const SATURN_RING_OUTER_KM = 140220;

/** Shared by the rings and by their shadow on the planet, so both agree on how solid each ring is. */
export const SATURN_RING_SHADING_GLSL = `
  // Display gain on the scattered light, chosen by eye against the planet.
  const float RING_BRIGHTNESS = 1.5;
  // Half-width of the shadow edge in planet radii; wider than life (about 0.0005) so that it reads as soft.
  const float SHADOW_SOFTNESS = 0.006;
  // The image stores opacity seen straight on; optical depth is what adds up along a slanted line.
  float ringOpticalDepth(float opacity) { return -log(1.0 - min(opacity, 0.97)); }
`;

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
  eci: TemeVec3;

  constructor(saturn_: Saturn) {
    super();
    this.saturn_ = saturn_;
  }

  async init(gl: WebGL2RenderingContext): Promise<void> {
    try {
      this.gl_ = gl;
      const geometry = new RingGeometry(gl, {
        innerRadius: SATURN_RING_INNER_KM,
        outerRadius: SATURN_RING_OUTER_KM,
        thetaSegments: this.NUM_WIDTH_SEGS,
        phiSegments: this.NUM_HEIGHT_SEGS,
        thetaStart: 0,
        thetaLength: Math.PI * 2,
        isSkipTexture: false,
      });
      const texture = await GlUtils.initTexture(gl, this.getTexturePath());
      const alphaTexture = await GlUtils.initTexture(gl, this.getAlphaPath());
      const material = new ShaderMaterial(gl, {
        uniforms: {
          sampler: null as unknown as WebGLUniformLocation,
          alphaMap: null as unknown as WebGLUniformLocation,
          sunPos: null as unknown as WebGLUniformLocation,
          uPole: null as unknown as WebGLUniformLocation,
          uRadii: null as unknown as WebGLUniformLocation,
        },
        map: texture,
        alphaMap: alphaTexture,
        vertexShader: this.shaders.vert,
        fragmentShader: this.shaders.frag,
        glslVersion: GLSL3,
      });

      this.mesh = new Mesh(gl, geometry, material, {
        name: this.getName(),
        precision: 'highp',
        disabledUniforms: {
          modelMatrix: true,
          viewMatrix: true,
          normalMatrix: true,
        },
      });
      this.mesh.geometry.initVao(this.mesh.program);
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
  get alphaTexture(): WebGLTexture | null {
    return this.isLoaded_ ? this.mesh.material.alphaMap : null;
  }

  /** Saturn updates itself first; the rings share its position and attitude. */
  updatePosition(): void {
    this.position = [...this.saturn_.position] as EciArr3;
    this.rotation = [...this.saturn_.rotation];
  }

  draw(sunPosition: vec3, tgtBuffer: WebGLFramebuffer | null = null) {
    if (!this.isLoaded_ || this.drawWithThree_(sunPosition)) {
      return;
    }
    const gl = this.gl_;

    this.mesh.program.use();
    gl.bindFramebuffer(gl.FRAMEBUFFER, tgtBuffer);
    this.setUniforms_(gl, sunPosition);
    gl.enable(gl.DEPTH_TEST);
    // The rings hide the dots and lines drawn later; solid bodies are already drawn.
    gl.depthMask(true);
    gl.enable(gl.BLEND);
    // The shader's color is already weighted by how much of the pixel the ring covers.
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.mesh.material.map);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, this.mesh.material.alphaMap);
    gl.bindVertexArray(this.mesh.geometry.vao);
    gl.drawElements(gl.TRIANGLES, this.mesh.geometry.indexLength, gl.UNSIGNED_SHORT, 0);
    gl.bindVertexArray(null);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.disable(gl.BLEND);
  }

  protected sceneryExtras_() {
    return {
      kind: 'saturnRings',
      values: { radii: [Saturn.EQUATORIAL_RADIUS_KM, Saturn.POLAR_RADIUS_KM] },
      pictures: { ringAlpha: { source: this.mesh.material.alphaMap } },
    };
  }

  protected setUniforms_(gl: WebGL2RenderingContext, sunPosition: vec3) {
    super.setUniforms_(gl, sunPosition);
    gl.uniform1i(this.mesh.material.uniforms.alphaMap, 1);
    gl.uniform3fv(this.mesh.material.uniforms.uPole, [this.modelViewMatrix_[8], this.modelViewMatrix_[9], this.modelViewMatrix_[10]]);
    gl.uniform2f(this.mesh.material.uniforms.uRadii, Saturn.EQUATORIAL_RADIUS_KM, Saturn.POLAR_RADIUS_KM);
  }

  protected get shaders() {
    return {
      frag: glsl`
        uniform sampler2D sampler;
        uniform sampler2D alphaMap;
        uniform vec3 uPole;
        uniform vec2 uRadii; // Saturn's equatorial and polar radius
        uniform vec3 sunPos;

        in vec2 v_texcoord;
        in vec3 vVertToCamera;
        in vec3 v_fromCenter;

        out vec4 fragColor;

        ${SATURN_RING_SHADING_GLSL}

        void main(void) {
          vec3 toCamera = normalize(vVertToCamera);
          vec3 toSun = normalize(sunPos);
          // The image runs from the outer edge inward; the mesh runs outward.
          vec2 ringUv = vec2(1.0 - v_texcoord.x, 0.5);
          float opacity = texture(alphaMap, ringUv).r;
          if (opacity < 0.02) discard;

          float depth = ringOpticalDepth(opacity);
          float sunSin = dot(toSun, uPole);
          float cameraSin = dot(toCamera, uPole);
          // Floors keep the rings visible when the sun or the camera is nearly in their plane.
          float mu0 = max(abs(sunSin), 0.06);
          float mu = max(abs(cameraSin), 0.03);

          // Light scattered once by the ring particles (Chandrasekhar). The far face glows with light that came
          // through, so thin rings are bright there and the dense B ring is dark.
          float light;
          if (sunSin * cameraSin > 0.0) {
            light = mu0 / (mu0 + mu) * (1.0 - exp(-depth * (1.0 / mu0 + 1.0 / mu)));
          } else {
            float gap = abs(mu0 - mu) < 0.004 ? 0.004 : mu0 - mu;
            light = mu0 / gap * (exp(-depth / mu0) - exp(-depth / (mu0 - gap)));
          }
          float forward = pow(max(dot(-toCamera, toSun), 0.0), 4.0);
          light *= RING_BRIGHTNESS * (1.0 + forward);

          // Saturn's shadow, in space stretched along the pole so the flattened planet is a sphere.
          float stretch = uRadii.x / uRadii.y - 1.0;
          vec3 point = v_fromCenter + uPole * dot(v_fromCenter, uPole) * stretch;
          vec3 sunRay = normalize(toSun + uPole * sunSin * stretch);
          float along = dot(point, sunRay);
          float missDistance = length(point - sunRay * along);
          float softness = max(SHADOW_SOFTNESS * uRadii.x, fwidth(missDistance));
          float sunlight = along < 0.0 ? smoothstep(uRadii.x - softness, uRadii.x + softness, missDistance) : 1.0;

          // A slanted sight line crosses more ring.
          float cover = 1.0 - exp(-depth / max(mu, 0.3));
          // The light already grows with the depth of the ring, so only the faint base light is weighted here.
          // Particles of the thin C ring and Cassini Division reflect less than half as much as those of the A and B rings.
          float albedo = mix(0.4, 1.0, smoothstep(0.1, 0.5, depth));
          vec3 color = texture(sampler, ringUv).rgb * (0.004 * cover + light * albedo * sunlight);

          fragColor = vec4(color, cover);
          ${DepthManager.getLogDepthFragCode()}
        }
      `,
      vert: glsl`
        uniform float drawPosition;
        out vec2 v_texcoord;
        out vec3 vVertToCamera;
        out vec3 v_fromCenter;
        void main(void) {
          vec4 worldPosition = modelViewMatrix * vec4(position, 1.0);
          worldPosition.xyz += worldOffset;
          vVertToCamera = vec3(cameraPosition) - worldPosition.xyz;
          v_texcoord = uv;
          v_fromCenter = mat3(modelViewMatrix) * position;
          gl_Position = projectionMatrix * worldPosition;
          ${DepthManager.getLogDepthVertCode()}
        }
      `,
    };
  }
}
