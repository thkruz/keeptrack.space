/** Chooses between WebGPU and WebGL2 and starts WebGPU. Anything missing or broken means WebGL2. */
import { errorManagerInstance } from '@app/engine/utils/errorManager';
import type { StageCompiler } from './glsl-translator';
import { WebGpuGlContext } from './webgpu-gl-context';

export type RendererBackend = 'auto' | 'webgpu' | 'webgl2';

const FAILED_KEY = 'kt-webgpu-failed';
const NAGA_FOLDER = 'wasm/naga-31.1.0/';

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
export const isWebGpuWanted = (setting: RendererBackend): boolean => {
  const param = new URLSearchParams(globalThis.location?.search ?? '').get('renderer');
  const choice = param === 'webgpu' || param === 'webgl2' ? param : setting;

  if (choice === 'webgl2' || typeof navigator === 'undefined' || !navigator.gpu) {
    return false;
  }

  return choice === 'webgpu' || !hasWebGpuFailed();
};

interface Naga {
  default: (options: { module_or_path: string }) => Promise<unknown>;
  parseGlsl: (source: string, options: { stage: string; defines: Record<string, string> }) => { free: () => void };
  validate: (module: object) => { free: () => void };
  writeWgsl: (module: object, info: object) => string;
}

/** Naga is the shader translator of the wgpu project, compiled to WebAssembly. Only WebGPU pages download it. */
const loadCompiler = async (installDirectory: string): Promise<StageCompiler> => {
  const folder = new URL(`${installDirectory}${NAGA_FOLDER}`, document.baseURI).href;
  const naga = (await import(/* webpackIgnore: true */ `${folder}naga.js`)) as Naga;

  await naga.default({ module_or_path: `${folder}naga_bg.wasm` });

  return (source, stage) => {
    const module = naga.parseGlsl(source, { stage, defines: {} });

    try {
      const info = naga.validate(module);

      try {
        return naga.writeWgsl(module, info);
      } finally {
        info.free();
      }
    } finally {
      module.free();
    }
  };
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
 * Starts WebGPU on the canvas, or returns null without touching the canvas. A canvas that has given out one kind of
 * context never gives out another, so everything that can fail comes before `getContext`.
 */
export const createWebGpuContext = async (canvas: HTMLCanvasElement, installDirectory: string): Promise<WebGL2RenderingContext | null> => {
  try {
    // Chromium on Windows ignores powerPreference and logs a warning about it. The platform names the real host; the user
    // agent may be a phone's (device emulation, "request mobile site").
    const adapterOptions: GPURequestAdapterOptions = navigator.platform.startsWith('Win') ? {} : { powerPreference: 'high-performance' };
    const [adapter, compile] = await Promise.all([navigator.gpu.requestAdapter(adapterOptions), loadCompiler(installDirectory)]);

    // A software adapter is slower than the browser's WebGL2.
    if (!adapter || adapter.info?.isFallbackAdapter) {
      return null;
    }
    const { limits } = adapter;
    const device = await adapter.requestDevice({
      requiredFeatures: FEATURES.filter((f) => adapter.features.has(f)) as GPUFeatureName[],
      requiredLimits: {
        maxTextureDimension2D: limits.maxTextureDimension2D,
        maxBufferSize: limits.maxBufferSize,
        maxStorageBufferBindingSize: limits.maxStorageBufferBindingSize,
      },
    });
    const context = canvas.getContext('webgpu') as GPUCanvasContext | null;

    if (!context) {
      device.destroy();

      return null;
    }
    void device.lost.then((info) => {
      if (info.reason !== 'destroyed') {
        rememberWebGpuFailed();
      }
    });

    return new WebGpuGlContext({
      canvas,
      device,
      context,
      compile,
      adapterInfo: adapter.info ?? null,
      canvasFormat: navigator.gpu.getPreferredCanvasFormat(),
      samples: 4,
    }) as unknown as WebGL2RenderingContext;
  } catch (error) {
    errorManagerInstance.debug(`WebGPU is not available, using WebGL2: ${error instanceof Error ? error.message : String(error)}`);

    return null;
  }
};
