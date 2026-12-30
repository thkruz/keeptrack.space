import type { GraphicsDevice } from '@app/engine/rendering/graphics-device';
import * as THREE from 'three/webgpu';
import { errorManagerInstance } from '../../utils/errorManager';
import { GraphicsStartup } from '../graphics-startup';
import { getInjectedFailure, updateTextureStatus } from '../texture-load-registry';

/** Retry policy for transient texture-fetch failures. */
const TEXTURE_RETRY_MAX_ATTEMPTS = 3;
const TEXTURE_RETRY_BACKOFFS_MS = [500, 1500];
const TEXTURE_RETRY_AFTER_CAP_MS = 5000;

export interface InitTextureOptions {
  /** Largest side to upload, in place of the device's normal limit (see GraphicsStartup). */
  maxImageSize?: number;
  /** Ask the GPU whether it had memory for the texture, and fail the load when it had not. Waits for the GPU once. */
  isMemoryChecked?: boolean;
}

/** One answer for several readers: the body of a response can only be read once. */
interface TextureAnswer {
  readonly resp: Response;
  readonly blob: () => Promise<Blob>;
}

type UploadRenderer = Pick<THREE.WebGPURenderer, 'initTexture' | 'getMaxAnisotropy' | 'backend' | 'resetState'>;
interface Host {
  renderer: UploadRenderer;
  device?: GPUDevice;
}
const hosts = new WeakMap<GraphicsDevice, Host>();

/** Static images are uploaded before publication, so decoded bitmaps can be closed immediately. */
export class StaticImages {
  static attach(graphics: GraphicsDevice, renderer: UploadRenderer, device?: GPUDevice): void {
    hosts.set(graphics, { renderer, device });
  }

  static anisotropy(graphics: GraphicsDevice): number {
    return Math.max(1, hosts.get(graphics)?.renderer.getMaxAnisotropy() ?? 1);
  }

  /** Use the same orientation and filtering for decoded bitmaps and material images. */
  static configure(graphics: GraphicsDevice, texture: THREE.Texture, image: ImageBitmap | HTMLImageElement): void {
    const width = 'naturalWidth' in image ? image.naturalWidth || image.width : image.width;
    const height = 'naturalHeight' in image ? image.naturalHeight || image.height : image.height;
    const pot = THREE.MathUtils.isPowerOfTwo(width) && THREE.MathUtils.isPowerOfTwo(height);
    texture.image = image;
    texture.flipY = false;
    texture.generateMipmaps = pot;
    texture.minFilter = pot ? THREE.LinearMipmapLinearFilter : THREE.LinearFilter;
    texture.magFilter = THREE.LinearFilter;
    texture.userData.pixelWidth = width;
    texture.wrapS = texture.wrapT = pot ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
    texture.anisotropy = pot ? StaticImages.anisotropy(graphics) : 1;
    texture.needsUpdate = true;
  }

  /** Eager upload for model pictures whose decoded sources are released immediately. */
  static initialize(graphics: GraphicsDevice, texture: THREE.Texture): void {
    const host = hosts.get(graphics);
    if (!host || graphics.isLost) {
      throw new Error('Three.js renderer unavailable');
    }
    host.renderer.initTexture(texture);
  }

  private static async upload_(graphics: GraphicsDevice, bitmap: ImageBitmap, checkMemory: boolean): Promise<THREE.Texture> {
    const device = hosts.get(graphics)?.device;
    const texture = new THREE.Texture(bitmap);
    StaticImages.configure(graphics, texture, bitmap);
    try {
      if (checkMemory) {
        device?.pushErrorScope('out-of-memory');
      }
      let memory: Promise<GPUError | null> | undefined;
      try {
        StaticImages.initialize(graphics, texture);
      } finally {
        if (checkMemory) {
          memory = device?.popErrorScope();
        }
      }
      if (checkMemory && (device ? await memory : graphics.consumeOutOfMemory())) {
        throw new Error('out of graphics memory');
      }
      return texture;
    } catch (error) {
      texture.dispose();
      throw error;
    }
  }

