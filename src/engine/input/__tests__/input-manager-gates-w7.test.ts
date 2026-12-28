import { CameraType } from '@app/engine/camera/camera-type';
import { SolarBody } from '@app/engine/core/interfaces';
import { PluginRegistry } from '@app/engine/core/plugin-registry';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { InputManager } from '@app/engine/input/input-manager';
import * as groups from '@app/engine/plugins/components/context-menu/context-menu-groups';
import { errorManagerInstance } from '@app/engine/utils/errorManager';
import { Milliseconds } from '@ootk/src/main';
import { captureSelectionRequests, mockPrimaryFocus } from '@test/environment/selection-requests';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { vi } from 'vitest';

/* Branch coverage for the pick-buffer helpers, async GL readback and right-click menu helpers. */
describe('InputManager gates W7', () => {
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
    document.getElementById('w7-root')?.remove();
  });

  it('skips picking throughout a pinch and forces the first draw after release', () => {
    settingsManager.isDisableGpuPicking = false;
    im.touch.isPinching = true;
    im.markPickActivity();
    expect(im.isPickingRenderNeeded()).toBe(false);
    expect(im.isPickBufferStaleAfterPinch).toBe(true);

    im.touch.isPinching = false;
    imAny.lastPickActivityMs_ = 0;
    vi.spyOn(imAny, 'hasCameraMoved_').mockReturnValue(false);
    expect(im.isPickingRenderNeeded()).toBe(true);
    expect(im.isPickBufferStaleAfterPinch).toBe(false);
    expect(im.isPickingRenderNeeded()).toBe(false);
  });

  it('skips orientation changes regardless of input source and refreshes when rotation ends', () => {
    settingsManager.isDisableGpuPicking = false;
    const camera = ServiceLocator.getMainCamera();
    const view = new Float32Array(16);

    Object.defineProperty(camera, 'matrixWorldInverse', { configurable: true, value: view });
    im.markPickActivity();
    expect(im.isPickingRenderNeeded(camera)).toBe(true);
    view[0] = 0.9;
    expect(im.isPickingRenderNeeded(camera)).toBe(false);
    view[1] = 0.1;
    expect(im.isPickingRenderNeeded(camera)).toBe(false);
    expect(im.isPickingRenderNeeded(camera)).toBe(true);
  });

  describe('hasCameraMoved_', () => {
    const withMatrix = (m: Float32Array) => {
      vi.spyOn(ServiceLocator, 'getRenderer').mockReturnValue({ projectionCameraMatrix: m } as never);
    };

    it('reports movement on the first frame and stores the matrix', () => {
      withMatrix(new Float32Array(16).fill(1));

      expect(imAny.hasCameraMoved_()).toBe(true);
      expect(Array.from(imAny.lastPickCamMatrix_)).toEqual(new Array(16).fill(1));
    });

    it('reports no movement for an identical matrix', () => {
      const m = new Float32Array(16).fill(2);

      withMatrix(m);
      imAny.hasCameraMoved_();

      expect(imAny.hasCameraMoved_()).toBe(false);
    });

    it('reports movement when one element changed and remembers the new matrix', () => {
      const m = new Float32Array(16).fill(2);

      withMatrix(m);
      imAny.hasCameraMoved_();
      m[15] = 3;

      expect(imAny.hasCameraMoved_()).toBe(true);
      expect(imAny.lastPickCamMatrix_[15]).toBe(3);
      expect(imAny.hasCameraMoved_()).toBe(false);
    });
  });

  describe('clientWaitAsync', () => {
    const makeGl = (results: number[]) => {
      const seq = [...results];

      return {
        WAIT_FAILED: 0x911d,
        TIMEOUT_EXPIRED: 0x911b,
        clientWaitSync: vi.fn(() => seq.shift()),
      };
    };

    it('resolves immediately when the fence has signalled', async () => {
      const gl = makeGl([0x911c]);

      await expect(InputManager.clientWaitAsync(gl as never, {} as never, 0, 1 as Milliseconds)).resolves.toBe('Async Resolved!');
      expect(gl.clientWaitSync).toHaveBeenCalledTimes(1);
    });

    it('rejects when the wait failed', async () => {
      const gl = makeGl([0x911d]);

      await expect(InputManager.clientWaitAsync(gl as never, {} as never, 0, 1 as Milliseconds)).rejects.toThrow('Async Rejected!');
    });

    it('polls again after a timeout until the fence signals', async () => {
      vi.useFakeTimers();
      const gl = makeGl([0x911b, 0x911b, 0x911c]);
      const pending = InputManager.clientWaitAsync(gl as never, {} as never, 0, 1 as Milliseconds);

      await vi.advanceTimersByTimeAsync(10);

      await expect(pending).resolves.toBe('Async Resolved!');
      expect(gl.clientWaitSync).toHaveBeenCalledTimes(3);
      vi.useRealTimers();
    });
  });

  describe('getBufferSubDataAsync', () => {
    const makeGl = (sync: unknown) => ({
      SYNC_GPU_COMMANDS_COMPLETE: 1,
      WAIT_FAILED: 0x911d,
      TIMEOUT_EXPIRED: 0x911b,
      fenceSync: vi.fn(() => sync),
      flush: vi.fn(),
      clientWaitSync: vi.fn(() => 0x911c),
      deleteSync: vi.fn(),
      bindBuffer: vi.fn(),
      getBufferSubData: vi.fn(),
    });

    it('throws when no fence can be created', async () => {
      const gl = makeGl(null);

      await expect(InputManager.getBufferSubDataAsync(gl as never, 1, {} as never, 0, new Uint8Array(4))).rejects.toThrow('Failed to create sync object');
    });

    it('reads without offset arguments by default and unbinds afterwards', async () => {
      const gl = makeGl({});
      const out = new Uint8Array(4);

      const res = await InputManager.getBufferSubDataAsync(gl as never, 7, 'buf' as never, 8, out);

      expect(res).toBe(out);
      expect(gl.flush).toHaveBeenCalledTimes(1);
      expect(gl.deleteSync).toHaveBeenCalledTimes(1);
      expect(gl.getBufferSubData).toHaveBeenCalledWith(7, 8, out);
      expect(gl.bindBuffer).toHaveBeenNthCalledWith(1, 7, 'buf');
      expect(gl.bindBuffer).toHaveBeenLastCalledWith(7, null);
    });

    it('passes only dstOffset when no length is given', async () => {
      const gl = makeGl({});
      const out = new Uint8Array(4);

      await InputManager.getBufferSubDataAsync(gl as never, 7, 'buf' as never, 8, out, 2);

      expect(gl.getBufferSubData).toHaveBeenCalledWith(7, 8, out, 2);
    });

    it('passes dstOffset and length together', async () => {
      const gl = makeGl({});
      const out = new Uint8Array(4);

      await InputManager.getBufferSubDataAsync(gl as never, 7, 'buf' as never, 8, out, 2, 3);

      expect(gl.getBufferSubData).toHaveBeenCalledWith(7, 8, out, 2, 3);
    });
  });

  describe('showDropdownSubMenu', () => {
    const setMetrics = (el: HTMLElement, m: Record<string, number>) => {
      for (const [k, v] of Object.entries(m)) {
        Object.defineProperty(el, k, { configurable: true, value: v });
      }
    };
    let parent: HTMLElement;
    let sub: HTMLElement;
    let canvas: HTMLCanvasElement;

    beforeEach(() => {
      parent = document.createElement('div');
      sub = document.createElement('div');
      canvas = document.createElement('canvas');
    });

    it('opens to the right of the parent in the left half of the canvas', () => {
      setMetrics(canvas, { clientWidth: 1000, clientHeight: 0 });
      setMetrics(parent, { offsetLeft: 100, offsetTop: 50, offsetWidth: 200 });
      setMetrics(sub, { offsetWidth: 150, offsetTop: 50, offsetHeight: 0 });

      InputManager.showDropdownSubMenu(parent, sub, canvas);

      expect(sub.style.left).toBe('300px');
      expect(sub.style.top).toBe('50px');
      expect(sub.style.display).toBe('block');
      expect(sub.style.position).toBe('absolute');
    });

    it('opens to the left of the parent in the right half and offsets by element1', () => {
      setMetrics(canvas, { clientWidth: 1000, clientHeight: 0 });
      setMetrics(parent, { offsetLeft: 800, offsetTop: 50, offsetWidth: 200 });
      setMetrics(sub, { offsetWidth: 150, offsetTop: 70, offsetHeight: 0 });
      const item = document.createElement('div');

      setMetrics(item, { offsetTop: 20 });

      InputManager.showDropdownSubMenu(parent, sub, canvas, item);

      expect(sub.style.left).toBe('650px');
      expect(sub.style.top).toBe('70px');
    });

    it('falls back to a 160 px step when layout reports zero widths', () => {
      setMetrics(canvas, { clientWidth: 1000, clientHeight: 0 });
      setMetrics(parent, { offsetLeft: 100, offsetTop: 50, offsetWidth: 0 });
      setMetrics(sub, { offsetWidth: 0, offsetTop: 50, offsetHeight: 0 });

      InputManager.showDropdownSubMenu(parent, sub, canvas);

      expect(sub.style.left).toBe('260px');
    });

    it('hides the submenu when it resolved to the top of the page', () => {
      setMetrics(canvas, { clientWidth: 1000, clientHeight: 800 });
      setMetrics(parent, { offsetLeft: 100, offsetTop: 0, offsetWidth: 200 });
      setMetrics(sub, { offsetWidth: 150, offsetTop: 0, offsetHeight: 100 });

      InputManager.showDropdownSubMenu(parent, sub, canvas);

      expect(sub.style.display).toBe('none');
    });

    it('slides a tall submenu up so it ends at the canvas bottom', () => {
      setMetrics(canvas, { clientWidth: 1000, clientHeight: 500 });
      setMetrics(parent, { offsetLeft: 100, offsetTop: 400, offsetWidth: 200 });
      setMetrics(sub, { offsetWidth: 150, offsetTop: 400, offsetHeight: 300 });

      InputManager.showDropdownSubMenu(parent, sub, canvas);

      expect(sub.style.top).toBe('200px');
    });

    it('clamps the slid-up top at zero when the submenu is taller than the canvas', () => {
      setMetrics(canvas, { clientWidth: 1000, clientHeight: 200 });
      setMetrics(parent, { offsetLeft: 100, offsetTop: 100, offsetWidth: 200 });
      setMetrics(sub, { offsetWidth: 150, offsetTop: 100, offsetHeight: 300 });

      InputManager.showDropdownSubMenu(parent, sub, canvas);

      expect(sub.style.top).toBe('0px');
    });

    it('leaves a submenu that fits inside the canvas where it is', () => {
      setMetrics(canvas, { clientWidth: 1000, clientHeight: 500 });
      setMetrics(parent, { offsetLeft: 100, offsetTop: 100, offsetWidth: 200 });
      setMetrics(sub, { offsetWidth: 150, offsetTop: 100, offsetHeight: 100 });

      InputManager.showDropdownSubMenu(parent, sub, canvas);

      expect(sub.style.top).toBe('100px');
    });
  });

  describe('boxContains_', () => {
    const box = { x0: 10, y0: 20, size: 5, cx: 12, cy: 22 };
    const contains = (b: unknown, x: number, y: number): boolean => imAny.constructor.boxContains_(b, x, y);

    it('is false for a null box', () => {
      expect(contains(null, 10, 20)).toBe(false);
    });

    it('includes the low edges and excludes the high edges', () => {
      expect(contains(box, 10, 20)).toBe(true);
      expect(contains(box, 14, 24)).toBe(true);
      expect(contains(box, 15, 22)).toBe(false);
      expect(contains(box, 12, 25)).toBe(false);
    });

    it('excludes points before the box on either axis', () => {
      expect(contains(box, 9, 22)).toBe(false);
      expect(contains(box, 12, 19)).toBe(false);
    });
  });

  describe('decodePickBox_', () => {
    const idPixel = (buf: Uint8Array, offset: number, id: number) => {
      const v = id + 1;

      buf[offset] = v & 0xff;
      buf[offset + 1] = (v >> 8) & 0xff;
      buf[offset + 2] = (v >> 16) & 0xff;
    };

    const setup = (numObjects: number, buf: Uint8Array) => {
      vi.spyOn(ServiceLocator, 'getDotsManager').mockReturnValue({ pickReadPixelBuffer: buf } as never);
      vi.spyOn(ServiceLocator, 'getCatalogManager').mockReturnValue({ numObjects } as never);
    };

    it('returns -1 when every pixel is empty or out of range', () => {
      const buf = new Uint8Array(2 * 2 * 4); // all zero decodes to id -1

      idPixel(buf, 0, 500); // beyond numObjects

      setup(10, buf);

      expect(imAny.decodePickBox_({ x0: 0, y0: 0, size: 2, cx: 0, cy: 0 })).toBe(-1);
    });

    it('returns the only id found', () => {
      const buf = new Uint8Array(2 * 2 * 4);

      idPixel(buf, 4 * 3, 7);
      setup(10, buf);

      expect(imAny.decodePickBox_({ x0: 0, y0: 0, size: 2, cx: 0, cy: 0 })).toBe(7);
    });

    it('keeps the nearest pixel per id and resolves overlaps by dot centre', () => {
      const buf = new Uint8Array(2 * 2 * 4);

      idPixel(buf, 0, 3); // distance 0 from cursor
      idPixel(buf, 4, 3); // same id, farther: must not replace the nearer sample
      idPixel(buf, 8, 4);
      setup(10, buf);
      // id 4 has the closer dot centre, even though id 3 is nearer in pixels
      vi.spyOn(imAny, 'getPickCentre_').mockImplementation((id: unknown) => (id === 4 ? { x: 0, y: 0 } : { x: 50, y: 50 }));

      expect(imAny.decodePickBox_({ x0: 0, y0: 0, size: 2, cx: 0, cy: 0 })).toBe(4);
    });

    it('leaves out dots behind the body that the camera is at', () => {
      const buf = new Uint8Array(2 * 2 * 4);
      const usualBody = settingsManager.centerBody;
      const moon = [380_000, 0, 0];

      idPixel(buf, 0, 1); // Under the cursor, but behind the Moon
      idPixel(buf, 12, 2);
      vi.spyOn(ServiceLocator, 'getDotsManager').mockReturnValue({
        pickReadPixelBuffer: buf,
        positionData: new Float32Array([0, 0, 0, 7000, 0, 0, 385_000, 9000, 0]),
      } as never);
      vi.spyOn(ServiceLocator, 'getCatalogManager').mockReturnValue({ numObjects: 10, getObject: () => ({}) } as never);
      vi.spyOn(ServiceLocator, 'getScene').mockReturnValue({ worldShift: moon.map((x) => -x), getBodyById: () => ({ position: moon, RADIUS: 1737.4 }) } as never);
      vi.spyOn(ServiceLocator, 'getMainCamera').mockReturnValue({ cameraType: CameraType.FIXED_TO_EARTH, getCamPos: () => [5000, 0, 0] } as never);
      settingsManager.centerBody = SolarBody.Moon;
      try {
        expect(imAny.decodePickBox_({ x0: 0, y0: 0, size: 2, cx: 0, cy: 0 })).toBe(2);
        settingsManager.centerBody = SolarBody.Earth;
        expect(imAny.decodePickBox_({ x0: 0, y0: 0, size: 2, cx: 0, cy: 0 })).toBe(1);
      } finally {
        settingsManager.centerBody = usualBody;
      }
    });

    it('looks for stars around the camera and not around the Earth', () => {
      const usualBody = settingsManager.centerBody;
      const planet = [5e9, 0, 0];

      vi.spyOn(ServiceLocator, 'getScene').mockReturnValue({ worldShift: planet.map((x) => -x), getBodyById: () => ({ position: planet, RADIUS: 60_000 }) } as never);
      vi.spyOn(ServiceLocator, 'getMainCamera').mockReturnValue({ cameraType: CameraType.FIXED_TO_EARTH, getCamPos: () => [100_000, 0, 0] } as never);
      // Beside the planet, and behind it
      const positionData = new Float32Array([0, 1e7, 0, -1e7, 0, 0]);

      settingsManager.centerBody = SolarBody.Saturn;
      try {
        vi.spyOn(ServiceLocator, 'getDotsManager').mockReturnValue({ positionData, starIndex1: 0, starIndex2: 1 } as never);
        const isHidden = imAny.hiddenByCenterBody_(ServiceLocator.getMainCamera());

        expect([isHidden(0), isHidden(1)]).toEqual([false, true]);
      } finally {
        settingsManager.centerBody = usualBody;
      }
    });

    it('lets a later, nearer sample of the same id win', () => {
      const buf = new Uint8Array(2 * 2 * 4);

      idPixel(buf, 4, 5); // (col 1, row 0): distance 1 from cursor at (0,0)
      idPixel(buf, 0, 5); // (col 0, row 0): distance 0
      idPixel(buf, 12, 6); // (col 1, row 1): distance 2
      setup(10, buf);
      vi.spyOn(imAny, 'getPickCentre_').mockReturnValue(null);

      // No centres: pixel distance breaks the tie, so id 5 (distance 0) wins
      expect(imAny.decodePickBox_({ x0: 0, y0: 0, size: 2, cx: 0, cy: 0 })).toBe(5);
    });
  });

  describe('getPickCentre_', () => {
    const stub = (opts: { camType?: CameraType; obj?: unknown; screen?: { x: number; y: number; error: boolean } }) => {
      vi.spyOn(ServiceLocator, 'getMainCamera').mockReturnValue({ cameraType: opts.camType ?? CameraType.DEFAULT } as never);
      vi.spyOn(ServiceLocator, 'getCatalogManager').mockReturnValue({ getObject: () => opts.obj ?? null } as never);
      vi.spyOn(ServiceLocator, 'getRenderer').mockReturnValue({
        gl: { drawingBufferWidth: 2000, drawingBufferHeight: 1000 },
        getScreenCoords: () => opts.screen ?? { x: 0, y: 0, error: false },
      } as never);
    };

    it('is null in polar view because the GPU reprojects there', () => {
      stub({ camType: CameraType.POLAR_VIEW, obj: {} });
      expect(imAny.getPickCentre_(1)).toBeNull();
    });

    it('is null when the id has no object', () => {
      stub({ obj: null });
      expect(imAny.getPickCentre_(1)).toBeNull();
    });

    it('is null when the object cannot be projected', () => {
      stub({ obj: {}, screen: { x: 1, y: 1, error: true } });
      expect(imAny.getPickCentre_(1)).toBeNull();
    });

    it('is null when the window has no size', () => {
      stub({ obj: {}, screen: { x: 1, y: 1, error: false } });
      const w = window.innerWidth;

      Object.defineProperty(window, 'innerWidth', { configurable: true, value: 0 });
      try {
        expect(imAny.getPickCentre_(1)).toBeNull();
      } finally {
        Object.defineProperty(window, 'innerWidth', { configurable: true, value: w });
      }
    });

    it('is null when the window has no height', () => {
      stub({ obj: {}, screen: { x: 1, y: 1, error: false } });
      const h = window.innerHeight;

      Object.defineProperty(window, 'innerHeight', { configurable: true, value: 0 });
      try {
        expect(imAny.getPickCentre_(1)).toBeNull();
      } finally {
        Object.defineProperty(window, 'innerHeight', { configurable: true, value: h });
      }
    });

    it('scales screen coordinates to drawing-buffer pixels with y from the bottom', () => {
      stub({ obj: {}, screen: { x: window.innerWidth / 2, y: window.innerHeight / 4, error: false } });

      expect(imAny.getPickCentre_(1)).toEqual({ x: 1000, y: 750 });
    });

    it('uses the camera and the place of the pane in a split view', () => {
      stub({ obj: {}, screen: { x: window.innerWidth / 2, y: window.innerHeight / 4, error: false } });
      const setCamera = vi.spyOn(ServiceLocator, 'setActiveRenderCamera');
      const camera = { cameraType: CameraType.DEFAULT };

      expect(imAny.getPickCentre_(1, { camera, rect: { x: 1000, y: 100, width: 800, height: 400 } })).toEqual({ x: 1400, y: 400 });
      expect(setCamera.mock.calls).toEqual([[camera], [null]]);
    });
  });

  describe('disablePicking_', () => {
    it('turns picking off and warns once with the error message', () => {
      const warn = vi.spyOn(errorManagerInstance, 'warn').mockImplementation(() => undefined);

      imAny.disablePicking_(new Error('boom'));
      imAny.disablePicking_('second');

      expect(im.isPickingSupported).toBe(false);
      expect(im.isAsyncWorking).toBe(false);
      expect(warn).toHaveBeenCalledTimes(1);
      expect(warn.mock.calls[0][0]).toContain('boom');
    });

    it('stringifies non-Error values', () => {
      const warn = vi.spyOn(errorManagerInstance, 'warn').mockImplementation(() => undefined);

      imAny.disablePicking_('plain text');

      expect(warn.mock.calls[0][0]).toContain('plain text');
    });
  });

  describe('groupToggleTimeItem_', () => {
    it('does nothing when no group menu was created', () => {
      const add = vi.spyOn(groups, 'addContextMenuGroupLevel1').mockImplementation(() => undefined);

      im.rmbMenuItems = [];
      imAny.groupToggleTimeItem_();

      expect(add).not.toHaveBeenCalled();
      expect(im.rmbMenuItems).toHaveLength(0);
    });

    it('does nothing when the toggle-time element is missing', () => {
      const add = vi.spyOn(groups, 'addContextMenuGroupLevel1').mockImplementation(() => undefined);

      document.getElementById('toggle-time-rmb')?.remove();
      im.rmbMenuItems = [{ isGroup: true, group: 'more' } as never];
      imAny.groupToggleTimeItem_();

      expect(add).not.toHaveBeenCalled();
      expect(im.rmbMenuItems).toHaveLength(1);
    });

    it('moves the pause-clock entry into the More group', () => {
      const add = vi.spyOn(groups, 'addContextMenuGroupLevel1').mockImplementation(() => undefined);
      const register = vi.spyOn(groups, 'registerContextMenuGroup').mockImplementation(() => undefined);

      document.getElementById('toggle-time-rmb')?.remove();
      document.body.insertAdjacentHTML('beforeend', '<div id="w7-root"><li id="toggle-time-rmb">Pause</li></div>');
      im.rmbMenuItems = [{ isGroup: true, group: 'more' } as never];

      imAny.groupToggleTimeItem_();

      const el = document.getElementById('toggle-time-rmb');

      expect(add).toHaveBeenCalledWith('more', 'toggle-time-rmb', 1000, el, false);
      expect(im.rmbMenuItems).toHaveLength(2);
      expect(im.rmbMenuItems[1]).toMatchObject({ elementIdL1: 'toggle-time-rmb', group: 'more', isRmbOnEarth: true, isRmbOffEarth: true, isRmbOnSat: true });
      expect(im.rmbMenuItems[1].isVisible?.({} as never)).toBe(true);
      expect(register).toHaveBeenCalledWith(im.rmbMenuItems, 'more');
    });
  });

  describe('buildRmbContext', () => {
    const select = (selectedSat: number | undefined) => {
      mockPrimaryFocus(selectedSat ?? -1);
    };

    beforeEach(() => {
      vi.spyOn(ServiceLocator, 'getCatalogManager').mockReturnValue({ getObject: (id: number) => (id === 5 ? { id: 5 } : null) } as never);
    });

    it('reports earth when the cursor has a valid lat/lon', () => {
      select(undefined);
      imAny.mouse.latLon = { lat: 10, lon: 20 };

      expect(im.buildRmbContext()).toEqual({ surface: 'earth', targetId: -1, target: null, hasPrimarySelection: false });
    });

    it('reports space when there is no lat/lon', () => {
      select(undefined);
      imAny.mouse.latLon = undefined;

      expect(im.buildRmbContext().surface).toBe('space');
    });

    it.each([[{ lat: NaN, lon: 1 }], [{ lat: 1, lon: NaN }]])('reports space when a coordinate is NaN (%o)', (latLon) => {
      select(undefined);
      imAny.mouse.latLon = latLon;

      expect(im.buildRmbContext().surface).toBe('space');
    });

    it('resolves the clicked object and a primary selection', () => {
      select(3);
      imAny.mouse.latLon = { lat: 1, lon: 1 };

      expect(im.buildRmbContext(5)).toEqual({ surface: 'earth', targetId: 5, target: { id: 5 }, hasPrimarySelection: true });
    });

    it('drops the target id when the clicked object does not exist', () => {
      select(-1);
      imAny.mouse.latLon = { lat: 1, lon: 1 };

      const ctx = im.buildRmbContext(99);

      expect(ctx.targetId).toBe(-1);
      expect(ctx.target).toBeNull();
      expect(ctx.hasPrimarySelection).toBe(false);
    });
  });

  describe('isItemVisibleLegacy_', () => {
    const isVisible = (item: unknown, ctx: unknown): boolean => imAny.constructor.isItemVisibleLegacy_(item, ctx);

    it('shows on-satellite items whenever an object was clicked', () => {
      expect(isVisible({ isRmbOnSat: true, isRmbOnEarth: false, isRmbOffEarth: false }, { surface: 'space', target: {} })).toBe(true);
    });

    it('falls through to the surface flags when no object was clicked', () => {
      expect(isVisible({ isRmbOnSat: true, isRmbOnEarth: false, isRmbOffEarth: true }, { surface: 'space', target: null })).toBe(true);
      expect(isVisible({ isRmbOnSat: true, isRmbOnEarth: true, isRmbOffEarth: false }, { surface: 'space', target: null })).toBe(false);
    });

    it('uses the earth flag on the earth surface', () => {
      expect(isVisible({ isRmbOnSat: false, isRmbOnEarth: true, isRmbOffEarth: false }, { surface: 'earth', target: {} })).toBe(true);
      expect(isVisible({ isRmbOnSat: false, isRmbOnEarth: false, isRmbOffEarth: true }, { surface: 'earth', target: null })).toBe(false);
    });
  });
});
