import { bindFreshEngineSettings } from '@test/environment/bind-engine-settings';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const FAILED_KEY = 'kt-webgpu-failed';

type Host = { isContextLost?: () => boolean };

/** A browser that has WebGPU and WebGL2. `webGpu` replaces createWebGpuSession, `three` createThreeHost. */
const setup = async (options: {
  webGpu?: (canvas: HTMLCanvasElement, replaceCanvas: () => void) => Promise<unknown>;
  webGl2?: unknown;
  three?: (gl: Host, onFailure: () => void) => Promise<unknown>;
}) => {
  vi.resetModules();
  const fatal = vi.fn((_info: { technicalDetail?: string }) => {
    throw new Error('fatal');
  });
  const three = vi.fn(options.three ?? (() => Promise.resolve('host')));
  const startup = vi.fn();

  vi.doMock('@app/engine/utils/isThisNode', () => ({ isThisNode: () => false }));
  vi.doMock('@app/engine/rendering/show-fatal-error', () => ({ showFatalError: fatal }));
  vi.doMock('@app/engine/rendering/three/three-backend', () => ({ createThreeHost: three }));
  vi.doMock('@app/engine/rendering/graphics-startup', async (original) => ({
    ...(await original<object>()),
    GraphicsStartup: class {
      constructor() {
        startup();
      }
      restart = vi.fn();
    },
  }));
  vi.doMock('@app/engine/rendering/webgpu/webgpu-backend', async (original) => ({
    ...(await original<object>()),
    isWebGpuWanted: () => Boolean(options.webGpu),
    createWebGpuSession: options.webGpu,
  }));
  await bindFreshEngineSettings();
  const { WebGLRenderer } = await import('@app/engine/rendering/webgl-renderer');
  const renderer = new WebGLRenderer();

  vi.spyOn(renderer, 'resizeCanvas').mockImplementation(() => undefined);
  vi.spyOn(renderer, 'updatePMatrix').mockImplementation(() => undefined);
  document.body.innerHTML = '<canvas id="keeptrack-canvas" class="kept"></canvas>';
  const first = document.getElementById('keeptrack-canvas') as HTMLCanvasElement;
  const webGl2 = 'webGl2' in options ? options.webGl2 : global.mocks.glMock;

  // Every canvas gives the same answer. The global HTMLCanvasElement of the tests is a stand-in, not the class of `first`.
  vi.spyOn(Object.getPrototypeOf(first) as HTMLCanvasElement, 'getContext').mockReturnValue(webGl2 as never);
  const now = () => document.getElementById('keeptrack-canvas') as HTMLCanvasElement;

  return { renderer, fatal, three, startup, first, now, glInit: () => renderer.glInit(first) };
};

const lose = (canvas: HTMLCanvasElement) => canvas.dispatchEvent(new Event('webglcontextlost', { cancelable: true }));
const makeWebGpu = () => ({ nativeGpu: {}, isContextLost: vi.fn(() => false), device: { destroy: vi.fn() } });