  /**
   * Init a texture and load an image.
   *
   * Retries transient failures (5xx, 408, 429, network errors) up to TEXTURE_RETRY_MAX_ATTEMPTS - 1
   * times with exponential backoff. Other 4xx and AbortError fail immediately. Honors Retry-After,
   * capped at TEXTURE_RETRY_AFTER_CAP_MS.
   */
  static async load(graphics: GraphicsDevice, url: string, options: InitTextureOptions = {}): Promise<THREE.Texture> {
    updateTextureStatus(url, { state: 'loading', attempts: 0, lastError: undefined });

    let attempts = 0;
    let lastErr: Error | null = null;
    let resp: Response | null = null;
    let blob: Blob | null = null;
    /*
     * Which step was in flight when it went wrong. `fetch` and `body` both surface as a bare
     * TypeError("Failed to fetch"), and decode failures read similarly, so without this the
     * failure message cannot distinguish "never connected" from "connected, body died" from
     * "got the bytes, could not decode them" - which is the difference between a network
     * problem, a truncated transfer, and an out-of-memory image.
     */
    let imgBitmap: ImageBitmap | undefined;
    let stage: 'upload' | 'fetch' | 'body' | 'decode' | 'img-fallback' = 'fetch';

    try {
      while (attempts < TEXTURE_RETRY_MAX_ATTEMPTS) {
        attempts += 1;
        resp = null;
        stage = 'fetch';
        try {
          // biome-ignore lint/performance/noAwaitInLoops: retry with backoff requires sequential awaits
          const answer = await StaticImages.fetchShared_(url, attempts > 1);

          resp = answer.resp;
          if (resp.ok) {
            stage = 'body';
            /*
             * Read the body INSIDE the retry loop. A connection dropped mid-transfer, or a
             * truncated entry already sitting in the HTTP cache, rejects here rather than at
             * fetch() - and when this lived below the loop that was fatal on the first try,
             * so a large texture could fail permanently ("Failed to fetch") with no recovery.
             */
            blob = await answer.blob();
            break;
          }

          lastErr = new Error(`Failed to fetch image: ${url} (${resp.status})`);

          // 4xx: don't retry, the asset isn't going to magically appear. 408 and 429 ask for a retry.
          if (resp.status >= 400 && resp.status < 500 && resp.status !== 408 && resp.status !== 429) {
            break;
          }
        } catch (err) {
          if (err instanceof DOMException && err.name === 'AbortError') {
            throw err;
          }
          if (err instanceof Error && err.name === 'AbortError') {
            throw err;
          }
          // TypeError is the canonical network-failure shape from fetch
          if (!(err instanceof TypeError)) {
            throw err;
          }
          lastErr = err;
          resp = null;
        }

        if (attempts < TEXTURE_RETRY_MAX_ATTEMPTS) {
          const retryAfterMs = StaticImages.parseRetryAfterMs_(resp);
          const delayMs =
            retryAfterMs !== null
              ? Math.min(retryAfterMs, TEXTURE_RETRY_AFTER_CAP_MS)
              : (TEXTURE_RETRY_BACKOFFS_MS[attempts - 1] ?? TEXTURE_RETRY_BACKOFFS_MS[TEXTURE_RETRY_BACKOFFS_MS.length - 1]);

          errorManagerInstance.debug(`Static image retry ${attempts}/${TEXTURE_RETRY_MAX_ATTEMPTS - 1} for ${url} in ${delayMs}ms (${lastErr?.message ?? 'unknown'})`);
          updateTextureStatus(url, { state: 'retrying', attempts, lastError: lastErr?.message });
          await new Promise<void>((resolve) => {
            setTimeout(resolve, delayMs);
          });
        }
      }

      if (blob) {
        stage = 'decode';
        imgBitmap = await createImageBitmap(blob, { premultiplyAlpha: 'none', imageOrientation: 'none' });
      } else {
        /*
         * Every fetch attempt failed, so try the element loader before giving up. MEASURED on
         * a user's browser: same-origin responses over ~12 MB rejected at the body read on
         * every attempt (12.5/15/17.8 MB all failed in <60 ms, everything under 1.5 MB was
         * fine) while an <img> pointed at the identical URL decoded it in full. The element
         * path never materializes the body as a JS Blob, so it survives whatever refuses it.
         */
        stage = 'img-fallback';
        imgBitmap = await StaticImages.loadViaImageElement_(url).catch(() => {
          throw lastErr ?? new Error(`Failed to fetch image: ${url}`);
        });
      }

      stage = 'upload';
      const startup = GraphicsStartup.forDevice(graphics);

      if (startup) {
        imgBitmap = await startup.prepare(imgBitmap, options.maxImageSize);
      }
      const texture = await StaticImages.upload_(graphics, imgBitmap, options.isMemoryChecked ?? false);
      updateTextureStatus(url, { state: 'loaded', attempts, lastError: undefined });

      return texture;
    } catch (err) {
      const cause = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
      const wrapped = new Error(`Failed to load image: ${url} [${stage} stage, ${attempts} attempt(s)] - ${cause}`);

      updateTextureStatus(url, { state: 'failed', attempts: Math.max(attempts, 1), lastError: wrapped.message });
      throw wrapped;
    } finally {
      imgBitmap?.close?.();
    }
  }

