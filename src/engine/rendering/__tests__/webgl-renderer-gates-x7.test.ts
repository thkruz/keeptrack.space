import { FocusTarget } from '@app/engine/core/focus-target';
import { PluginRegistry } from '@app/engine/core/plugin-registry';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { EventBus } from '@app/engine/events/event-bus';
import { EventBusEvent } from '@app/engine/events/event-bus-events';
import { DepthManager } from '@app/engine/rendering/depth-manager';
import { PostProcessingManager } from '@app/engine/rendering/draw-manager/post-processing';
import * as graphicsStartup from '@app/engine/rendering/graphics-startup';
import { WebGLRenderer } from '@app/engine/rendering/webgl-renderer';
import { errorManagerInstance } from '@app/engine/utils/errorManager';
import { setContainerRoot } from '@engine/core/host';
import { bindFreshEngineSettings } from '@test/environment/bind-engine-settings';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';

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
    setContainerRoot(undefined);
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
      setContainerRoot({ clientWidth: 900, clientHeight: 700 } as never);
      setInner(1000, 600);
      expect(WebGLRenderer.getCanvasInfo()).toEqual({ vw: 900, vh: 600 });
      setInner(800, 800);
      expect(WebGLRenderer.getCanvasInfo()).toEqual({ vw: 800, vh: 700 });
    });

    it('falls back to the document element when there is no container', () => {
      setContainerRoot(null as never);
      vi.spyOn(document.documentElement, 'clientWidth', 'get').mockReturnValue(640);
      vi.spyOn(document.documentElement, 'clientHeight', 'get').mockReturnValue(480);
      setInner(1000, 1000);
      expect(WebGLRenderer.getCanvasInfo()).toEqual({ vw: 640, vh: 480 });
    });

    it('uses zero when neither the container nor the document report a size', () => {
      setContainerRoot(undefined as never);
      vi.spyOn(document.documentElement, 'clientWidth', 'get').mockReturnValue(undefined as never);
      vi.spyOn(document.documentElement, 'clientHeight', 'get').mockReturnValue(undefined as never);
      setInner(0, undefined as never);
      expect(WebGLRenderer.getCanvasInfo().vh).toBe(0);
    });

    it('ignores a zero window width when picking the width', () => {
      setContainerRoot({ clientWidth: 500, clientHeight: 400 } as never);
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

    it('offers low graphics on startup loss even when restoration arrives before scene programs exist', () => {
      internals().booting_ = true;
      internals().onContextLost_({ preventDefault: vi.fn() });
      internals().onContextRestore_();
      expect(renderer.isContextLost).toBe(true);
      expect(document.querySelector('.kt-context-recovery button')?.textContent).toMatch(/low graphics|restartLowGraphics/iu);
    });

    it.each([
      ['visible', 1],
      ['hidden', 0],
    ] as const)('counts a loss with the high resolution Earth on against it only while the page is on screen (%s)', (visibility, times) => {
      vi.spyOn(graphicsStartup, 'isHighResEarthActive').mockReturnValue(true);
      vi.spyOn(document, 'visibilityState', 'get').mockReturnValue(visibility);
      const remember = vi.spyOn(graphicsStartup, 'rememberHighResEarthFailed').mockImplementation(() => undefined);

      internals().booting_ = true;
      internals().onContextLost_({ preventDefault: vi.fn() });
      expect(remember).toHaveBeenCalledTimes(times);
    });

    it.each([
      [true, /reload/iu],
      [false, /low graphics|restartLowGraphics/iu],
    ] as const)('offers a plain reload only when the next load is sure to use the low resolution Earth (saved: %s)', (isSaved, label) => {
      vi.spyOn(graphicsStartup, 'isHighResEarthActive').mockReturnValue(true);
      vi.spyOn(graphicsStartup, 'rememberHighResEarthFailed').mockImplementation(() => undefined);
      vi.spyOn(graphicsStartup, 'isHighResEarthFailureSaved').mockReturnValue(isSaved);

      internals().booting_ = true;
      internals().onContextLost_({ preventDefault: vi.fn() });
      internals().onContextRestore_();
      expect(document.querySelector('.kt-context-recovery button')?.textContent).toMatch(label);
    });

    it('keeps a single manual reload action after a second failure in low graphics', () => {
      internals().booting_ = true;
      internals().startup_ = { lowGraphics: true };
      internals().onContextLost_({ preventDefault: vi.fn() });
      vi.advanceTimersByTime(5000);
      internals().onContextRestore_();
      expect(document.querySelectorAll('.kt-context-recovery button')).toHaveLength(1);
      expect(document.querySelector('.kt-context-recovery button')?.textContent).toMatch(/reload/iu);
    });

    it('offers a reload when the Three.js scene lost its context', () => {
      setContainerRoot(undefined);
      renderer.threeHost = {} as never;
      internals().onContextLost_({ preventDefault: vi.fn() });
      internals().onContextRestore_();
      expect(renderer.isContextLost).toBe(true);
      expect(internals().contextLostRecoveryTimeoutId_).toBeNull();
      internals().onContextRestore_();
      expect(document.querySelectorAll('.kt-context-recovery button')).toHaveLength(1);
      const button = document.querySelector('.kt-context-recovery button')!;
      const shortcut = vi.fn();

      window.addEventListener('keydown', shortcut);
      try {
        expect(button.dispatchEvent(new KeyboardEvent('keydown', { key: 'Shift', bubbles: true, cancelable: true }))).toBe(true);
        expect(shortcut).not.toHaveBeenCalled();
      } finally {
        window.removeEventListener('keydown', shortcut);
      }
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
      vi.doMock('@app/engine/rendering/three/three-backend', () => ({ createThreeHost: async () => ({ dots: { forget: vi.fn() } }) }));
      vi.doMock('@app/engine/utils/isThisNode', () => ({ isThisNode: () => nodeEnv }));
      const fatalSpy = vi.fn();

      vi.doMock('@app/engine/rendering/show-fatal-error', () => ({ showFatalError: fatalSpy }));
      await bindFreshEngineSettings();
      const mod = await import('@app/engine/rendering/webgl-renderer');
      const fresh = new mod.WebGLRenderer();

      vi.spyOn(fresh, 'resizeCanvas').mockImplementation(() => undefined);
      vi.spyOn(fresh, 'updatePMatrix').mockImplementation(() => undefined);

      return { fresh, fatalSpy };
    };

    afterEach(() => {
      vi.doUnmock('@app/engine/rendering/three/three-backend');
      vi.doUnmock('@app/engine/utils/isThisNode');
      vi.doUnmock('@app/engine/rendering/show-fatal-error');
      vi.resetModules();
    });

    it.each([false, true])('requests a webgl2 context with the expected options for mobile mode %s', async (mobile) => {
      const previous = globalThis.settingsManager.isMobileModeEnabled;

      onTestFinished(() => {
        globalThis.settingsManager.isMobileModeEnabled = previous;
      });
      globalThis.settingsManager.isMobileModeEnabled = mobile;
      document.body.innerHTML = '<canvas id="keeptrack-canvas"></canvas>';
      const canvas = document.getElementById('keeptrack-canvas') as HTMLCanvasElement;
      const getContext = vi.spyOn(canvas, 'getContext').mockReturnValue(global.mocks.glMock as never);
      const { fresh, fatalSpy } = await freshRenderer(false);

      vi.spyOn((await import('@app/engine/rendering/depth-manager')).DepthManager, 'setupDepthBuffer').mockImplementation(() => undefined);
      vi.spyOn((await import('@app/engine/rendering/draw-manager/post-processing')).PostProcessingManager.prototype, 'init').mockImplementation(() => undefined);
      const gl = await fresh.glInit();

      expect(gl).toBe(global.mocks.glMock);
      expect(getContext).toHaveBeenCalledWith('webgl2', expect.objectContaining({ alpha: false, antialias: !mobile, stencil: false, powerPreference: 'high-performance' }));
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
      await bindFreshEngineSettings();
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
