import type { EngineSettings } from '@app/engine/core/engine-settings';
import { settingsManager } from '@app/engine/core/engine-settings';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { t7e } from '@app/engine/locales/keys';
import type { GraphicsDevice } from '@app/engine/rendering/graphics-device';
import { StaticImages } from '@app/engine/rendering/three/static-images';
import { errorManagerInstance } from '@app/engine/utils/errorManager';
import type { Texture } from 'three/webgpu';
import { getSceneryLayer } from '../three/scenery';
import { skySphere } from './sky-sphere';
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
  drawingBufferWidth: number;
  drawingBufferHeight: number;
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

  private readonly shape_ = skySphere(3.5e10, 16);

  private graphics_: GraphicsDevice;
  private isTexturesReady_: boolean;
  private settings_: EngineSettings;
  private textureGraySkybox_: Texture;
  private isLoaded_ = false;
  DEFAULT_RESOLUTION = MilkyWayTextureQuality.MEDIUM;
  MILKYWAY_SRC_BASE = 'skybox';
  textureMilkyWay: Record<MilkyWayTextureQuality, Texture> = {
    [MilkyWayTextureQuality.OFF]: <Texture>(<unknown>null),
    [MilkyWayTextureQuality.LOW]: <Texture>(<unknown>null),
    [MilkyWayTextureQuality.MEDIUM]: <Texture>(<unknown>null),
    [MilkyWayTextureQuality.HIGH]: <Texture>(<unknown>null),
    [MilkyWayTextureQuality.ULTRA]: <Texture>(<unknown>null),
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

    const { drawingBufferWidth, drawingBufferHeight } = this.graphics_;

    if (
      SkyBoxSphere.backgroundHook?.draw({
        drawingBufferWidth,
        drawingBufferHeight,
        projectionCameraMatrix: ServiceLocator.getRenderer().projectionCameraMatrix,
        framebuffer: tgtBuffer,
        isSecondaryPass: ServiceLocator.getViewportManager()?.isSecondaryRenderPass() ?? false,
      })
    ) {
      return;
    }

    if (!this.isTexturesReady_) return;
    const shape = this.shape_;
    const source = this.textureMilkyWay[this.loadedPicture_()];

    if (source) {
      getSceneryLayer()?.add({ owner: this, kind: 'sky', shape, offset: ServiceLocator.getMainCamera().getCamPos(), values: {}, pictures: { map: { source } } });
    }
  }

  private loadedPicture_(): MilkyWayTextureQuality {
    const chosen = settingsManager.milkyWayTextureQuality;
    const wanted = SkyBoxSphere.pictureQuality(chosen);

    if (chosen === MilkyWayTextureQuality.OFF) {
      return chosen;
    }

    return [wanted, chosen, ...Object.values(MilkyWayTextureQuality)].find((quality) => this.textureMilkyWay[quality]) ?? wanted;
  }

  init(graphics: GraphicsDevice): void {
    this.graphics_ = graphics;
    this.settings_ = settingsManager;

    this.initTextures_();
    this.isLoaded_ = true;
  }

  reload(): void {
    if (this.graphics_) {
      this.init(this.graphics_);
    }
  }

  private initTextures_(): void {
    const sm = this.settings_;

    sm.milkyWayTextureQuality ??= this.DEFAULT_RESOLUTION;

    const picture = SkyBoxSphere.pictureQuality(sm.milkyWayTextureQuality);

    if (sm.isDrawMilkyWay && !this.textureMilkyWay[picture] && picture !== MilkyWayTextureQuality.OFF) {
      const milkyWayUrl = `${this.getSrc_(this.MILKYWAY_SRC_BASE, picture, 'jpg')}`;

      StaticImages.load(this.graphics_, milkyWayUrl)
        .then((texture) => {
          this.textureMilkyWay[picture] = texture;
          this.isTexturesReady_ = true;
        })
        .catch((err) => {
          errorManagerInstance.warn(t7e('errorMsgs.Rendering.textureLoadFailed').replace('{url}', milkyWayUrl), err);
        });
    }
    if (sm.isGraySkybox && !this.textureGraySkybox_) {
      const graySkyboxUrl = SkyBoxSphere.getSrcGraySkybox(sm);

      StaticImages.load(this.graphics_, graySkyboxUrl)
        .then((texture) => {
          this.textureGraySkybox_ = texture;
          this.isTexturesReady_ = true;
        })
        .catch((err) => {
          errorManagerInstance.warn(t7e('errorMsgs.Rendering.textureLoadFailed').replace('{url}', graySkyboxUrl), err);
        });
    }
  }
}
