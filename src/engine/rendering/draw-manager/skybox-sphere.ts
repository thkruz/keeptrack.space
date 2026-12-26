import type { EngineSettings } from '@app/engine/core/engine-settings';
import { settingsManager } from '@app/engine/core/engine-settings';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { t7e } from '@app/engine/locales/keys';
import { GlUtils } from '@app/engine/rendering/gl-utils';
import { GLSL3 } from '@app/engine/rendering/material';
import { Mesh } from '@app/engine/rendering/mesh';
import { ShaderMaterial } from '@app/engine/rendering/shader-material';
import { SphereGeometry } from '@app/engine/rendering/sphere-geometry';
import { glsl } from '@app/engine/utils/development/formatter';
import { errorManagerInstance } from '@app/engine/utils/errorManager';
import { mat3, mat4 } from 'gl-matrix';
import { DepthManager } from '../depth-manager';
import { getSceneryLayer } from '../three/scenery';
/* eslint-disable no-useless-escape */
/* eslint-disable camelcase */

export enum MilkyWayTextureQuality {
  OFF = 'off',
  LOW = '1k',
  MEDIUM = '4k',
  HIGH = '8k',
  ULTRA = '16k',
}

export interface SkyBackgroundContext {
  gl: WebGL2RenderingContext;
  /** Projection times camera, column-major. */
  projectionCameraMatrix: ArrayLike<number>;
  /** Where the background is drawn; null is the canvas. */
  framebuffer: WebGLFramebuffer | null;
  /** True for a pane other than the main view. */
  isSecondaryPass: boolean;
}

/** Draws the Milky Way in place of the skybox pictures. */
export interface SkyBackgroundHook {
  /** True when the hook gives the detail of the chosen quality, so the largest pictures are not downloaded. */
  hasDetailFor: () => boolean;
  /** Draws the background; false leaves it to the picture. */
  draw: (context: SkyBackgroundContext) => boolean;
}

export class SkyBoxSphere {
  /** Set before the scene is loaded, or at any time after. */
  static backgroundHook: SkyBackgroundHook | null = null;

  private readonly DRAW_RADIUS = 3.5e10; // 10 billion km
  private readonly NUM_HEIGHT_SEGS = 16;
  private readonly NUM_WIDTH_SEGS = 16;

  private gl_: WebGL2RenderingContext;
  private isTexturesReady_: boolean;
  private isReadyGraySkybox_ = false;
  private mvMatrix_ = mat4.create();
  private nMatrix_ = mat3.create();
  private settings_: EngineSettings;
  private textureGraySkybox_: WebGLTexture;
  mesh: Mesh;
  private isLoaded_ = false;
  DEFAULT_RESOLUTION = MilkyWayTextureQuality.MEDIUM;
  MILKYWAY_SRC_BASE = 'skybox';
  textureMilkyWay: Record<MilkyWayTextureQuality, WebGLTexture> = {
    [MilkyWayTextureQuality.OFF]: <WebGLTexture>(<unknown>null),
    [MilkyWayTextureQuality.LOW]: <WebGLTexture>(<unknown>null),
    [MilkyWayTextureQuality.MEDIUM]: <WebGLTexture>(<unknown>null),
    [MilkyWayTextureQuality.HIGH]: <WebGLTexture>(<unknown>null),
    [MilkyWayTextureQuality.ULTRA]: <WebGLTexture>(<unknown>null),
  };

  static getSrcGraySkybox(settings: EngineSettings): string {
    if (!settings.installDirectory) {
      throw new Error('installDirectory is not defined');
    }

    const src = `${settings.installDirectory}textures/skybox1k-gray.jpg`;

    return src;
  }

  private getSrc_(base: string, resolution: string | undefined, extension = 'jpg'): string {
    if (!settingsManager.installDirectory) {
      throw new Error('settingsManager.installDirectory is undefined');
    }

    return `${settingsManager.installDirectory}textures/${base}${resolution ?? this.DEFAULT_RESOLUTION}.${extension}`;
  }

