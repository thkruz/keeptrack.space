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
import { ServiceLocator } from '@app/engine/core/service-locator';
import { t7e } from '@app/engine/locales/keys';
import { glsl } from '@app/engine/utils/development/formatter';
import { errorManagerInstance } from '@app/engine/utils/errorManager';
import type { mat4, vec3 } from 'gl-matrix';
import type { BufferGeometry } from '../../buffer-geometry';
import { DepthManager } from '../../depth-manager';
import { GLSL3 } from '../../material';
import { Mesh } from '../../mesh';
import { ShaderMaterial } from '../../shader-material';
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
  private gl_: WebGL2RenderingContext;
  private mesh_: Mesh;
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
      radius: equatorialRadiusKm,
      ellipsoid: { a: equatorialRadiusKm, b: polarRadiusKm, height: this.drawnScaleHeightKm_ * SHELL_SCALE_HEIGHTS },
      widthSegments: PlanetAtmosphere.SEGMENTS_,
      heightSegments: PlanetAtmosphere.SEGMENTS_,
    });
  }

  init(gl: WebGL2RenderingContext): Promise<void> {
    try {
      this.gl_ = gl;
      const location = null as unknown as WebGLUniformLocation;
      const material = new ShaderMaterial(gl, {
        uniforms: {
          sunPos: location,
          uPole: location,
          uRadius: location,
          uStretch: location,
          uScaleHeight: location,
          uOpticalDepth: location,
          uDayColor: location,
          uTwilightColor: location,
          uEdgeColor: location,
          uForward: location,
        },
        map: null,
        vertexShader: this.shaders.vert,
        fragmentShader: this.shaders.frag,
        glslVersion: GLSL3,
      });

      this.mesh_ = new Mesh(gl, this.createGeometry_(gl), material, {
        name: `${this.planet_.getName()}-air`,
        precision: 'highp',
        disabledUniforms: {
          modelMatrix: true,
          viewMatrix: true,
          normalMatrix: true,
        },
      });
      this.mesh_.geometry.initVao(this.mesh_.program);
      this.isLoaded_ = true;
    } catch (e) {
      errorManagerInstance.warn(t7e('errorMsgs.Rendering.atmosphereInitError').replace('{name}', this.planet_.getName()), e);
    }

    return Promise.resolve();
  }

  draw(sunPosition: vec3, tgtBuffer: WebGLFramebuffer | null = null) {
    const worldMatrix = this.planet_.worldMatrix;

    if (!this.isLoaded_ || !worldMatrix || settingsManager.isDisablePlanets || !settingsManager.isDrawAtmosphere || this.drawWithThree_(worldMatrix, sunPosition)) {
      return;
    }

    const gl = this.gl_;

    this.mesh_.program.use();
    gl.bindFramebuffer(gl.FRAMEBUFFER, tgtBuffer);
    this.setUniforms_(gl, worldMatrix, sunPosition);
    gl.enable(gl.DEPTH_TEST);
    gl.enable(gl.BLEND);
    // The shader's color is already multiplied by its opacity.
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    // Air must not hide the lines and dots drawn after it.
    gl.depthMask(false);
    gl.bindVertexArray(this.mesh_.geometry.vao);
    gl.drawElements(gl.TRIANGLES, this.mesh_.geometry.indexLength, this.mesh_.geometry.indexType, 0);
    gl.bindVertexArray(null);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.disable(gl.BLEND);
    gl.depthMask(true);
  }

  private drawWithThree_(worldMatrix: mat4, sunPosition: vec3): boolean {
    const scenery = getSceneryLayer();
    const { sceneryShape: shape } = this.mesh_.geometry;

    if (!scenery || !shape) {
      return false;
    }
    const { equatorialRadiusKm, polarRadiusKm, verticalOpticalDepth, dayColor, twilightColor, edgeColor, forwardScattering } = this.settings_;
    const place = bodyPlace(worldMatrix, this.planet_.worldOffset, sunPosition);

    return scenery.add({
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

  private setUniforms_(gl: WebGL2RenderingContext, worldMatrix: mat4, sunPosition: vec3) {
    const uniforms = this.mesh_.material.uniforms;
    const { equatorialRadiusKm, polarRadiusKm, verticalOpticalDepth, dayColor, twilightColor } = this.settings_;

    gl.uniformMatrix4fv(uniforms.modelViewMatrix, false, worldMatrix);
    gl.uniformMatrix4fv(uniforms.projectionMatrix, false, ServiceLocator.getRenderer().projectionCameraMatrix);
    gl.uniform3fv(uniforms.cameraPosition, ServiceLocator.getMainCamera().getForwardVector());
    gl.uniform1f(uniforms.logDepthBufFC, DepthManager.getConfig().logDepthBufFC);
    gl.uniform3fv(uniforms.worldOffset, this.planet_.worldOffset);
    gl.uniform3fv(uniforms.sunPos, sunPosition);
    gl.uniform3fv(uniforms.uPole, [worldMatrix[8], worldMatrix[9], worldMatrix[10]]);
    gl.uniform1f(uniforms.uRadius, equatorialRadiusKm);
    gl.uniform1f(uniforms.uStretch, equatorialRadiusKm / polarRadiusKm - 1);
    gl.uniform1f(uniforms.uScaleHeight, this.drawnScaleHeightKm_);
    gl.uniform1f(uniforms.uOpticalDepth, verticalOpticalDepth);
    gl.uniform3fv(uniforms.uDayColor, dayColor);
    gl.uniform3fv(uniforms.uTwilightColor, twilightColor);
    gl.uniform3fv(uniforms.uEdgeColor, this.settings_.edgeColor ?? dayColor);
    gl.uniform1f(uniforms.uForward, this.settings_.forwardScattering ?? 0.6);
  }

  private readonly shaders = {
    frag: glsl`
      uniform vec3 sunPos;
      uniform float uRadius;
      uniform float uScaleHeight;
      uniform float uOpticalDepth;
      uniform vec3 uDayColor;
      uniform vec3 uTwilightColor;
      uniform vec3 uEdgeColor;
      uniform float uForward;
      in vec3 v_shell;
      in vec3 v_camera;
      in vec3 v_sun;
      out vec4 fragColor;

      void main(void) {
        vec3 ray = normalize(v_shell - v_camera);
        vec3 sun = normalize(v_sun);
        // Far side of the shell: the near side already covers this sight line.
        if (dot(ray, v_shell) > 0.0) {
          discard;
        }

        // Closest approach of the sight line to the planet's center.
        vec3 closest = v_camera - ray * dot(v_camera, ray);
        float closestR = length(closest);
        // Air mass of a sight line that leaves the surface horizontally (Chapman's limit).
        float grazing = sqrt(1.5708 * uRadius / uScaleHeight);
        float airMass;
        vec3 up;

        if (closestR < uRadius) {
          // Ends on the ground: up is the direction of that ground point.
          vec3 ground = closest - ray * sqrt(uRadius * uRadius - closestR * closestR);
          up = ground / uRadius;
          airMass = 1.0 / (max(-dot(ray, up), 0.0) + 1.0 / grazing);
        } else {
          up = closest / closestR;
          airMass = 2.0 * grazing * exp((uRadius - closestR) / uScaleHeight);
        }

        float opacity = 1.0 - exp(-uOpticalDepth * airMass);
        float sunHeight = dot(up, sun);
        // Air stays lit a little past the day-night line because it stands above the ground.
        float reach = 2.0 * sqrt(2.0 * uScaleHeight / uRadius);
        float daylight = smoothstep(-reach, 0.45, sunHeight);
        vec3 color = mix(uTwilightColor, uDayColor, smoothstep(-0.05, 0.4, sunHeight));
        if (closestR >= uRadius) {
          color = mix(uEdgeColor, color, opacity);
        }
        // Dust and haze throw light forward, so the edge brightens when the sun is behind the planet.
        float forward = pow(max(dot(ray, sun), 0.0), 6.0);

        fragColor = vec4(color * (1.0 + uForward * forward), 1.0) * opacity * daylight;
        ${DepthManager.getLogDepthFragCode()}
      }
    `,
    vert: glsl`
      uniform vec3 uPole;
      uniform float uStretch;
      uniform vec3 sunPos;
      out vec3 v_shell;
      out vec3 v_camera;
      out vec3 v_sun;

      // Stretches along the pole so a flattened planet becomes a sphere of its equatorial radius.
      vec3 toSphere(vec3 v) {
        return v + uPole * dot(v, uPole) * uStretch;
      }

      void main(void) {
        vec3 fromCenter = mat3(modelViewMatrix) * position;
        vec3 center = modelViewMatrix[3].xyz + worldOffset;
        vec4 worldPosition = vec4(fromCenter + center, 1.0);
        v_shell = toSphere(fromCenter);
        v_camera = toSphere(vec3(cameraPosition) - center);
        v_sun = toSphere(normalize(sunPos));
        gl_Position = projectionMatrix * worldPosition;
        ${DepthManager.getLogDepthVertCode()}
      }
    `,
  };
}
