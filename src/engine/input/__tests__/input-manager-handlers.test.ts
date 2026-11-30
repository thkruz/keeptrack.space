/* eslint-disable dot-notation */
import { ServiceLocator } from '@app/engine/core/service-locator';
import { Engine } from '@app/engine/engine';
import { InputManager } from '@app/engine/input/input-manager';
import { lineManagerInstance } from '@app/engine/rendering/line-manager';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { vi } from 'vitest';

/* Direct tests for the helpers split out of getSatIdFromCoord, the RMB menu and the hover update. */
describe('InputManager extracted helpers', () => {
  let im: InputManager;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let imAny: any;

  beforeEach(() => {
    setupStandardEnvironment();
    im = new InputManager();
    imAny = im;
  });

  afterEach(() => {
    vi.restoreAllMocks();
    document.getElementById('j3-root')?.remove();
  });

  /** isThisNode() reads process.release.name; fake a browser for the async read branch. */
  const realReleaseName = process.release.name;
  const setNode = (isNode: boolean) => {
    Object.defineProperty(process.release, 'name', { value: isNode ? realReleaseName : '', configurable: true });
  };

  afterEach(() => setNode(true));

  const pickBox = { x0: 1, y0: 2, size: 3, cx: 0, cy: 0 };
  const makeGl = () => ({
    FRAMEBUFFER: 1,
    RGBA: 2,
    UNSIGNED_BYTE: 3,
    bindFramebuffer: vi.fn(),
    readPixels: vi.fn(),
    drawingBufferWidth: 100,
    drawingBufferHeight: 50,
  });
  const dots = { pickReadPixelBuffer: new Uint8Array(4), lastPickDrawBox: { x0: 9, y0: 9, size: 1 } };

  describe('getSatIdFromCoord', () => {
    it('returns -1 without reading when picking is unsupported', () => {
      imAny.isPickingSupported = false;

      expect(im.getSatIdFromCoord(1, 1)).toBe(-1);
      expect(imAny.forcePickRender_).toBe(false);
    });

    it('returns -1 when the read helper reports a failed read', () => {
      const gl = makeGl();

      imAny.isPickingSupported = true;
      settingsManager.isDisableGpuPicking = false;
      vi.spyOn(ServiceLocator, 'getRenderer').mockReturnValue({ gl } as never);
      vi.spyOn(ServiceLocator, 'getDotsManager').mockReturnValue({ getPickBox: () => pickBox } as never);
      const read = vi.spyOn(imAny, 'readPickBox_').mockReturnValue(false);

      expect(im.getSatIdFromCoord(5, 5)).toBe(-1);
      expect(read).toHaveBeenCalled();
      expect(imAny.forcePickRender_).toBe(true);
    });

    it('decodes against the buffered box but measures from the current cursor box', () => {
      const gl = makeGl();
      const buffered = { x0: 7, y0: 7, size: 3, cx: 1, cy: 1 };

      imAny.isPickingSupported = true;
      settingsManager.isDisableGpuPicking = false;
      imAny.pickBufferBox_ = buffered;
      vi.spyOn(ServiceLocator, 'getRenderer').mockReturnValue({ gl } as never);
      vi.spyOn(ServiceLocator, 'getDotsManager').mockReturnValue({ getPickBox: () => ({ ...pickBox, cx: 4, cy: 5 }) } as never);
      vi.spyOn(imAny, 'readPickBox_').mockReturnValue(true);
      const decode = vi.spyOn(imAny, 'decodePickBox_').mockReturnValue(42);

      expect(im.getSatIdFromCoord(5, 5)).toBe(42);
      expect(decode).toHaveBeenCalledWith({ x0: 7, y0: 7, size: 3, cx: 4, cy: 5 });
    });
  });

  describe('readPickBox_', () => {
    beforeEach(() => {
      vi.spyOn(ServiceLocator, 'getScene').mockReturnValue({ frameBuffers: { gpuPicking: {} } } as never);
    });

    it('does a sync read and records the box when async reads are not available', () => {
      const gl = makeGl();

      imAny.isAsyncWorking = false;

      expect(imAny.readPickBox_(gl, pickBox, dots)).toBe(true);
      expect(gl.readPixels).toHaveBeenCalledWith(1, 2, 3, 3, gl.RGBA, gl.UNSIGNED_BYTE, dots.pickReadPixelBuffer);
      expect(imAny.pickBufferBox_).toBe(pickBox);
      expect(imAny.pickBufferDrawBox_).toBe(dots.lastPickDrawBox);
    });

    it('starts an async read and skips the sync read when the buffer already answers for the pixel', () => {
      const gl = makeGl();

      setNode(false);
      imAny.isAsyncWorking = true;
      settingsManager.isDisableAsyncReadPixels = false;
      const start = vi.spyOn(imAny, 'startAsyncPickRead_').mockImplementation(() => undefined);

      vi.spyOn(imAny, 'isPixelBuffered_').mockReturnValue(true);
      expect(imAny.readPickBox_(gl, pickBox, dots)).toBe(true);
      expect(start).toHaveBeenCalledWith(gl, pickBox, dots, dots.lastPickDrawBox);
      expect(gl.readPixels).not.toHaveBeenCalled();

      vi.spyOn(imAny, 'isPixelBuffered_').mockReturnValue(false);
      expect(imAny.readPickBox_(gl, pickBox, dots)).toBe(true);
      expect(gl.readPixels).toHaveBeenCalledTimes(1);
      setNode(true);
    });

    it('does a sync read when async reads are switched off by the setting', () => {
      const gl = makeGl();

      setNode(false);
      imAny.isAsyncWorking = true;
      settingsManager.isDisableAsyncReadPixels = true;
      const start = vi.spyOn(imAny, 'startAsyncPickRead_');

      expect(imAny.readPickBox_(gl, pickBox, dots)).toBe(true);
      expect(start).not.toHaveBeenCalled();
      expect(gl.readPixels).toHaveBeenCalledTimes(1);
      settingsManager.isDisableAsyncReadPixels = false;
      setNode(true);
    });

    it('disables picking and returns false when the sync read throws', () => {
      const gl = makeGl();

      gl.readPixels.mockImplementation(() => {
        throw new Error('lost context');
      });
      imAny.isAsyncWorking = false;
      const disable = vi.spyOn(imAny, 'disablePicking_').mockImplementation(() => undefined);

      expect(imAny.readPickBox_(gl, pickBox, dots)).toBe(false);
      expect(disable).toHaveBeenCalled();
    });
  });

  describe('startAsyncPickRead_', () => {
    it.each([true, false])('sets or clears the buffered boxes when the read landed is %s', async (didLand) => {
      const gl = makeGl();
      const draw = { x0: 0, y0: 0, size: 1, cx: 0, cy: 0 };

      vi.spyOn(imAny, 'readPixelsAsync').mockResolvedValue(didLand);
      imAny.startAsyncPickRead_(gl, pickBox, dots, draw);
      await Promise.resolve();
      await Promise.resolve();

      expect(imAny.pickBufferBox_).toBe(didLand ? pickBox : null);
      expect(imAny.pickBufferDrawBox_).toBe(didLand ? draw : null);
    });
  });

  describe('getSatIdFromCoordNeighborhood', () => {
    it('reports picking disabled when unsupported', () => {
      imAny.isPickingSupported = false;

      expect(im.getSatIdFromCoordNeighborhood(1, 1).patchData).toBe('(picking disabled)');
    });

    it('disables picking and reports it when the read throws', () => {
      const gl = makeGl();

      gl.readPixels.mockImplementation(() => {
        throw new Error('boom');
      });
      imAny.isPickingSupported = true;
      settingsManager.isDisableGpuPicking = false;
      vi.spyOn(ServiceLocator, 'getRenderer').mockReturnValue({ gl } as never);
      vi.spyOn(ServiceLocator, 'getScene').mockReturnValue({ frameBuffers: { gpuPicking: {} } } as never);
      const disable = vi.spyOn(imAny, 'disablePicking_').mockImplementation(() => undefined);

      expect(im.getSatIdFromCoordNeighborhood(10, 10)).toEqual({ id: -1, offsetX: 0, offsetY: 0, hitCount: 0, patchData: '(picking disabled)' });
      expect(disable).toHaveBeenCalled();
    });

    it('returns the closest hit from a successful read', () => {
      const gl = makeGl();

      imAny.isPickingSupported = true;
      settingsManager.isDisableGpuPicking = false;
      vi.spyOn(ServiceLocator, 'getRenderer').mockReturnValue({ gl } as never);
      vi.spyOn(ServiceLocator, 'getScene').mockReturnValue({ frameBuffers: { gpuPicking: {} } } as never);
      gl.readPixels.mockImplementation((_x: number, _y: number, _w: number, _h: number, _f: number, _t: number, buf: Uint8Array) => {
        buf[10 * 4] = 4; // row 0, col 10 -> id 3
      });

      const result = im.getSatIdFromCoordNeighborhood(10, 10);

      expect(result.id).toBe(3);
      expect(result.hitCount).toBe(1);
    });
  });

  describe('findClosestPatchHit_', () => {
    const put = (buf: Uint8Array, w: number, row: number, col: number, id: number) => {
      const v = id + 1;
      const i = (row * w + col) * 4;

      buf[i] = v & 0xff;
      buf[i + 1] = (v >> 8) & 0xff;
      buf[i + 2] = (v >> 16) & 0xff;
    };

    it('reports no hit for an empty patch', () => {
      const result = InputManager['findClosestPatchHit_'](new Uint8Array(3 * 3 * 4), 3, 3, 1);

      expect(result.id).toBe(-1);
      expect(result.hitCount).toBe(0);
    });

    it('picks the nearest hit and flips the Y offset', () => {
      const w = 7;
      const buf = new Uint8Array(w * w * 4);

      put(buf, w, 0, 0, 5); // far corner
      put(buf, w, 4, 3, 9); // one row above centre in readPixels order
      const result = InputManager['findClosestPatchHit_'](buf, w, w, 3);

      expect(result.id).toBe(9);
      expect(result.offsetX).toBe(0);
      expect(result.offsetY).toBe(-1);
      expect(result.hitCount).toBe(2);
    });

    it('lists no more than 20 hits but still compares all of them', () => {
      const w = 7;
      const buf = new Uint8Array(w * w * 4);

      for (let r = 0; r < 4; r++) {
        for (let c = 0; c < w; c++) {
          put(buf, w, r, c, 10 + r * w + c);
        }
      }
      const result = InputManager['findClosestPatchHit_'](buf, w, w, 3);

      expect(result.hitCount).toBe(20);
      expect(result.id).toBe(10 + 3 * w + 3);
    });
  });

  describe('updateRmbItemVisibility_', () => {
    beforeEach(() => {
      document.body.insertAdjacentHTML(
        'beforeend',
        '<div id="j3-root"><li id="item-a" style="display:none"></li><li id="item-b" style="display:none"></li><li id="clear-lines-rmb" style="display:none"></li></div>'
      );
    });

    it('shows only visible ungrouped items and the clear-lines entry when lines exist', () => {
      imAny.rmbMenuItems = [
        { elementIdL1: 'item-a', isVisible: () => true },
        { elementIdL1: 'item-b', isVisible: () => false },
      ];
      vi.spyOn(lineManagerInstance, 'lines', 'get').mockReturnValue([{}] as never);

      imAny.updateRmbItemVisibility_({});

      expect(document.getElementById('item-a')!.style.display).toBe('block');
      expect(document.getElementById('item-b')!.style.display).not.toBe('block');
      expect(document.getElementById('clear-lines-rmb')!.style.display).toBe('block');
    });

    it('keeps the clear-lines entry hidden with no lines', () => {
      imAny.rmbMenuItems = [{ elementIdL1: 'item-a', isVisible: () => true }];
      vi.spyOn(lineManagerInstance, 'lines', 'get').mockReturnValue([] as never);

      imAny.updateRmbItemVisibility_({});

      expect(document.getElementById('clear-lines-rmb')!.style.display).not.toBe('block');
    });
  });

  describe('updateMouseSat_', () => {
    const cam = { state: { mouseX: 3, mouseY: 4 } };

    it('follows the search hover satellite when one is set', () => {
      vi.spyOn(ServiceLocator, 'getUiManager').mockReturnValue({ searchHoverSatId: 12 } as never);

      imAny.updateMouseSat_(cam);

      expect(imAny.mouse.mouseSat).toBe(12);
    });

    it('clears mouseSat when the pointer is off the canvas', () => {
      vi.spyOn(ServiceLocator, 'getUiManager').mockReturnValue({ searchHoverSatId: -1 } as never);
      settingsManager.isMobileModeEnabled = false;
      imAny.isPointerOverCanvas = false;
      imAny.mouse.mouseSat = 5;

      imAny.updateMouseSat_(cam);

      expect(imAny.mouse.mouseSat).toBe(-1);
    });

    it('picks under the cursor once more than 100 ms have passed, otherwise keeps the value', () => {
      vi.spyOn(ServiceLocator, 'getUiManager').mockReturnValue({ searchHoverSatId: -1 } as never);
      settingsManager.isMobileModeEnabled = false;
      imAny.isPointerOverCanvas = true;
      const pick = vi.spyOn(im, 'getSatIdFromCoord').mockReturnValue(77);

      imAny.lastUpdateTime = Date.now();
      imAny.mouse.mouseSat = 1;
      imAny.updateMouseSat_(cam);
      expect(imAny.mouse.mouseSat).toBe(1);

      imAny.lastUpdateTime = Date.now() - 500;
      imAny.updateMouseSat_(cam);
      expect(pick).toHaveBeenCalledWith(3, 4);
      expect(imAny.mouse.mouseSat).toBe(77);
    });

    it('does nothing in mobile mode', () => {
      vi.spyOn(ServiceLocator, 'getUiManager').mockReturnValue({ searchHoverSatId: -1 } as never);
      settingsManager.isMobileModeEnabled = true;
      imAny.mouse.mouseSat = 9;

      imAny.updateMouseSat_(cam);

      expect(imAny.mouse.mouseSat).toBe(9);
      settingsManager.isMobileModeEnabled = false;
    });
  });

  describe('update', () => {
    const cam = (isDragging: boolean) => ({ state: { isDragging, mouseX: 1, mouseY: 2 } });

    beforeEach(() => {
      settingsManager.isMobileModeEnabled = false;
      imAny.updateHoverDelay = 0;
    });

    it('lowers the throttle limit when the frame rate is high and stops at zero', () => {
      vi.spyOn(Engine, 'isFpsAboveLimit').mockReturnValue(true);
      vi.spyOn(ServiceLocator, 'getViewportManager').mockReturnValue({ getInputCamera: () => cam(true) } as never);

      imAny.updateHoverDelayLimit = 2;
      im.update();
      expect(imAny.updateHoverDelayLimit).toBe(1);
      imAny.updateHoverDelayLimit = 0;
      im.update();
      expect(imAny.updateHoverDelayLimit).toBe(0);
    });

    it('uses the small limit between 15 and 30 fps and the big limit below 15 fps', () => {
      vi.spyOn(ServiceLocator, 'getViewportManager').mockReturnValue({ getInputCamera: () => cam(true) } as never);
      settingsManager.updateHoverDelayLimitSmall = 3;
      settingsManager.updateHoverDelayLimitBig = 9;

      vi.spyOn(Engine, 'isFpsAboveLimit').mockImplementation((_dt, fps) => fps === 15);
      im.update();
      expect(imAny.updateHoverDelayLimit).toBe(3);

      vi.spyOn(Engine, 'isFpsAboveLimit').mockReturnValue(false);
      im.update();
      expect(imAny.updateHoverDelayLimit).toBe(9);
    });

    it('does not count toward a hover pick while dragging or in mobile mode', () => {
      vi.spyOn(Engine, 'isFpsAboveLimit').mockReturnValue(true);
      const pick = vi.spyOn(imAny, 'updateMouseSat_').mockImplementation(() => undefined);

      vi.spyOn(ServiceLocator, 'getViewportManager').mockReturnValue({ getInputCamera: () => cam(true) } as never);
      im.update();
      expect(imAny.updateHoverDelay).toBe(0);

      vi.spyOn(ServiceLocator, 'getViewportManager').mockReturnValue({ getInputCamera: () => cam(false) } as never);
      settingsManager.isMobileModeEnabled = true;
      im.update();
      expect(imAny.updateHoverDelay).toBe(0);
      expect(pick).not.toHaveBeenCalled();
    });

    it('runs the hover pick once the delay reaches the limit and resets the counter', () => {
      vi.spyOn(Engine, 'isFpsAboveLimit').mockReturnValue(true);
      const camera = cam(false);

      vi.spyOn(ServiceLocator, 'getViewportManager').mockReturnValue({ getInputCamera: () => camera } as never);
      const pick = vi.spyOn(imAny, 'updateMouseSat_').mockImplementation(() => undefined);

      imAny.updateHoverDelayLimit = 3;
      im.update();
      expect(pick).not.toHaveBeenCalled();
      expect(imAny.updateHoverDelay).toBe(1);

      imAny.updateHoverDelayLimit = 3;
      im.update();
      expect(pick).toHaveBeenCalledWith(camera);
      expect(imAny.updateHoverDelay).toBe(0);
    });
  });

  describe('init', () => {
    beforeEach(() => {
      document.body.insertAdjacentHTML('beforeend', '<div id=j3-root><canvas id=keeptrack-canvas></canvas></div>');
      vi.spyOn(imAny.mouse, 'init').mockImplementation(() => undefined);
      vi.spyOn(imAny.touch, 'init').mockImplementation(() => undefined);
      vi.spyOn(imAny.keyboard, 'init').mockImplementation(() => undefined);
    });

    afterEach(() => {
      settingsManager.disableWindowTouchMove = false;
      settingsManager.disableNormalEvents = false;
      settingsManager.disableDefaultContextMenu = false;
      settingsManager.startWithFocus = false;
      settingsManager.isDisableAsyncReadPixels = false;
      window.oncontextmenu = null;
    });

    it('initialises the three input handlers with the canvas', () => {
      settingsManager.disableNormalEvents = false;
      settingsManager.disableDefaultContextMenu = false;
      window.oncontextmenu = null;

      im.init();

      expect(imAny.mouse.init).toHaveBeenCalledWith(document.getElementById('keeptrack-canvas'));
      expect(imAny.touch.init).toHaveBeenCalledWith(document.getElementById('keeptrack-canvas'));
      expect(imAny.keyboard.init).toHaveBeenCalled();
      expect(window.oncontextmenu).toBeNull();
    });

    it('applies the optional settings', () => {
      const add = vi.spyOn(window, 'addEventListener');

      settingsManager.disableWindowTouchMove = true;
      settingsManager.disableDefaultContextMenu = true;
      settingsManager.startWithFocus = true;
      settingsManager.isDisableAsyncReadPixels = true;
      imAny.isAsyncWorking = true;

      im.init();

      expect(add).toHaveBeenCalledWith('touchmove', expect.any(Function), { passive: false });
      const evt = { preventDefault: vi.fn(), stopPropagation: vi.fn() };

      expect(window.oncontextmenu?.(evt as never)).toBe(false);
      expect(evt.preventDefault).toHaveBeenCalled();
      expect(evt.stopPropagation).toHaveBeenCalled();
      expect(document.getElementById('keeptrack-canvas')!.tabIndex).toBe(0);
      expect(imAny.isAsyncWorking).toBe(false);
    });
  });
});