  /** The picture used for the chosen quality: at most the default one while a hook draws the detail. */
  static pictureQuality(chosen: MilkyWayTextureQuality): MilkyWayTextureQuality {
    const isLarge = chosen === MilkyWayTextureQuality.HIGH || chosen === MilkyWayTextureQuality.ULTRA;

    return isLarge && SkyBoxSphere.backgroundHook?.hasDetailFor() ? MilkyWayTextureQuality.MEDIUM : chosen;
  }

  render(tgtBuffer = null as WebGLFramebuffer | null): void {
    if (!this.isLoaded_) {
      return;
    }
    if (settingsManager.isDisableSkybox) {
      return;
    }

    // Make sure there is something to draw
    if (!this.settings_.isDrawMilkyWay) {
      return;
    }

    const gl = this.gl_;

    if (
      SkyBoxSphere.backgroundHook?.draw({
        gl,
        projectionCameraMatrix: ServiceLocator.getRenderer().projectionCameraMatrix,
        framebuffer: tgtBuffer,
        isSecondaryPass: ServiceLocator.getViewportManager()?.isSecondaryRenderPass() ?? false,
      })
    ) {
      return;
    }

    // Only the picture needs its texture.
    if (!this.isTexturesReady_ || this.drawWithThree_()) {
      return;
    }

    this.mesh.program.use();
    if (tgtBuffer) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, tgtBuffer);
    }

    this.setUniforms_(gl);

    gl.bindVertexArray(this.mesh.geometry.vao);
    gl.blendFunc(gl.ONE_MINUS_SRC_COLOR, gl.ONE_MINUS_SRC_COLOR);
    gl.enable(gl.BLEND);
    gl.disable(gl.DEPTH_TEST);

    gl.drawElements(gl.TRIANGLES, this.mesh.geometry.indexLength, gl.UNSIGNED_SHORT, 0);

    gl.enable(gl.DEPTH_TEST);
    gl.disable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.bindVertexArray(null);
  }

  private drawWithThree_(): boolean {
    const { sceneryShape: shape } = this.mesh.geometry;
    const source = this.textureMilkyWay[this.loadedPicture_()];

    if (!shape || !source) {
      return false;
    }

    return getSceneryLayer()?.add({ owner: this, kind: 'sky', shape, offset: ServiceLocator.getMainCamera().getCamPos(), values: {}, pictures: { map: { source } } }) ?? false;
  }

  private setUniforms_(gl: WebGL2RenderingContext) {
    gl.uniformMatrix3fv(this.mesh.material.uniforms.normalMatrix, false, this.nMatrix_);
    gl.uniformMatrix4fv(this.mesh.material.uniforms.modelViewMatrix, false, this.mvMatrix_);
    gl.uniformMatrix4fv(this.mesh.material.uniforms.projectionMatrix, false, ServiceLocator.getRenderer().projectionCameraMatrix);
    gl.uniform3fv(this.mesh.material.uniforms.worldOffset, ServiceLocator.getMainCamera().getCamPos());

    if (!this.settings_.isDrawMilkyWay) {
      gl.uniform1i(this.mesh.material.uniforms.u_texMilkyWay, 0);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.textureGraySkybox_);
      gl.uniform1f(this.mesh.material.uniforms.u_fMilkyWay, 2);
    } else {
      // Bind the milky-way texture once, to unit 0. This previously bound the same
      // texture to units 0, 1 AND 2 while re-setting u_texMilkyWay each time, so only
      // the last unit (2) was ever sampled — two texture binds the single-sampler
      // shader never reads.
      gl.uniform1i(this.mesh.material.uniforms.u_texMilkyWay, 0);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.textureMilkyWay[this.loadedPicture_()]);

      // Brightness compensates for the additive ONE_MINUS_SRC_COLOR blend.
      gl.uniform1f(this.mesh.material.uniforms.u_fMilkyWay, 2);
    }
  }

  /** The wanted picture, or any other one that is here: the hook may have come or gone since the pictures were loaded. */
  private loadedPicture_(): MilkyWayTextureQuality {
    const chosen = settingsManager.milkyWayTextureQuality;
    const wanted = SkyBoxSphere.pictureQuality(chosen);

    if (chosen === MilkyWayTextureQuality.OFF) {
      return chosen;
    }

    return [wanted, chosen, ...Object.values(MilkyWayTextureQuality)].find((quality) => this.textureMilkyWay[quality]) ?? wanted;
  }

  init(gl: WebGL2RenderingContext): void {
    this.gl_ = gl;
    this.settings_ = settingsManager;

    const geometry = new SphereGeometry(gl, {
      radius: this.DRAW_RADIUS,
      widthSegments: this.NUM_WIDTH_SEGS,
      heightSegments: this.NUM_HEIGHT_SEGS,
    });

    this.initTextures_();
    const material = new ShaderMaterial(gl, {
      uniforms: {
        u_texMilkyWay: null as unknown as WebGLUniformLocation,
        u_fMilkyWay: null as unknown as WebGLUniformLocation,
      },
      vertexShader: this.shaders_.vert,
      fragmentShader: this.shaders_.frag,
      glslVersion: GLSL3,
    });

    this.mesh = new Mesh(gl, geometry, material, {
      name: 'skybox',
      precision: 'highp',
      disabledUniforms: {
        modelMatrix: true,
        normalMatrix: true,
        viewMatrix: true,
        cameraPosition: true,
      },
    });
    this.mesh.geometry.initVao(this.mesh.program);

    this.isLoaded_ = true;
  }

  update(): void {
    // The sphere's texture coordinates already put right ascension 0h, the middle of the picture, on the x axis.
    this.mvMatrix_ = mat4.create();
    mat3.normalFromMat4(this.nMatrix_, this.mvMatrix_);
  }

  private initTextures_(): void {
    const sm = this.settings_;

    sm.milkyWayTextureQuality ??= this.DEFAULT_RESOLUTION;

    const picture = SkyBoxSphere.pictureQuality(sm.milkyWayTextureQuality);

    if (sm.isDrawMilkyWay && !this.textureMilkyWay[picture] && picture !== MilkyWayTextureQuality.OFF) {
      const milkyWayUrl = `${this.getSrc_(this.MILKYWAY_SRC_BASE, picture, 'jpg')}`;

      GlUtils.initTexture(this.gl_, milkyWayUrl)
        .then((texture) => {
          this.textureMilkyWay[picture] = texture;
          this.isTexturesReady_ = true;
        })
        .catch((err) => {
          errorManagerInstance.warn(t7e('errorMsgs.Rendering.textureLoadFailed').replace('{url}', milkyWayUrl), err);
        });
    }
    if (sm.isGraySkybox && !this.isReadyGraySkybox_) {
      const graySkyboxUrl = SkyBoxSphere.getSrcGraySkybox(sm);

      GlUtils.initTexture(this.gl_, graySkyboxUrl)
        .then((texture) => {
          this.textureGraySkybox_ = texture;
          this.isReadyGraySkybox_ = true;
          this.isTexturesReady_ = true;
        })
        .catch((err) => {
          errorManagerInstance.warn(t7e('errorMsgs.Rendering.textureLoadFailed').replace('{url}', graySkyboxUrl), err);
        });
    }
  }

  /**
   * Custom shaders
   *
   * Keep this at the bottom of the file for glsl color coding
   */
  private shaders_ = {
    frag: glsl`
        uniform sampler2D u_texMilkyWay;

        uniform float u_fMilkyWay;

        in vec2 v_texcoord;
        in float v_dist;

        out vec4 fragColor;

        void main(void) {
            // Don't draw the front of the sphere
            if (v_dist < 1.0) {
              discard;
            }

            fragColor = texture(u_texMilkyWay, v_texcoord) * u_fMilkyWay * 0.1;
        }
        `,
    vert: glsl`
        out vec2 v_texcoord;
        out float v_dist;

        void main(void) {
            vec4 worldPosition = modelViewMatrix * vec4(position, 1.0);
            worldPosition.xyz += worldOffset;
            gl_Position = projectionMatrix * worldPosition;

            // This lets us figure out which verticies are on the back half
            v_dist = distance(worldPosition.xyz,vec3(0.0,0.0,0.0));

            v_texcoord = uv;
            v_texcoord.x = 1.0 - v_texcoord.x;

            ${DepthManager.getLogDepthVertCode()}
      }
        `,
  };
}
