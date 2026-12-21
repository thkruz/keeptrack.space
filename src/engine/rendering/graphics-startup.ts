import type { EngineSettings } from '../core/engine-settings';
import { EarthCloudTextureQuality, EarthDayTextureQuality, EarthNightTextureQuality } from './draw-manager/earth-quality-enums';

const recoveryKey = 'kt-low-graphics';

export function rememberLowGraphics(enabled: boolean): void {
  try {
    if (enabled) {
      sessionStorage.setItem(recoveryKey, '1');
    } else {
      sessionStorage.removeItem(recoveryKey);
    }
  } catch {
    // The recovery URL also works with storage disabled.
  }
}

export function lowGraphicsRequested(): boolean {
  const param = new URLSearchParams(window.location.search).get('lowperf');

  if (param !== null) {
    if (param === '0') {
      rememberLowGraphics(false);
    }

    return param !== '0';
  }
  try {
    return sessionStorage.getItem(recoveryKey) === '1';
  } catch {
    return false;
  }
}

export function recoveryUrl(): string {
  const url = new URL(window.location.href);

  url.searchParams.set('lowperf', '1');

  return url.href;
}

const profiles = new WeakMap<WebGL2RenderingContext, GraphicsStartup>();

// Limit decoded image uploads independently of the drawing buffer. MAX_TEXTURE_SIZE
// is a dimension limit, never an estimate of available GPU memory.
export class GraphicsStartup {
  private tail_ = Promise.resolve();
  readonly maxImageSize: number;
  readonly maxBufferSize: number;
  readonly lowGraphics: boolean;
  lastUpload = 'initialization';

  constructor(gl: WebGL2RenderingContext, settings: EngineSettings) {
    const texture = Number(gl.getParameter(gl.MAX_TEXTURE_SIZE)) || Infinity;
    const renderbuffer = Number(gl.getParameter(gl.MAX_RENDERBUFFER_SIZE)) || Infinity;

    this.maxBufferSize = Math.min(texture, renderbuffer);
    this.lowGraphics = lowGraphicsRequested() || texture < 2048;
    const preferredSize = settings.isMobileModeEnabled ? 2048 : texture;

    this.maxImageSize = Math.min(texture, this.lowGraphics ? 1024 : preferredSize);
    if (this.lowGraphics) {
      settings.earthDayTextureQuality = EarthDayTextureQuality.POTATO;
      settings.earthNightTextureQuality = EarthNightTextureQuality.POTATO;
      settings.earthCloudTextureQuality = EarthCloudTextureQuality.POTATO;
      settings.isDrawMilkyWay = false;
      settings.noMeshManager = true;
      settings.isDrawLess = true;
      settings.canvasPixelRatio = 1;
    } else if (this.maxImageSize < 4096) {
      // Only reduce high defaults. Preserve disabled channels and lower user choices.
      if (settings.earthDayTextureQuality === EarthDayTextureQuality.HIGH) {
        settings.earthDayTextureQuality = EarthDayTextureQuality.MEDIUM;
      }
      if (settings.earthNightTextureQuality === EarthNightTextureQuality.HIGH) {
        settings.earthNightTextureQuality = EarthNightTextureQuality.MEDIUM;
      }
      if (settings.earthCloudTextureQuality === EarthCloudTextureQuality.HIGH) {
        settings.earthCloudTextureQuality = EarthCloudTextureQuality.LOW;
      }
    }
    profiles.set(gl, this);
  }

  static forContext(gl: WebGL2RenderingContext): GraphicsStartup | undefined {
    return profiles.get(gl);
  }

  // At most one large RGBA upload (including its mipmaps) per animation frame.
  async prepare(image: ImageBitmap): Promise<ImageBitmap> {
    const scale = this.maxImageSize / Math.max(image.width, image.height);
    let bitmap = image;

    if (scale < 1) {
      bitmap = await createImageBitmap(image, {
        resizeWidth: Math.max(1, Math.floor(image.width * scale)),
        resizeHeight: Math.max(1, Math.floor(image.height * scale)),
      });
      image.close();
    }
    const bytes = bitmap.width * bitmap.height * 4;

    if (bytes >= 4 * 1024 * 1024) {
      this.tail_ = this.tail_.then(
        () =>
          new Promise<void>((resolve) => {
            requestAnimationFrame(() => resolve());
          })
      );
      await this.tail_;
    }
    this.lastUpload = `${bitmap.width}x${bitmap.height} (${bytes} bytes)`;

    return bitmap;
  }
}
