import { ServiceLocator } from '@app/engine/core/service-locator';
import { EventBus } from '@app/engine/events/event-bus';
import { ViewportManager } from '@app/engine/rendering/viewport-manager';
import { WebGLRenderer } from '@app/engine/rendering/webgl-renderer';
import { errorManagerInstance } from '@app/engine/utils/errorManager';
import { mat4 } from 'gl-matrix';
import { vi } from 'vitest';

type Internals = {
  isResizePendingAfterContextRestore_: boolean;
  isRotationEvent_: boolean;
  glInit: () => void;
};

describe('WebGLRenderer.resizeCanvas', () => {
  let renderer: WebGLRenderer;
  let gl: { canvas: object | null; viewport: ReturnType<typeof vi.fn>; isContextLost: ReturnType<typeof vi.fn> };
  let dom: { width: number; height: number; style: { width: string; height: string } };
  let dots: { isReady: boolean; resizePickingFramebuffer: ReturnType<typeof vi.fn> };
  let scene: { godrays?: { resize: ReturnType<typeof vi.fn> }; sceneryTarget?: { resize: ReturnType<typeof vi.fn> } };
  let camera: { projectionMatrix: unknown };
  let pMatrixSpy: ReturnType<typeof vi.spyOn>;
  let warnSpy: ReturnType<typeof vi.spyOn>;
  const internals = () => renderer as unknown as Internals;
  const saved: Record<string, unknown> = {};
  const savedDpr = window.devicePixelRatio;
  const setDpr = (v: number) => Object.defineProperty(window, 'devicePixelRatio', { value: v, configurable: true, writable: true });

  beforeEach(() => {
    for (const k of ['canvasPixelRatio', 'isAutoResizeCanvas', 'isMobileModeEnabled', 'hiResHeight', 'hiResWidth']) {
      saved[k] = (settingsManager as unknown as Record<string, unknown>)[k];
    }
    settingsManager.canvasPixelRatio = 1;
    settingsManager.isAutoResizeCanvas = true;
    settingsManager.isMobileModeEnabled = false;
    settingsManager.hiResHeight = 0;
    settingsManager.hiResWidth = 0;

    renderer = new WebGLRenderer();
    dom = { width: 800, height: 600, style: { width: '', height: '' } };
    gl = { canvas: dom, viewport: vi.fn(), isContextLost: vi.fn().mockReturnValue(false) };
    renderer.gl = gl as never;
    renderer.domElement = dom as never;
    dots = { isReady: true, resizePickingFramebuffer: vi.fn() };
    scene = { godrays: { resize: vi.fn() }, sceneryTarget: { resize: vi.fn() } };
    camera = { projectionMatrix: {} };

    vi.spyOn(WebGLRenderer, 'getCanvasInfo').mockReturnValue({ vw: 1000, vh: 500 });
    vi.spyOn(ServiceLocator, 'getDotsManager').mockImplementation(() => dots as never);
    vi.spyOn(ServiceLocator, 'getScene').mockImplementation(() => scene as never);
    vi.spyOn(ServiceLocator, 'getMainCamera').mockImplementation(() => camera as never);
    pMatrixSpy = vi.spyOn(renderer, 'updatePMatrix').mockImplementation(() => undefined);
    warnSpy = vi.spyOn(errorManagerInstance, 'warn').mockImplementation(() => undefined);
  });

  afterEach(() => {
    Object.assign(settingsManager, saved);
    vi.restoreAllMocks();
  });

  it('sets the photo size once while a screenshot holds it, and goes back once', () => {
    let isHolding = true;
    const resize = vi.spyOn(renderer, 'resizeCanvas').mockImplementation((isForced) => {
      Object.assign(dom, isForced ? { width: 3840, height: 2160 } : { width: 800, height: 600 });
    });
    const view = { draw: vi.fn(), projectionMatrix: mat4.create(), matrixWorldInverse: mat4.create() };

    settingsManager.hiResWidth = 3840;
    settingsManager.hiResHeight = 2160;
    vi.spyOn(EventBus.getInstance().methods, 'altCanvasResize').mockImplementation(() => isHolding);
    vi.spyOn(ViewportManager.getInstance(), 'applyPassViewport').mockImplementation(() => undefined);
    vi.spyOn(ServiceLocator, 'getInputManager').mockReturnValue({ isPickingRenderNeeded: () => false } as never);
    const frame = () => renderer.render({ render: vi.fn() } as never, view as never);

    frame();
    frame();
    frame();
    expect(resize.mock.calls).toEqual([[true]]);
    isHolding = false;
    frame();
    frame();
    expect(resize.mock.calls).toEqual([[true], [false]]);
  });

  describe('early exits', () => {
    it('defers the resize while the context is flagged lost', () => {
      renderer.isContextLost = true;
      renderer.resizeCanvas();

      expect(internals().isResizePendingAfterContextRestore_).toBe(true);
      expect(gl.viewport).not.toHaveBeenCalled();
    });

    it('defers the resize when the GL context reports itself lost', () => {
      gl.isContextLost.mockReturnValue(true);
      renderer.resizeCanvas();

      expect(internals().isResizePendingAfterContextRestore_).toBe(true);
      expect(gl.viewport).not.toHaveBeenCalled();
    });

    it('re-initialises GL when the canvas is gone', () => {
      const glInit = vi.fn();

      internals().glInit = glInit;
      gl.canvas = null;
      renderer.resizeCanvas();

      expect(glInit).toHaveBeenCalledTimes(1);
      expect(gl.viewport).not.toHaveBeenCalled();
    });

    it('keeps the last good size when the container reports 0 x 0', () => {
      vi.spyOn(WebGLRenderer, 'getCanvasInfo').mockReturnValue({ vw: 0, vh: 0 });
      renderer.resizeCanvas();

      expect(dom.width).toBe(800);
      expect(gl.viewport).not.toHaveBeenCalled();
    });

    it('keeps the last good size when only the height is 0', () => {
      vi.spyOn(WebGLRenderer, 'getCanvasInfo').mockReturnValue({ vw: 500, vh: 0 });
      renderer.resizeCanvas();

      expect(dom.width).toBe(800);
      expect(gl.viewport).not.toHaveBeenCalled();
    });
  });

  describe('automatic resize', () => {
    it('resizes the canvas to the container, sets the viewport and rebuilds dependent state', () => {
      renderer.isPostProcessingResizeNeeded = false;
      renderer.resizeCanvas();

      expect(dom.width).toBe(1000);
      expect(dom.height).toBe(500);
      expect(dom.style.width).toBe('');
      expect(gl.viewport).toHaveBeenCalledWith(0, 0, 1000, 500);
      expect(pMatrixSpy).toHaveBeenCalledTimes(1);
      expect(renderer.isPostProcessingResizeNeeded).toBe(true);
      expect(dots.resizePickingFramebuffer).toHaveBeenCalledTimes(1);
      expect(scene.godrays!.resize).toHaveBeenCalledTimes(1);
      expect(scene.sceneryTarget!.resize).toHaveBeenCalledTimes(1);
    });

    it('leaves the canvas alone when the size already matches', () => {
      dom.width = 1000;
      dom.height = 500;
      const setSize = vi.spyOn(renderer, 'setCanvasSize');

      renderer.resizeCanvas();

      expect(setSize).not.toHaveBeenCalled();
      expect(gl.viewport).toHaveBeenCalledWith(0, 0, 1000, 500);
    });

    it('does not touch the canvas size when auto resize is off', () => {
      settingsManager.isAutoResizeCanvas = false;
      renderer.resizeCanvas();

      expect(dom.width).toBe(800);
      expect(dom.height).toBe(600);
      expect(gl.viewport).toHaveBeenCalledWith(0, 0, 800, 600);
    });

    it('renders at the device pixel ratio capped at 2 and pins the CSS size when the ratio is auto', () => {
      settingsManager.canvasPixelRatio = 0;
      setDpr(3);
      renderer.resizeCanvas();
      setDpr(savedDpr);

      expect(dom.width).toBe(2000);
      expect(dom.height).toBe(1000);
      expect(dom.style.width).toBe('1000px');
      expect(dom.style.height).toBe('500px');
    });

    it('treats an auto ratio with no device pixel ratio as 1', () => {
      settingsManager.canvasPixelRatio = 0;
      setDpr(0);
      renderer.resizeCanvas();
      setDpr(savedDpr);

      expect(dom.width).toBe(1000);
      expect(dom.style.width).toBe('');
    });

    it('clamps an explicit ratio to the 1 to 3 range', () => {
      settingsManager.canvasPixelRatio = 10;
      renderer.resizeCanvas();

      expect(dom.width).toBe(3000);

      settingsManager.canvasPixelRatio = 0.25;
      dom.width = 1;
      renderer.resizeCanvas();

      expect(dom.width).toBe(1000);
    });

    it('treats an unset ratio as 1', () => {
      settingsManager.canvasPixelRatio = undefined as never;
      renderer.resizeCanvas();

      expect(dom.width).toBe(1000);
    });
  });

  describe('mobile keyboard handling', () => {
    beforeEach(() => {
      settingsManager.isMobileModeEnabled = true;
      // Same width, height shrinks by more than 35%: looks like the on-screen keyboard.
      vi.spyOn(WebGLRenderer, 'getCanvasInfo').mockReturnValue({ vw: 800, vh: 300 });
    });

    it('ignores a keyboard-sized height change', () => {
      renderer.resizeCanvas();

      expect(dom.height).toBe(600);
      expect(gl.viewport).not.toHaveBeenCalled();
    });

    it('resizes on rotation and clears the rotation flag', () => {
      internals().isRotationEvent_ = true;
      renderer.resizeCanvas();

      expect(dom.height).toBe(300);
      expect(internals().isRotationEvent_).toBe(false);
      expect(gl.viewport).toHaveBeenCalledWith(0, 0, 800, 300);
    });

    it('resizes when the camera has no projection matrix yet', () => {
      camera.projectionMatrix = undefined;
      renderer.resizeCanvas();

      expect(dom.height).toBe(300);
    });

    it('resizes when the change is not keyboard-like', () => {
      vi.spyOn(WebGLRenderer, 'getCanvasInfo').mockReturnValue({ vw: 400, vh: 300 });
      renderer.resizeCanvas();

      expect(dom.width).toBe(400);
      expect(dom.height).toBe(300);
    });

    it('resizes when the height change is small', () => {
      vi.spyOn(WebGLRenderer, 'getCanvasInfo').mockReturnValue({ vw: 800, vh: 550 });
      renderer.resizeCanvas();

      expect(dom.height).toBe(550);
    });
  });

  describe('forced resize', () => {
    it('records the container size as the hi-res size when none is set and uses it', () => {
      renderer.resizeCanvas(true);

      expect(settingsManager.hiResWidth).toBe(1000);
      expect(settingsManager.hiResHeight).toBe(500);
      expect(dom.width).toBe(1000);
      expect(dom.height).toBe(500);
    });

    it('uses an existing hi-res size', () => {
      settingsManager.hiResWidth = 3840;
      settingsManager.hiResHeight = 2160;
      renderer.resizeCanvas(true);

      expect(dom.width).toBe(3840);
      expect(dom.height).toBe(2160);
      expect(gl.viewport).toHaveBeenCalledWith(0, 0, 3840, 2160);
    });

    it('fills in the hi-res size when only one dimension is set', () => {
      settingsManager.hiResWidth = 3840;
      settingsManager.hiResHeight = 0;
      renderer.resizeCanvas(true);

      expect(settingsManager.hiResWidth).toBe(1000);
      expect(settingsManager.hiResHeight).toBe(500);
    });
  });

  describe('dependent resources', () => {
    it('skips the picking framebuffer when the dots manager is not ready', () => {
      dots.isReady = false;
      renderer.resizeCanvas();

      expect(dots.resizePickingFramebuffer).not.toHaveBeenCalled();
    });

    it('warns and defers the replay when the picking resize throws', () => {
      dots.resizePickingFramebuffer.mockImplementation(() => {
        throw new Error('gl hiccup');
      });
      renderer.resizeCanvas();

      expect(warnSpy).toHaveBeenCalledTimes(1);
      expect(warnSpy.mock.calls[0][0]).toContain('gl hiccup');
      expect(internals().isResizePendingAfterContextRestore_).toBe(true);
      expect(scene.godrays!.resize).toHaveBeenCalledTimes(1);
    });

    it('stringifies a non-Error picking failure', () => {
      dots.resizePickingFramebuffer.mockImplementation(() => {
        throw 'plain failure';
      });
      renderer.resizeCanvas();

      expect(warnSpy.mock.calls[0][0]).toContain('plain failure');
    });

    it('warns when the godrays resize throws and still resizes the scenery target', () => {
      scene.godrays!.resize.mockImplementation(() => {
        throw new Error('godrays boom');
      });
      renderer.resizeCanvas();

      expect(warnSpy).toHaveBeenCalledTimes(1);
      expect(warnSpy.mock.calls[0][0]).toContain('godrays boom');
      expect(scene.sceneryTarget!.resize).toHaveBeenCalledTimes(1);
    });

    it('stringifies a non-Error godrays failure', () => {
      scene.godrays!.resize.mockImplementation(() => {
        throw 'godrays text';
      });
      renderer.resizeCanvas();

      expect(warnSpy.mock.calls[0][0]).toContain('godrays text');
    });

    it('swallows a scenery target failure silently', () => {
      scene.sceneryTarget!.resize.mockImplementation(() => {
        throw new Error('scenery boom');
      });
      renderer.resizeCanvas();

      expect(warnSpy).not.toHaveBeenCalled();
      expect(gl.viewport).toHaveBeenCalled();
    });

    it('tolerates a scene with no godrays or scenery target', () => {
      scene = {};
      renderer.resizeCanvas();

      expect(gl.viewport).toHaveBeenCalledWith(0, 0, 1000, 500);
      expect(warnSpy).not.toHaveBeenCalled();
    });
  });
});
