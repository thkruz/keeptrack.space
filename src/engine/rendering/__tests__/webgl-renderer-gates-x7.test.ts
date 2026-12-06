import { FocusTarget } from '@app/engine/core/focus-target';
import { PluginRegistry } from '@app/engine/core/plugin-registry';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { EventBus } from '@app/engine/events/event-bus';
import { EventBusEvent } from '@app/engine/events/event-bus-events';
import { DepthManager } from '@app/engine/rendering/depth-manager';
import { PostProcessingManager } from '@app/engine/rendering/draw-manager/post-processing';
import { WebGLRenderer } from '@app/engine/rendering/webgl-renderer';
import { errorManagerInstance } from '@app/engine/utils/errorManager';
import { KeepTrack } from '@app/keeptrack';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Internals = any;

describe('WebGLRenderer gates x7', () => {
  let renderer: WebGLRenderer;
  const internals = (): Internals => renderer as unknown as Internals;

  beforeEach(() => {
    setupStandardEnvironment();
    renderer = new WebGLRenderer();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
    document.body.innerHTML = '';
  });

  describe('getCanvasInfo', () => {
    const setInner = (w: number, h: number) => {
      Object.defineProperty(window, 'innerWidth', { value: w, configurable: true, writable: true });
      Object.defineProperty(window, 'innerHeight', { value: h, configurable: true, writable: true });
    };

    it('takes the smaller of container and window dimensions', () => {
      vi.spyOn(KeepTrack, 'getInstance').mockReturnValue({ containerRoot: { clientWidth: 900, clientHeight: 700 } } as never);
      setInner(1000, 600);
      expect(WebGLRenderer.getCanvasInfo()).toEqual({ vw: 900, vh: 600 });
      setInner(800, 800);
      expect(WebGLRenderer.getCanvasInfo()).toEqual({ vw: 800, vh: 700 });
    });

    it('falls back to the document element when there is no container', () => {
      vi.spyOn(KeepTrack, 'getInstance').mockReturnValue({ containerRoot: null } as never);
      vi.spyOn(document.documentElement, 'clientWidth', 'get').mockReturnValue(640);
      vi.spyOn(document.documentElement, 'clientHeight', 'get').mockReturnValue(480);
      setInner(1000, 1000);
      expect(WebGLRenderer.getCanvasInfo()).toEqual({ vw: 640, vh: 480 });
    });

    it('uses zero when neither the container nor the document report a size', () => {
      vi.spyOn(KeepTrack, 'getInstance').mockReturnValue({ containerRoot: undefined } as never);
      vi.spyOn(document.documentElement, 'clientWidth', 'get').mockReturnValue(undefined as never);
      vi.spyOn(document.documentElement, 'clientHeight', 'get').mockReturnValue(undefined as never);
      setInner(0, undefined as never);
      expect(WebGLRenderer.getCanvasInfo().vh).toBe(0);
    });

    it('ignores a zero window width when picking the width', () => {
      vi.spyOn(KeepTrack, 'getInstance').mockReturnValue({ containerRoot: { clientWidth: 500, clientHeight: 400 } } as never);
      setInner(0, 300);
      expect(WebGLRenderer.getCanvasInfo()).toEqual({ vw: 500, vh: 300 });
    });
  });

  describe('context loss and restore', () => {
    beforeEach(() => {
      vi.useFakeTimers();
      vi.spyOn(errorManagerInstance, 'info').mockImplementation(() => undefined);
      vi.spyOn(errorManagerInstance, 'warn').mockImplementation(() => undefined);
    });

    it('marks the context lost, prevents default and prompts for refresh after the timeout', () => {
      const emit = vi.spyOn(EventBus.getInstance(), 'emit');
      const e = { preventDefault: vi.fn() };

      internals().onContextLost_(e);
      expect(e.preventDefault).toHaveBeenCalledTimes(1);
      expect(renderer.isContextLost).toBe(true);
      expect(errorManagerInstance.info).toHaveBeenCalledTimes(1);

      vi.advanceTimersByTime(5000);
      expect(errorManagerInstance.warn).toHaveBeenCalledTimes(1);
      expect(emit).toHaveBeenCalledWith(EventBusEvent.error, expect.any(Error), 'WebGLRenderer.onContextLost_');
      expect(internals().contextLostRecoveryTimeoutId_).toBeNull();
    });

    it('restarts the timer on a second loss and stays quiet if the context was restored', () => {
      const e = { preventDefault: vi.fn() };

      internals().onContextLost_(e);
      vi.advanceTimersByTime(3000);
      internals().onContextLost_(e);
      vi.advanceTimersByTime(3000);
      expect(errorManagerInstance.warn).not.toHaveBeenCalled();

      renderer.isContextLost = false;
      vi.advanceTimersByTime(3000);
      expect(errorManagerInstance.warn).not.toHaveBeenCalled();
    });

    it('restores: resets GL state, clears the flag and the recovery timer', () => {
      const gl = {
        FRAMEBUFFER: 1,
        ARRAY_BUFFER: 2,
        ELEMENT_ARRAY_BUFFER: 3,
        TEXTURE_2D: 4,
        bindFramebuffer: vi.fn(),
        bindBuffer: vi.fn(),
        bindTexture: vi.fn(),
        useProgram: vi.fn(),
      };

      renderer.gl = gl as never;
      internals().onContextLost_({ preventDefault: vi.fn() });
      internals().onContextRestore_();

      expect(renderer.isContextLost).toBe(false);
      expect(internals().contextLostRecoveryTimeoutId_).toBeNull();
      expect(gl.bindFramebuffer).toHaveBeenCalledWith(1, null);
      expect(gl.useProgram).toHaveBeenCalledWith(null);
      vi.advanceTimersByTime(6000);
      expect(errorManagerInstance.warn).not.toHaveBeenCalled();
    });

    it('re-runs resizeCanvas on restore only when one was deferred', () => {
      renderer.gl = { bindFramebuffer: vi.fn(), bindBuffer: vi.fn(), bindTexture: vi.fn(), useProgram: vi.fn() } as never;
      const resize = vi.spyOn(renderer, 'resizeCanvas').mockImplementation(() => undefined);

      internals().onContextRestore_();
      expect(resize).not.toHaveBeenCalled();

      internals().isResizePendingAfterContextRestore_ = true;
      internals().onContextRestore_();
      expect(resize).toHaveBeenCalledTimes(1);
      expect(internals().isResizePendingAfterContextRestore_).toBe(false);
    });
  });

  describe('glInit', () => {
    beforeEach(() => {
      vi.spyOn(renderer, 'resizeCanvas').mockImplementation(() => undefined);
      vi.spyOn(renderer, 'updatePMatrix').mockImplementation(() => undefined);
      vi.spyOn(DepthManager, 'setupDepthBuffer').mockImplementation(() => undefined);
      vi.spyOn(PostProcessingManager.prototype, 'init').mockImplementation(() => undefined);
    });

    it('wires canvas context listeners, uses the GL mock and builds post processing', async () => {
      document.body.innerHTML = '<canvas id="keeptrack-canvas"></canvas>';
      const canvas = document.getElementById('keeptrack-canvas') as HTMLCanvasElement;
      const add = vi.spyOn(canvas, 'addEventListener');

      const gl = await renderer.glInit();

      expect(gl).toBe(global.mocks.glMock);
      expect(renderer.gl).toBe(gl);
      expect(renderer.domElement).toBe(canvas);
      expect(add.mock.calls.map((c) => c[0])).toEqual(['webglcontextlost', 'webglcontextrestored']);
      expect(DepthManager.setupDepthBuffer).toHaveBeenCalledWith(gl);
      expect(renderer.postProcessingManager).toBeInstanceOf(PostProcessingManager);
    });

    it('debounces resize events into a single resizeCanvas call after 100 ms', async () => {
      document.body.innerHTML = '<canvas id="keeptrack-canvas"></canvas>';
      await renderer.glInit();
      const resize = renderer.resizeCanvas as unknown as ReturnType<typeof vi.fn>;

      resize.mockClear();
      vi.useFakeTimers();
      EventBus.getInstance().emit(EventBusEvent.resize);
      vi.advanceTimersByTime(99);
      expect(resize).not.toHaveBeenCalled();
      vi.advanceTimersByTime(2);
      expect(resize).toHaveBeenCalledTimes(1);
    });

    const freshRenderer = async (nodeEnv: boolean) => {
      vi.resetModules();
      vi.doMock('@app/engine/utils/isThisNode', () => ({ isThisNode: () => nodeEnv }));
      const fatalSpy = vi.fn();

      vi.doMock('@app/engine/rendering/show-fatal-error', () => ({ showFatalError: fatalSpy }));
      const mod = await import('@app/engine/rendering/webgl-renderer');
      const fresh = new mod.WebGLRenderer();

      vi.spyOn(fresh, 'resizeCanvas').mockImplementation(() => undefined);
      vi.spyOn(fresh, 'updatePMatrix').mockImplementation(() => undefined);

      return { fresh, fatalSpy };
    };

    afterEach(() => {
      vi.doUnmock('@app/engine/utils/isThisNode');
      vi.doUnmock('@app/engine/rendering/show-fatal-error');
      vi.resetModules();
    });

    it('requests a webgl2 context with the expected options in a browser', async () => {
      document.body.innerHTML = '<canvas id="keeptrack-canvas"></canvas>';
      const canvas = document.getElementById('keeptrack-canvas') as HTMLCanvasElement;
      const getContext = vi.spyOn(canvas, 'getContext').mockReturnValue(global.mocks.glMock as never);
      const { fresh, fatalSpy } = await freshRenderer(false);

      vi.spyOn((await import('@app/engine/rendering/depth-manager')).DepthManager, 'setupDepthBuffer').mockImplementation(() => undefined);
      vi.spyOn((await import('@app/engine/rendering/draw-manager/post-processing')).PostProcessingManager.prototype, 'init').mockImplementation(() => undefined);
      const gl = await fresh.glInit();

      expect(gl).toBe(global.mocks.glMock);
      expect(getContext).toHaveBeenCalledWith('webgl2', expect.objectContaining({ alpha: false, antialias: true, stencil: false, powerPreference: 'high-performance' }));
      expect(fatalSpy).not.toHaveBeenCalled();
    });

    it('reports a fatal error when webgl2 is unavailable', async () => {
      document.body.innerHTML = '<canvas id="keeptrack-canvas"></canvas>';
      const canvas = document.getElementById('keeptrack-canvas') as HTMLCanvasElement;

      vi.spyOn(canvas, 'getContext').mockReturnValue(null);
      const { fresh, fatalSpy } = await freshRenderer(false);

      await fresh.glInit().catch(() => undefined);
      expect(fatalSpy).toHaveBeenCalledTimes(1);
      expect(fatalSpy.mock.calls[0][0].technicalDetail).toContain('webgl2');
    });

    it('reports a fatal error when the canvas is missing', async () => {
      vi.resetModules();
      const fatalSpy = vi.fn();

      vi.doMock('@app/engine/rendering/show-fatal-error', () => ({ showFatalError: fatalSpy }));
      vi.doMock('@app/engine/utils/get-el', async (importOriginal) => ({
        ...(await importOriginal<Record<string, unknown>>()),
        getEl: () => null,
      }));
      const mod = await import('@app/engine/rendering/webgl-renderer');
      const fresh = new mod.WebGLRenderer();

      vi.spyOn(fresh, 'resizeCanvas').mockImplementation(() => undefined);
      vi.spyOn(fresh, 'updatePMatrix').mockImplementation(() => undefined);
      await fresh.glInit();
      vi.doUnmock('@app/engine/rendering/show-fatal-error');
      vi.doUnmock('@app/engine/utils/get-el');

      expect(fatalSpy).toHaveBeenCalledTimes(1);
      expect(fatalSpy.mock.calls[0][0].technicalDetail).toContain('keeptrack-canvas');
    });
  });

  describe('resizePostProcessingTexture', () => {
    const makeArgs = () => ({
      gl: {} as WebGL2RenderingContext,
      sun: {} as never,
      pp: { init: vi.fn() } as unknown as PostProcessingManager,
    });

    it('rejects each missing argument with its own message', () => {
      const { gl, sun, pp } = makeArgs();

      expect(() => renderer.resizePostProcessingTexture(null as never, sun, pp)).toThrow('gl is undefined or null');
      expect(() => renderer.resizePostProcessingTexture(gl, undefined as never, pp)).toThrow('sun is undefined or null');
      expect(() => renderer.resizePostProcessingTexture(gl, sun, null as never)).toThrow('postProcessingManager is undefined or null');
    });

    it('re-inits godrays and post processing then clears the resize flag', () => {
      const { gl, sun, pp } = makeArgs();
      const godrays = { init: vi.fn() };

      vi.spyOn(ServiceLocator, 'getScene').mockReturnValue({ godrays } as never);
      renderer.isPostProcessingResizeNeeded = true;
      renderer.resizePostProcessingTexture(gl, sun, pp);

      expect(godrays.init).toHaveBeenCalledWith(gl, sun);
      expect(pp.init).toHaveBeenCalledWith(gl);
      expect(renderer.isPostProcessingResizeNeeded).toBe(false);
    });

    it('tolerates a scene without godrays', () => {
      const { gl, sun, pp } = makeArgs();

      vi.spyOn(ServiceLocator, 'getScene').mockReturnValue({} as never);
      renderer.resizePostProcessingTexture(gl, sun, pp);
      expect(pp.init).toHaveBeenCalledTimes(1);
    });
  });

  describe('updateSecondarySatellite_', () => {
    const setup = (plugin: unknown, sat: unknown) => {
      vi.spyOn(FocusTarget.getInstance(), 'secondaryId', 'get').mockReturnValue((plugin as { secondarySat: number } | null)?.secondarySat ?? -1);
      const getObject = vi.fn(() => sat);
      const update = vi.fn();

      vi.spyOn(ServiceLocator, 'getCatalogManager').mockReturnValue({ getObject } as never);
      vi.spyOn(ServiceLocator, 'getScene').mockReturnValue({ secondaryCovBubble: { update } } as never);

      return { getObject, update };
    };

    it('does nothing with no secondary selected', () => {
      let m = setup(null, { id: 1 });

      internals().updateSecondarySatellite_();
      expect(m.update).not.toHaveBeenCalled();

      m = setup({ secondarySat: -1 }, { id: 1 });
      internals().updateSecondarySatellite_();
      expect(m.getObject).not.toHaveBeenCalled();
    });

    it('does nothing when the secondary object cannot be found', () => {
      const m = setup({ secondarySat: 5 }, null);

      internals().updateSecondarySatellite_();
      expect(m.getObject).toHaveBeenCalledTimes(1);
      expect(m.update).not.toHaveBeenCalled();
    });

    it('updates the secondary coverage bubble with the fetched object', () => {
      const sat = { id: 5 };
      const m = setup({ secondarySat: 5 }, sat);

      internals().updateSecondarySatellite_();
      expect(m.getObject.mock.calls[0][0]).toBe(5);
      expect(m.update).toHaveBeenCalledWith(sat);
    });
  });
});