  /** Give up on the element fallback after this long so a silent <img> can't stall a boot. */
  private static readonly IMG_FALLBACK_TIMEOUT_MS = 30000;

  /**
   * Loads a texture through an `HTMLImageElement` instead of fetch + blob, then hands the
   * decoded element to `createImageBitmap` so the caller's upload path is unchanged.
   *
   * This exists because the two routes are not equivalent in practice: an `<img>` is decoded
   * by the browser internally and never exposes the body to script, so it keeps working in
   * situations where reading the same response into a Blob is refused. `crossOrigin` is set
   * because the GPU upload requires an origin-clean image.
   */
  private static loadViaImageElement_(url: string): Promise<ImageBitmap> {
    return new Promise<HTMLImageElement>((resolve, reject) => {
      const img = new Image();
      const timer = setTimeout(() => {
        img.src = '';
        reject(new Error(`<img> load timed out for ${url}`));
      }, StaticImages.IMG_FALLBACK_TIMEOUT_MS);

      img.crossOrigin = 'anonymous';
      img.onload = () => {
        clearTimeout(timer);
        resolve(img);
      };
      img.onerror = () => {
        clearTimeout(timer);
        reject(new Error(`<img> load failed for ${url}`));
      };
      img.src = url;
    }).then((img) => createImageBitmap(img, { premultiplyAlpha: 'none', imageOrientation: 'none' }));
  }

  /** Requests under way. Several bodies use the same picture at the start (four small worlds share Makemake's). */
  private static readonly underWay_ = new Map<string, Promise<TextureAnswer>>();

  /** Fetches a picture once for everybody who asks while it is on its way. A retry always gets its own request. */
  private static fetchShared_(url: string, isRetry: boolean): Promise<TextureAnswer> {
    const known = isRetry ? undefined : StaticImages.underWay_.get(url);

    if (known) {
      return known;
    }
    const done = () => {
      if (StaticImages.underWay_.get(url) === answer) {
        StaticImages.underWay_.delete(url);
      }
    };
    const answer = StaticImages.fetchTexture_(url, isRetry).then((resp): TextureAnswer => {
      let body: Promise<Blob> | undefined;

      if (!resp.ok) {
        done();
      }

      return {
        resp,
        blob: () => {
          body ??= resp.blob().finally(done);

          return body;
        },
      };
    });

    if (!isRetry) {
      StaticImages.underWay_.set(url, answer);
      answer.catch(done);
    }

    return answer;
  }

  /**
   * Internal fetch hook that respects the dev-only failure-injection rules from
   * texture-load-registry. In production this just forwards to global fetch.
   *
   * @param isRetry Retries re-request with `cache: 'reload'`. A texture that fails
   *   repeatedly rather than transiently is usually a truncated or corrupt entry in the
   *   browser's HTTP cache (a dev server rewriting `dist/` mid-transfer poisons the profile
   *   for every later load, and that survives a hard reload). Retrying through the cache
   *   would just re-read the same bad bytes, so the retry has to go to the network.
   */
  private static fetchTexture_(url: string, isRetry = false): Promise<Response> {
    const injected = getInjectedFailure(url);

    if (injected) {
      if (injected.status === 'network') {
        return Promise.reject(new TypeError(`Synthetic network failure for ${url}`));
      }

      return Promise.resolve(new Response(`Synthetic failure for ${url}`, { status: injected.status, statusText: 'Synthetic Failure' }));
    }

    return isRetry ? fetch(url, { cache: 'reload' }) : fetch(url);
  }

  /** Parse Retry-After header (delta-seconds or HTTP-date) to milliseconds, or null if absent/invalid. */
  private static parseRetryAfterMs_(resp: Response | null): number | null {
    if (!resp) {
      return null;
    }
    const raw = resp.headers.get('Retry-After');

    if (!raw) {
      return null;
    }
    const seconds = Number.parseFloat(raw);

    if (Number.isFinite(seconds)) {
      // A numeric header is delta-seconds only; out-of-range values must not reach the date branch
      return seconds >= 0 ? seconds * 1000 : null;
    }
    const date = Date.parse(raw);

    if (!Number.isNaN(date)) {
      const delta = date - Date.now();

      return delta > 0 ? delta : 0;
    }

    return null;
  }
}
