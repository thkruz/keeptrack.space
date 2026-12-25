import { vi } from 'vitest';

/**
 * The smallest GPUDevice and GPUCanvasContext that WebGpuGlContext runs on in jsdom. Nothing is drawn: every texture copy
 * fills the destination buffer with the number of the copy (1, 2, 3...), so a test can tell which read it was given.
 */

export interface FakeGpu {
  device: GPUDevice;
  context: GPUCanvasContext;
  canvas: HTMLCanvasElement;
  /** Resolves `device.lost`. */
  lose: (reason: GPUDeviceLostReason) => void;
}

/** WebGPU flag constants that jsdom does not define. Call before making a context; `vi.unstubAllGlobals` removes them. */
export const stubGpuConstants = (): void => {
  const flags = new Proxy({}, { get: () => 1 });

  vi.stubGlobal('GPUBufferUsage', flags);
  vi.stubGlobal('GPUTextureUsage', flags);
  vi.stubGlobal('GPUMapMode', flags);
  vi.stubGlobal('GPUShaderStage', flags);
};

/** Runs the pending promise chains. Microtasks only, because timers may be faked. */
export const settle = async (): Promise<void> => {
  let chain = Promise.resolve();

  for (let i = 0; i < 20; i++) {
    chain = chain.then(() => undefined);
  }
  await chain;
};

export const createFakeGpu = (width = 8, height = 8): FakeGpu => {
  let copies = 0;
  let lose: FakeGpu['lose'] = () => undefined;
  const lost = new Promise<{ reason: GPUDeviceLostReason }>((resolve) => {
    lose = (reason) => resolve({ reason });
  });
  const createBuffer = ({ size }: { size: number }) => {
    const data = new ArrayBuffer(size);

    return { size, data, destroy: vi.fn(), mapAsync: () => Promise.resolve(), getMappedRange: () => data };
  };
  const createTexture = () => ({ createView: () => ({}), destroy: vi.fn() });
  const createCommandEncoder = () => ({
    beginRenderPass: () => ({ end: vi.fn(), setViewport: vi.fn(), setScissorRect: vi.fn(), setPipeline: vi.fn(), setBindGroup: vi.fn(), draw: vi.fn() }),
    copyTextureToBuffer: (_source: unknown, destination: { buffer: { data: ArrayBuffer } }) => {
      new Uint8Array(destination.buffer.data).fill(++copies);
    },
    clearBuffer: vi.fn(),
    finish: () => ({}),
  });
  const device = {
    lost,
    features: new Set<string>(),
    limits: {},
    queue: { submit: vi.fn(), writeBuffer: vi.fn(), onSubmittedWorkDone: () => Promise.resolve() },
    createBuffer,
    createTexture,
    createCommandEncoder,
    createShaderModule: () => ({}),
    createRenderPipeline: () => ({ getBindGroupLayout: () => ({}) }),
    createBindGroup: () => ({}),
    addEventListener: vi.fn(),
    destroy: vi.fn(),
  };
  const canvas = Object.assign(new EventTarget(), { width, height });

  return {
    device: device as unknown as GPUDevice,
    context: { configure: vi.fn(), getCurrentTexture: createTexture } as unknown as GPUCanvasContext,
    canvas: canvas as unknown as HTMLCanvasElement,
    lose,
  };
};
