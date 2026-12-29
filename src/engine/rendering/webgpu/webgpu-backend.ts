/** Chooses between WebGPU and WebGL2 and starts WebGPU. Anything missing or broken means WebGL2. */
import { blameGraphicsTrials } from '../graphics-trial';
import { isPageLeaving, WebGpuSession } from './webgpu-session';

export type RendererBackend = 'auto' | 'webgpu' | 'webgl2';

const FAILED_KEY = 'kt-webgpu-failed';

/** WebGPU broke in this tab: later loads in it use WebGL2. */
export const rememberWebGpuFailed = (): void => {
  try {
    sessionStorage.setItem(FAILED_KEY, '1');
  } catch {
    // Without storage the next load tries WebGPU again.
  }
};

const hasWebGpuFailed = (): boolean => {
  try {
    return sessionStorage.getItem(FAILED_KEY) === '1';
  } catch {
    return false;
  }
};

/** `?renderer=webgl2` or `?renderer=webgpu` in the address wins over the setting. */
const chosenBackend = (setting: RendererBackend): RendererBackend => {
  const param = new URLSearchParams(globalThis.location?.search ?? '').get('renderer');

  return param === 'webgpu' || param === 'webgl2' ? param : setting;
};

/**
 * Intel graphics from about 2013 (HD 4000) start WebGPU and then lose the device within seconds, once the cloud simulation
 * runs (keeptrack-space-pro#783). WebGL2 works on the same computers.
 */
const isUnstableAdapter = (info: GPUAdapterInfo | undefined): boolean => info?.vendor === 'intel' && info.architecture === 'gen-7';

export const isWebGpuWanted = (setting: RendererBackend): boolean => {
  const choice = chosenBackend(setting);

  if (choice === 'webgl2' || typeof navigator === 'undefined' || !navigator.gpu) {
    return false;
  }

  return choice === 'webgpu' || !hasWebGpuFailed();
};

const FEATURES = [
  'float32-filterable',
  'float32-blendable',
  'texture-compression-bc',
  'texture-compression-astc',
  'texture-compression-etc2',
  'timestamp-query',
  'rg11b10ufloat-renderable',
];

/**
 * Starts WebGPU on the canvas, or returns null. A canvas that has given out one kind of context never gives out another,
 * so nearly everything that can fail comes before `getContext`.
 * @param replaceCanvas called when WebGPU fails after that. The canvas is then of no use for WebGL2.
 * @param setting the renderer setting. With `auto`, graphics known to fail get WebGL2.
 */
export const createWebGpuSession = async (canvas: HTMLCanvasElement, replaceCanvas: () => void, setting: RendererBackend = 'auto'): Promise<WebGpuSession | null> => {
  let device: GPUDevice | null = null;
  let isClaimed = false;

  try {
    // Chromium on Windows ignores powerPreference and logs a warning about it. The platform names the real host; the user
    // agent may be a phone's (device emulation, "request mobile site").
    const adapterOptions: GPURequestAdapterOptions = navigator.platform.startsWith('Win') ? {} : { powerPreference: 'high-performance' };
    const adapter = await navigator.gpu.requestAdapter(adapterOptions);

    // A software adapter is slower than the browser's WebGL2.
    if (!adapter || adapter.info?.isFallbackAdapter) {
      return null;
    }
    if (chosenBackend(setting) !== 'webgpu' && isUnstableAdapter(adapter.info)) {
      return null;
    }
    const { limits } = adapter;
    device = await adapter.requestDevice({
      requiredFeatures: FEATURES.filter((f) => adapter.features.has(f)) as GPUFeatureName[],
      requiredLimits: {
        maxTextureDimension2D: limits.maxTextureDimension2D,
        maxTextureArrayLayers: limits.maxTextureArrayLayers,
        maxBufferSize: limits.maxBufferSize,
        maxStorageBufferBindingSize: limits.maxStorageBufferBindingSize,
      },
    });
    const context = canvas.getContext('webgpu') as GPUCanvasContext | null;

    if (!context) {
      device.destroy();

      return null;
    }
    isClaimed = true;
    const session = new WebGpuSession(canvas, context, device, adapter.info ?? null);
    void device.lost.then(() => {
      if (!isPageLeaving() && !blameGraphicsTrials()) {
        rememberWebGpuFailed();
      }
    });

    return session;
  } catch (error) {
    device?.destroy();
    if (isClaimed) {
      rememberWebGpuFailed();
      replaceCanvas();
    }
    // eslint-disable-next-line no-console
    console.warn('WebGPU could not start; using WebGL2', error);

    return null;
  }
};
