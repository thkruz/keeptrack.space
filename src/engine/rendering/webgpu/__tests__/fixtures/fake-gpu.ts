import { vi } from 'vitest';

/** Native session lifecycle for startup and device-loss tests. */
export interface FakeGpu {
  device: GPUDevice;
  context: GPUCanvasContext;
  canvas: HTMLCanvasElement;
  /** Resolves `device.lost`. */
  lose: (reason: GPUDeviceLostReason) => void;
}

/** Runs the pending promise chains. Microtasks only, because timers may be faked. */
export const settle = async (): Promise<void> => {
  let chain = Promise.resolve();

  for (let i = 0; i < 20; i++) {
    chain = chain.then(() => undefined);
  }
  await chain;
};

export const createFakeGpu = (width = 8, height = 8): FakeGpu => {
  let lose: FakeGpu['lose'] = () => undefined;
  const lost = new Promise<{ reason: GPUDeviceLostReason }>((resolve) => {
    lose = (reason) => resolve({ reason });
  });
  const device = {
    lost,
    queue: { onSubmittedWorkDone: () => Promise.resolve() },
    createBuffer: vi.fn(),
    createShaderModule: vi.fn(),
    addEventListener: vi.fn(),
    destroy: vi.fn(),
  };
  const canvas = Object.assign(new EventTarget(), { width, height });

  return {
    device: device as unknown as GPUDevice,
    context: { configure: vi.fn() } as unknown as GPUCanvasContext,
    canvas: canvas as unknown as HTMLCanvasElement,
    lose,
  };
};
