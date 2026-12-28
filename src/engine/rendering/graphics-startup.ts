import { graphicsFor } from '@app/engine/rendering/graphics-device';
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

const highResKey = 'kt-high-res-earth';
/** Whether this page uses the high resolution Earth; null until the phone setup has asked. */
let highResEarth: boolean | null = null;

const readHighResState = (): string | null => {
  try {
    return sessionStorage.getItem(highResKey);
  } catch {
    return null;
  }
};

const writeHighResState = (state: 'running' | 'failed' | null): void => {
  try {
    if (state === null) {
      sessionStorage.removeItem(highResKey);
    } else {
      sessionStorage.setItem(highResKey, state);
    }
  } catch {
    // Without storage every load tries the high resolution Earth again.
  }
};

/** True while this page uses the high resolution Earth on a phone. */
export const isHighResEarthActive = (): boolean => highResEarth === true;

/** True when the next load in this tab is sure to use the low resolution maps; false when storage is blocked. */
export const isHighResEarthFailureSaved = (): boolean => readHighResState() === 'failed';

/** The high resolution Earth broke in this tab: later loads in it use the low resolution maps. */
export function rememberHighResEarthFailed(): void {
  writeHighResState('failed');
}

/**
 * Phones try the high resolution Earth and cloud tiles first. A phone that runs out of memory gives no error: it kills
 * the page and loads it again. So a marker stays in the tab while the page is on screen. If it is still there at the
 * next load, the page died with the high resolution Earth on, and this returns false (low resolution) for the tab.
 */
export function startHighResEarth(): boolean {
  if (highResEarth !== null) {
    return highResEarth;
  }
  highResEarth = !lowGraphicsRequested() && readHighResState() === null;
  if (!highResEarth) {
    if (readHighResState() !== null) {
      rememberHighResEarthFailed();
    }

    return false;
  }
  const mark = (isOnScreen: boolean): void => {
    if (readHighResState() !== 'failed') {
      writeHighResState(isOnScreen ? 'running' : null);
    }
  };

  mark(document.visibilityState !== 'hidden');
  document.addEventListener('visibilitychange', () => mark(document.visibilityState !== 'hidden'));
  window.addEventListener('pagehide', () => mark(false));
  window.addEventListener('pageshow', () => mark(document.visibilityState !== 'hidden'));

  return true;
}

const profiles = new WeakMap<WebGL2RenderingContext, GraphicsStartup>();

// Limit decoded image uploads independently of the drawing buffer. MAX_TEXTURE_SIZE
// is a dimension limit, never an estimate of available GPU memory.
export class GraphicsStartup {
  private tail_ = Promise.resolve();
  readonly maxImageSize: number;
  readonly maxBufferSize: number;
  readonly lowGraphics: boolean;
  /** Cloud map to try once the app runs, in place of the smaller one a phone starts with; null when there is none. */
  readonly cloudUpgrade: EarthCloudTextureQuality | null;
  lastUpload = 'initialization';

  constructor(gl: WebGL2RenderingContext, settings: EngineSettings) {
    const texture = graphicsFor(gl).maxTextureSize || Infinity;
    const renderbuffer = graphicsFor(gl).maxRenderbufferSize || Infinity;

    // The canvas setup runs again on every resize: keep the offer, and leave clouds that were upgraded alone.
    this.cloudUpgrade = profiles.get(gl)?.cloudUpgrade ?? null;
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
      if (settings.earthCloudTextureQuality === EarthCloudTextureQuality.HIGH && !this.cloudUpgrade) {
        if (isHighResEarthActive() && texture >= 4096) {
          this.cloudUpgrade = EarthCloudTextureQuality.HIGH;
        }
        settings.earthCloudTextureQuality = EarthCloudTextureQuality.LOW;
      }
    }
    profiles.set(gl, this);
  }

  static forContext(gl: WebGL2RenderingContext): GraphicsStartup | undefined {
    return profiles.get(gl);
  }

  // At most one large RGBA upload (including its mipmaps) per animation frame.
  async prepare(image: ImageBitmap, maxImageSize = this.maxImageSize): Promise<ImageBitmap> {
    const scale = maxImageSize / Math.max(image.width, image.height);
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
