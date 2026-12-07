import { Camera } from '@app/engine/camera/camera';
import { Container } from '@app/engine/core/container';
import { Singletons } from '@app/engine/core/interfaces';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { ViewportLayout, ViewportManager } from '@app/engine/rendering/viewport-manager';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const makeGl = () =>
  ({
    drawingBufferWidth: 1920,
    drawingBufferHeight: 1080,
    viewport: vi.fn(),
    scissor: vi.fn(),
    enable: vi.fn(),
    disable: vi.fn(),
    clearColor: vi.fn(),
    clear: vi.fn(),
    SCISSOR_TEST: 0x0c11,
    COLOR_BUFFER_BIT: 0x4000,
    DEPTH_BUFFER_BIT: 0x100,
  }) as unknown as WebGL2RenderingContext;

const setRendererGl = (gl: unknown) => {
  (ServiceLocator.getRenderer() as unknown as { gl?: unknown }).gl = gl;
};

describe('ViewportManager render path', () => {
  let manager: ViewportManager;
  let mainCamera: Camera;
  let gl: WebGL2RenderingContext;
  let renderer: { gl: WebGL2RenderingContext; sensorPos: unknown; render: ReturnType<typeof vi.fn>; projectionCameraMatrix?: unknown };

  beforeEach(() => {
    setupStandardEnvironment();
    manager = ViewportManager.getInstance();
    manager.reset();
    mainCamera = new Camera();
    Container.getInstance().registerSingleton(Singletons.MainCamera, mainCamera);
    gl = makeGl();
    renderer = { gl, sensorPos: { lat: 1 }, render: vi.fn() };
    vi.spyOn(Camera.prototype, 'draw').mockImplementation(() => undefined);
    vi.spyOn(Camera, 'calculatePMatrix').mockReturnValue(new Float32Array(16).fill(2) as never);
  });

  afterEach(() => {
    manager.reset();
    ServiceLocator.setActiveRenderCamera(null);
    vi.restoreAllMocks();
  });

  describe('cameraForInput', () => {
    it('returns the main camera when the renderer has no gl', () => {
      setRendererGl(undefined);
      manager.ensureMainViewport(mainCamera);

      expect(manager.cameraForInput(10, 10)).toBe(mainCamera);
    });

    it('returns the main viewport camera in single layout even with a gl', () => {
      setRendererGl(gl);
      manager.ensureMainViewport(mainCamera);

      expect(manager.cameraForInput(10, 10)).toBe(mainCamera);
    });

    it('falls back to the service locator camera when there is no main viewport', () => {
      setRendererGl(undefined);

      expect(manager.cameraForInput(10, 10)).toBe(ServiceLocator.getMainCamera());
    });

    it('returns the captured viewport camera first', () => {
      manager.ensureMainViewport(mainCamera);
      manager.beginInputCapture(5, 5);

      expect(manager.cameraForInput(900, 900)).toBe(mainCamera);
    });
  });

  describe('renderAll', () => {
    it('takes the legacy path in single layout: no GL state changes, null viewport', () => {
      mainCamera.viewport = { x: 1, y: 1, width: 1, height: 1 } as never;
      const scene = {} as never;

      manager.renderAll(renderer as never, scene, mainCamera);

      expect(mainCamera.viewport).toBeNull();
      expect(Camera.prototype.draw).toHaveBeenCalledWith(renderer.sensorPos);
      expect(renderer.render).toHaveBeenCalledWith(scene, mainCamera);
      expect(gl.viewport).not.toHaveBeenCalled();
      expect(gl.scissor).not.toHaveBeenCalled();
    });

    it('renders one scissored pass per visible pane and restores the canvas', () => {
      setRendererGl(gl);
      manager.ensureMainViewport(mainCamera);
      manager.setLayout(ViewportLayout.SPLIT_HORIZONTAL);
      const secondary = manager.getSecondaryViewport()!;
      const activeDuringRender: unknown[] = [];

      renderer.render.mockImplementation((_s: unknown, cam: Camera) => {
        activeDuringRender.push(cam);
      });

      manager.renderAll(renderer as never, {} as never, mainCamera);

      expect(renderer.render).toHaveBeenCalledTimes(2);
      expect(activeDuringRender).toEqual([mainCamera, secondary.camera]);
      expect(gl.clear).toHaveBeenCalledTimes(1);
      expect(gl.scissor).toHaveBeenCalledTimes(2);
      // only the secondary camera rebuilds its projection
      expect(Camera.calculatePMatrix).toHaveBeenCalledTimes(1);
      expect(Camera.calculatePMatrix).toHaveBeenCalledWith(gl, secondary.camera);
      expect(secondary.camera.projectionMatrix).toEqual(new Float32Array(16).fill(2));
      expect(renderer.projectionCameraMatrix).toBeDefined();
      // whole canvas restored at the end
      expect(gl.viewport).toHaveBeenLastCalledWith(0, 0, 1920, 1080);
      expect(gl.disable).toHaveBeenLastCalledWith(gl.SCISSOR_TEST);
    });

    it('clears the active pass after a render, so a later applyPassViewport is a no-op', () => {
      setRendererGl(gl);
      manager.ensureMainViewport(mainCamera);
      manager.setLayout(ViewportLayout.SPLIT_HORIZONTAL);
      manager.renderAll(renderer as never, {} as never, mainCamera);
      const calls = (gl.scissor as ReturnType<typeof vi.fn>).mock.calls.length;

      manager.applyPassViewport(gl);

      expect((gl.scissor as ReturnType<typeof vi.fn>).mock.calls.length).toBe(calls);
    });

    it('skips hidden panes and still clears the active pass when render throws', () => {
      setRendererGl(gl);
      manager.ensureMainViewport(mainCamera);
      manager.setLayout(ViewportLayout.SPLIT_HORIZONTAL);
      manager.getSecondaryViewport()!.isVisible = false;
      renderer.render.mockImplementationOnce(() => {
        throw new Error('boom');
      });

      expect(() => manager.renderAll(renderer as never, {} as never, mainCamera)).toThrow('boom');
      expect(renderer.render).toHaveBeenCalledTimes(1);
      const calls = (gl.scissor as ReturnType<typeof vi.fn>).mock.calls.length;

      manager.applyPassViewport(gl);
      expect((gl.scissor as ReturnType<typeof vi.fn>).mock.calls.length).toBe(calls);
    });
  });

  describe('applyPassViewport', () => {
    it('does nothing without an active pass', () => {
      manager.applyPassViewport(gl);

      expect(gl.viewport).not.toHaveBeenCalled();
      expect(gl.enable).not.toHaveBeenCalled();
    });

    it('applies the pane rect and enables the scissor test during a pass', () => {
      setRendererGl(gl);
      manager.ensureMainViewport(mainCamera);
      manager.setLayout(ViewportLayout.SPLIT_HORIZONTAL);
      const seen: unknown[] = [];

      renderer.render.mockImplementation((_s: unknown, cam: Camera) => {
        seen.push(cam.viewport);
      });
      manager.renderAll(renderer as never, {} as never, mainCamera);

      const paneCall = (gl.viewport as ReturnType<typeof vi.fn>).mock.calls.find((c) => c[2] !== 1920);

      expect(paneCall).toBeDefined();
      expect(seen[0]).toMatchObject({ x: paneCall![0], width: paneCall![2] });
      expect(gl.enable).toHaveBeenCalledWith(gl.SCISSOR_TEST);
    });

    it('leaves the main pane viewport null in PIP layout', () => {
      setRendererGl(gl);
      manager.ensureMainViewport(mainCamera);
      manager.setLayout(ViewportLayout.PIP);
      const seen: unknown[] = [];

      renderer.render.mockImplementation((_s: unknown, cam: Camera) => {
        seen.push(cam.viewport);
      });
      manager.renderAll(renderer as never, {} as never, mainCamera);

      expect(seen[0]).toBeNull();
      expect(seen[1]).not.toBeNull();
    });
  });
});