describe('graphics start that goes wrong', () => {
  beforeEach(() => {
    setupStandardEnvironment();
    sessionStorage.clear();
  });

  afterEach(() => {
    for (const path of ['utils/isThisNode', 'rendering/show-fatal-error', 'rendering/three/three-backend', 'rendering/graphics-startup', 'rendering/webgpu/webgpu-backend']) {
      vi.doUnmock(`@app/engine/${path}`);
    }
    vi.restoreAllMocks();
    vi.useRealTimers();
    vi.resetModules();
    document.body.innerHTML = '';
  });

  it.each([
    ['missing', null, 'null'],
    ['already lost', { isContextLost: () => true }, 'already lost'],
  ])('shows one message and touches nothing when the WebGL2 context is %s', async (_name, webGl2, detail) => {
    const { glInit, fatal, startup, three } = await setup({ webGl2 });

    await expect(glInit()).rejects.toThrow('fatal');
    expect(fatal).toHaveBeenCalledOnce();
    expect(fatal.mock.calls[0][0].technicalDetail).toContain(detail);
    expect(startup).not.toHaveBeenCalled();
    expect(three).not.toHaveBeenCalled();
  });

  it('shows the same message, and no reload prompt, when the WebGL2 context is lost while it is set up', async () => {
    vi.useFakeTimers();
    let isLost = false;
    const { glInit, fatal, first } = await setup({
      webGl2: { ...(global.mocks.glMock as object), isContextLost: () => isLost },
      three: () => {
        isLost = true;
        lose(first);

        return Promise.reject(new Error('lost'));
      },
    });

    await expect(glInit()).rejects.toThrow('fatal');
    expect(fatal).toHaveBeenCalledOnce();
    vi.advanceTimersByTime(10_000);
    expect(document.querySelector('.kt-context-recovery')).toBeNull();
  });

  it('goes on with WebGL2 on a new canvas when WebGPU fails after it claimed the old one', async () => {
    const { glInit, renderer, first, now, fatal } = await setup({
      webGpu: (_canvas, replaceCanvas) => {
        replaceCanvas();

        return Promise.resolve(null);
      },
    });

    await glInit();
    expect(fatal).not.toHaveBeenCalled();
    expect(now()).not.toBe(first);
    expect(now().className).toBe('kept');
    expect(renderer.domElement).toBe(now());
    lose(first);
    expect(renderer.isContextLost).toBe(false);
    lose(now());
    expect(renderer.isContextLost).toBe(true);
  });

  it('listens to the canvas once however often it is started', async () => {
    const { glInit, now } = await setup({});

    await glInit();
    const { errorManagerInstance } = await import('@app/engine/utils/errorManager');
    const info = vi.spyOn(errorManagerInstance, 'info').mockImplementation(() => undefined);

    await glInit();
    await glInit();
    lose(now());
    expect(info).toHaveBeenCalledOnce();
  });

  it('starts Three.js before requesting the compatibility context and reuses both on repeated init', async () => {
    const session = makeWebGpu();
    const bridge = { device: session.device, attachCanvas: vi.fn(), flush: vi.fn(), flushCanvas: vi.fn(), releaseCanvas: vi.fn() };
    const owner = { attachments: vi.fn(), requestPresent: vi.fn() };
    const host = { connectCanvas: vi.fn((_device: unknown, _commands: Pick<typeof bridge, 'flush' | 'flushCanvas' | 'releaseCanvas'>) => owner) };
    const createCompatibilityContext = vi.fn(async () => bridge);
    vi.doMock('@app/engine/rendering/webgpu/webgpu-gl-context', () => ({ createCompatibilityContext }));
    try {
      const { glInit, three } = await setup({ webGpu: async () => session, three: async () => host });
      await expect(glInit()).resolves.toBe(bridge);
      await glInit();
      expect(three).toHaveBeenCalledExactlyOnceWith(session, expect.any(Function));
      expect(three).toHaveBeenCalledBefore(createCompatibilityContext);
      expect(host.connectCanvas).toHaveBeenCalledExactlyOnceWith(session.device, expect.any(Object));
      expect(bridge.attachCanvas).toHaveBeenCalledExactlyOnceWith(owner);
      const commands = host.connectCanvas.mock.calls[0][1];
      expect(Object.keys(commands).sort()).toEqual(['flush', 'flushCanvas', 'releaseCanvas']);
      commands.flush();
      commands.flushCanvas(false);
      commands.flushCanvas(true);
      commands.releaseCanvas();
      expect(bridge.flush).toHaveBeenCalledOnce();
      expect(bridge.flushCanvas.mock.calls).toEqual([[false], [true]]);
      expect(bridge.releaseCanvas).toHaveBeenCalledOnce();
    } finally {
      vi.doUnmock('@app/engine/rendering/webgpu/webgpu-gl-context');
    }
  });

  it('goes on with WebGL2 when the WebGPU device is lost during the setup', async () => {
    const webGpu = makeWebGpu();
    const { glInit, renderer, first, now, three } = await setup({
      webGpu: () => Promise.resolve(webGpu),
      three: (gl) => {
        if (gl === webGpu) {
          webGpu.isContextLost.mockReturnValue(true);
          lose(first);
        }

        return Promise.resolve(gl === webGpu ? null : 'host');
      },
    });

    await expect(glInit()).resolves.not.toBe(webGpu);
    expect(now()).not.toBe(first);
    expect(renderer.isContextLost).toBe(false);
    expect(renderer.gl).not.toBe(webGpu);
    expect(three).toHaveBeenCalledTimes(2);
    expect(renderer.threeHost).toBe('host');
    expect(sessionStorage.getItem(FAILED_KEY)).toBe('1');
  });

  it('goes on with WebGL2 and one warning when the WebGPU setup throws', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const webGpu = makeWebGpu();
    const { glInit, renderer } = await setup({
      webGpu: () => Promise.resolve(webGpu),
      three: (gl) => (gl === webGpu ? Promise.reject(new Error('broken')) : Promise.resolve('host')),
    });

    await expect(glInit()).resolves.not.toBe(webGpu);
    expect(renderer.threeHost).toBe('host');
    expect(warn).toHaveBeenCalledOnce();
    expect(warn.mock.calls[0][0]).toContain('WebGL2');
  });

  it('stops drawing a broken scene and requires three.js on reload', async () => {
    let breakThree: () => void = () => undefined;
    const three = (_gl: Host, onFailure: () => void) => {
      breakThree = onFailure;

      return Promise.resolve('host');
    };
    const { glInit, renderer } = await setup({ three });

    await glInit();
    expect(renderer.threeHost).toBe('host');
    expect(document.querySelector('.kt-context-recovery')).toBeNull();
    breakThree();
    expect(renderer.threeHost).toBe('host');
    expect(document.querySelector('.kt-context-recovery button')).not.toBeNull();
    expect(renderer.isContextLost).toBe(true);

    const next = await setup({ three });

    await next.glInit();
    expect(next.three).toHaveBeenCalledOnce();
    expect(next.renderer.threeHost).toBe('host');
  });

  it('prompts for recovery if even the WebGL2 host fails', async () => {
    const { glInit, renderer } = await setup({ three: () => Promise.reject(new Error('shader failed')) });

    await expect(glInit()).rejects.toThrow('shader failed');
    expect(renderer.isContextLost).toBe(true);
    expect(document.querySelector('.kt-context-recovery button')).not.toBeNull();
  });
});
