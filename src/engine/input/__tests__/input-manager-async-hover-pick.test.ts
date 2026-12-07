import { ServiceLocator } from '@app/engine/core/service-locator';
import { InputManager } from '@app/engine/input/input-manager';
import { AsyncPickReader } from '@app/engine/input/input-manager/async-pick-reader';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { vi } from 'vitest';

const TIMEOUT_EXPIRED = 0x911b;
const ALREADY_SIGNALED = 0x911a;
const WAIT_FAILED = 0x911d;

/** A WebGL2 context mock with just the calls the pick paths make. The fence answers with `status`. */
const makeGl = () => {
  const state = { status: TIMEOUT_EXPIRED, lost: false, pixelId: 0 };
  const gl = {
    state,
    FRAMEBUFFER: 1,
    RGBA: 2,
    UNSIGNED_BYTE: 3,
    PIXEL_PACK_BUFFER: 0x88eb,
    STREAM_READ: 0x88e1,
    SYNC_GPU_COMMANDS_COMPLETE: 0x9117,
    TIMEOUT_EXPIRED,
    ALREADY_SIGNALED,
    WAIT_FAILED,
    drawingBufferWidth: 100,
    drawingBufferHeight: 50,
    isContextLost: vi.fn(() => state.lost),
    createBuffer: vi.fn(() => ({ kind: 'pbo' })),
    deleteBuffer: vi.fn(),
    bindBuffer: vi.fn(),
    bufferData: vi.fn(),
    bindFramebuffer: vi.fn(),
    readPixels: vi.fn(),
    fenceSync: vi.fn((): object | null => ({ kind: 'sync' })),
    flush: vi.fn(),
    clientWaitSync: vi.fn(() => state.status),
    deleteSync: vi.fn(),
    // The first pixel encodes the id + 1 in its red byte, as the picking shader does
    getBufferSubData: vi.fn((_t: number, _o: number, dst: Uint8Array) => {
      dst.fill(0);
      dst[0] = state.pixelId + 1;
    }),
  };

  return gl;
};

describe('AsyncPickReader', () => {
  it('reports no support without fenceSync (WebGL1)', () => {
    const gl = makeGl() as Partial<ReturnType<typeof makeGl>>;

    delete gl.fenceSync;
    expect(AsyncPickReader.isSupported(gl as never)).toBe(false);
    expect(AsyncPickReader.isSupported(null)).toBe(false);
    expect(AsyncPickReader.isSupported(makeGl() as never)).toBe(true);
  });

  it('reads into a pixel-pack buffer behind a fence and copies out only once it signals', () => {
    const gl = makeGl();
    const reader = new AsyncPickReader<string>();
    const fb = { kind: 'fb' };
    const dst = new Uint8Array(4 * 3 * 3);

    expect(reader.start(gl as never, fb as never, 1, 2, 3, 'meta')).toBe(true);
    expect(gl.bindFramebuffer).toHaveBeenCalledWith(gl.FRAMEBUFFER, fb);
    expect(gl.bufferData).toHaveBeenCalledWith(gl.PIXEL_PACK_BUFFER, 36, gl.STREAM_READ);
    expect(gl.readPixels).toHaveBeenCalledWith(1, 2, 3, 3, gl.RGBA, gl.UNSIGNED_BYTE, 0);
    expect(gl.flush).toHaveBeenCalled();
    expect(reader.isPending).toBe(true);
    expect(reader.pendingMeta).toBe('meta');

    expect(reader.poll(gl as never, dst)).toBe('pending');
    expect(gl.clientWaitSync).toHaveBeenCalledWith(expect.anything(), 0, 0);
    expect(gl.getBufferSubData).not.toHaveBeenCalled();

    gl.state.status = ALREADY_SIGNALED;
    gl.state.pixelId = 4;
    expect(reader.poll(gl as never, dst)).toBe('ready');
    expect(dst[0]).toBe(5);
    expect(gl.deleteSync).toHaveBeenCalledTimes(1);
    expect(reader.isPending).toBe(false);
    expect(reader.poll(gl as never, dst)).toBe('idle');
  });

  it('keeps one read in flight and reuses its buffer', () => {
    const gl = makeGl();
    const reader = new AsyncPickReader();

    expect(reader.start(gl as never, null, 0, 0, 3, null)).toBe(true);
    expect(reader.start(gl as never, null, 0, 0, 3, null)).toBe(false);
    expect(gl.readPixels).toHaveBeenCalledTimes(1);

    gl.state.status = ALREADY_SIGNALED;
    reader.poll(gl as never, new Uint8Array(36));
    expect(reader.start(gl as never, null, 0, 0, 3, null)).toBe(true);
    expect(gl.createBuffer).toHaveBeenCalledTimes(1);
  });

  it('orphans the pixel-pack storage before every reused read so the driver sees no write-fence-write', () => {
    const gl = makeGl();
    const reader = new AsyncPickReader();
    const calls: string[] = [];

    gl.bufferData.mockImplementation(() => calls.push('bufferData'));
    gl.readPixels.mockImplementation(() => calls.push('readPixels'));
    gl.getBufferSubData.mockImplementation(() => calls.push('getBufferSubData'));

    reader.start(gl as never, null, 0, 0, 3, null);
    gl.state.status = ALREADY_SIGNALED;
    reader.poll(gl as never, new Uint8Array(36));
    reader.start(gl as never, null, 0, 0, 3, null);
    reader.poll(gl as never, new Uint8Array(36));
    reader.start(gl as never, null, 0, 0, 2, null);

    expect(gl.createBuffer).toHaveBeenCalledTimes(1);
    expect(calls).toEqual(['bufferData', 'readPixels', 'getBufferSubData', 'bufferData', 'readPixels', 'getBufferSubData', 'bufferData', 'readPixels']);
  });

  it('drops the pending read on context loss and recreates the buffer afterwards', () => {
    const gl = makeGl();
    const reader = new AsyncPickReader();

    reader.start(gl as never, null, 0, 0, 3, null);
    gl.state.lost = true;
    expect(reader.poll(gl as never, new Uint8Array(36))).toBe('lost');
    expect(reader.isPending).toBe(false);
    expect(reader.start(gl as never, null, 0, 0, 3, null)).toBe(false);

    gl.state.lost = false;
    expect(reader.start(gl as never, null, 0, 0, 3, null)).toBe(true);
    expect(gl.createBuffer).toHaveBeenCalledTimes(2);
  });

  it('refuses to start when fenceSync returns null and fails on WAIT_FAILED', () => {
    const gl = makeGl();
    const reader = new AsyncPickReader();

    gl.fenceSync.mockReturnValueOnce(null);
    expect(reader.start(gl as never, null, 0, 0, 3, null)).toBe(false);
    expect(reader.isPending).toBe(false);

    expect(reader.start(gl as never, null, 0, 0, 3, null)).toBe(true);
    gl.state.status = WAIT_FAILED;
    expect(reader.poll(gl as never, new Uint8Array(36))).toBe('failed');
    expect(reader.isPending).toBe(false);
  });
});

describe('InputManager asynchronous hover pick', () => {
  let im: InputManager;
  let imAny: any;
  let gl: ReturnType<typeof makeGl>;
  const cam = { state: { mouseX: 10, mouseY: 10, isDragging: false } };
  const dots = {
    pickReadPixelBuffer: new Uint8Array(4 * 3 * 3),
    lastPickDrawBox: null as null | { x0: number; y0: number; size: number; cx: number; cy: number },
    // 3x3 box centred on the cursor, y measured from the bottom like the real one
    getPickBox: (_gl: unknown, x: number, y: number) => ({ x0: x - 1, y0: y - 1, size: 3, cx: x, cy: y }),
  };

  /** isThisNode() reads process.release.name; fake a browser so the async branch is allowed. */
  const realReleaseName = process.release.name;
  const setNode = (isNode: boolean) => {
    Object.defineProperty(process.release, 'name', { value: isNode ? realReleaseName : '', configurable: true });
  };

  beforeEach(() => {
    setupStandardEnvironment();
    setNode(false);
    im = new InputManager();
    imAny = im;
    gl = makeGl();
    cam.state.mouseX = 10;
    cam.state.mouseY = 10;
    cam.state.isDragging = false;
    dots.lastPickDrawBox = dots.getPickBox(null, 10, 10);
    settingsManager.isAsyncHoverPickEnabled = true;
    settingsManager.isDisableAsyncReadPixels = false;
    settingsManager.isDisableGpuPicking = false;
    settingsManager.isMobileModeEnabled = false;
    imAny.isPickingSupported = true;
    imAny.isPointerOverCanvas = true;
    imAny.lastUpdateTime = 0;
    vi.spyOn(ServiceLocator, 'getRenderer').mockReturnValue({ gl } as never);
    vi.spyOn(ServiceLocator, 'getDotsManager').mockReturnValue(dots as never);
    vi.spyOn(ServiceLocator, 'getScene').mockReturnValue({ frameBuffers: { gpuPicking: { kind: 'fb' } } } as never);
    vi.spyOn(ServiceLocator, 'getUiManager').mockReturnValue({ searchHoverSatId: -1 } as never);
    vi.spyOn(ServiceLocator, 'getViewportManager').mockReturnValue(null as never);
    vi.spyOn(ServiceLocator, 'getMainCamera').mockReturnValue(cam as never);
    // Decode = red byte of the first pixel minus one (the mock writes id + 1 there)
    vi.spyOn(imAny, 'decodePickBox_').mockImplementation(() => dots.pickReadPixelBuffer[0] - 1);
  });

  afterEach(() => {
    setNode(true);
    vi.restoreAllMocks();
    settingsManager.isAsyncHoverPickEnabled = true;
  });

  /** One frame of the hover path: poll, then maybe start a read (what update() does). */
  const frame = () => {
    imAny.hoverFrame_++;
    imAny.pollAsyncHoverPick_();
    imAny.updateMouseSat_(cam);
  };

  it('uses the synchronous read when the flag is off', () => {
    settingsManager.isAsyncHoverPickEnabled = false;
    const sync = vi.spyOn(im, 'getSatIdFromCoord').mockReturnValue(33);

    frame();

    expect(sync).toHaveBeenCalledWith(10, 10);
    expect(imAny.mouse.mouseSat).toBe(33);
    expect(gl.fenceSync).not.toHaveBeenCalled();
  });

  it('uses the synchronous read when isDisableAsyncReadPixels is set', () => {
    settingsManager.isDisableAsyncReadPixels = true;
    const sync = vi.spyOn(im, 'getSatIdFromCoord').mockReturnValue(33);

    frame();

    expect(sync).toHaveBeenCalled();
    expect(gl.fenceSync).not.toHaveBeenCalled();
  });

  it('issues one read, reports nothing until the fence signals, then delivers the id', () => {
    const sync = vi.spyOn(im, 'getSatIdFromCoord');

    imAny.mouse.mouseSat = -1;
    gl.state.pixelId = 42;
    frame();

    expect(gl.readPixels).toHaveBeenCalledWith(9, 9, 3, 3, gl.RGBA, gl.UNSIGNED_BYTE, 0);
    expect(gl.fenceSync).toHaveBeenCalledTimes(1);
    expect(imAny.forcePickRender_).toBe(true);
    expect(imAny.mouse.mouseSat).toBe(-1);

    frame();
    frame();
    expect(gl.getBufferSubData).not.toHaveBeenCalled();
    expect(imAny.mouse.mouseSat).toBe(-1);

    gl.state.status = ALREADY_SIGNALED;
    frame();

    expect(imAny.mouse.mouseSat).toBe(42);
    expect(sync).not.toHaveBeenCalled();
    expect(im.asyncHoverPickStats).toMatchObject({ started: 1, delivered: 1, dropped: 0, delayFramesTotal: 3, delayFramesMax: 3 });
  });

  it('does not start a second read while one is in flight, even past the 100 ms gate', () => {
    frame();
    imAny.lastUpdateTime = 0;
    frame();
    imAny.lastUpdateTime = 0;
    frame();

    expect(gl.readPixels).toHaveBeenCalledTimes(1);
    expect(gl.fenceSync).toHaveBeenCalledTimes(1);
  });

  it('clears the pending read on context loss and recreates the buffer for the next read', () => {
    frame();
    expect(imAny.asyncHoverPick_.isPending).toBe(true);

    imAny.onContextLost_();
    expect(imAny.asyncHoverPick_.isPending).toBe(false);

    gl.state.status = ALREADY_SIGNALED;
    imAny.lastUpdateTime = 0;
    frame();

    expect(gl.getBufferSubData).not.toHaveBeenCalled();
    expect(gl.createBuffer).toHaveBeenCalledTimes(2);
    expect(imAny.asyncHoverPick_.isPending).toBe(true);
  });

  it('drops a delivered result whose pick context was lost mid-flight', () => {
    frame();
    gl.state.lost = true;
    frame();

    expect(imAny.asyncHoverPick_.isPending).toBe(false);
    expect(im.asyncHoverPickStats.dropped).toBe(1);
    expect(gl.getBufferSubData).not.toHaveBeenCalled();
  });

  it('falls back to the synchronous read when fenceSync is unavailable', () => {
    const gl1 = gl as Partial<typeof gl>;

    delete gl1.fenceSync;
    const sync = vi.spyOn(im, 'getSatIdFromCoord').mockReturnValue(7);

    frame();

    expect(sync).toHaveBeenCalledWith(10, 10);
    expect(imAny.mouse.mouseSat).toBe(7);
    expect(im.asyncHoverPickStats.fallbacks).toBe(1);
  });

  it('falls back to the synchronous read for good after a WAIT_FAILED', () => {
    const sync = vi.spyOn(im, 'getSatIdFromCoord').mockReturnValue(8);

    frame();
    gl.state.status = WAIT_FAILED;
    frame();

    expect(imAny.isAsyncHoverPickBroken_).toBe(true);
    expect(sync).toHaveBeenCalledTimes(1);
    expect(imAny.mouse.mouseSat).toBe(8);
  });

  it('drops a result when the cursor has left its box and reissues; delivers the issue-time id after repeated drops', () => {
    gl.state.pixelId = 5;
    imAny.mouse.mouseSat = -1;
    frame();

    // Cursor moves 20 px before the fence signals: the bytes no longer cover it
    cam.state.mouseX = 30;
    gl.state.status = ALREADY_SIGNALED;
    frame();
    expect(imAny.mouse.mouseSat).toBe(-1);
    expect(im.asyncHoverPickStats.dropped).toBe(1);
    // The gate reopened, so the same frame issued a fresh read at the new position
    expect(gl.readPixels).toHaveBeenLastCalledWith(29, 9, 3, 3, gl.RGBA, gl.UNSIGNED_BYTE, 0);

    // The picking pass follows the cursor, so the next reads cover drawn pixels
    cam.state.mouseX = 50;
    dots.lastPickDrawBox = dots.getPickBox(null, 50, 10);
    frame();
    expect(im.asyncHoverPickStats.dropped).toBe(2);

    cam.state.mouseX = 70;
    frame();
    expect(imAny.mouse.mouseSat).toBe(5);
    expect(im.asyncHoverPickStats.delivered).toBe(1);
  });

  it('never delivers an issue-time result from pixels the picking pass had not drawn', () => {
    gl.state.status = ALREADY_SIGNALED;
    imAny.mouse.mouseSat = -1;
    // Draw box stuck far from every read: all three results are dropped
    dots.lastPickDrawBox = dots.getPickBox(null, 90, 40);
    for (const x of [20, 40, 60, 80]) {
      cam.state.mouseX = x;
      frame();
    }

    expect(im.asyncHoverPickStats.delivered).toBe(0);
    expect(imAny.mouse.mouseSat).toBe(-1);
  });

  it('keeps the 100 ms gate after a drop when the cursor has not moved since the read', () => {
    gl.state.status = ALREADY_SIGNALED;
    // Draw box elsewhere, cursor parked: the result is dropped but re-reading would not help
    dots.lastPickDrawBox = dots.getPickBox(null, 90, 40);
    frame();
    const gate = imAny.lastUpdateTime;

    frame();

    expect(im.asyncHoverPickStats.dropped).toBe(1);
    expect(imAny.lastUpdateTime).toBe(gate);
    expect(gl.readPixels).toHaveBeenCalledTimes(1);
  });

  it('ignores a result when the pointer has left the canvas', () => {
    gl.state.pixelId = 5;
    imAny.mouse.mouseSat = -1;
    frame();
    imAny.isPointerOverCanvas = false;
    gl.state.status = ALREADY_SIGNALED;
    frame();

    expect(imAny.mouse.mouseSat).toBe(-1);
    expect(im.asyncHoverPickStats.delivered).toBe(0);
  });

  it('clears the hover when the cursor sits outside its own pick box (top row under the old mapping)', () => {
    // The pre-fix getPickBox put a top-row cursor on GL row height (50), outside its clamped box
    const realGetPickBox = dots.getPickBox;

    dots.getPickBox = (_gl: unknown, x: number) => ({ x0: x - 1, y0: 47, size: 3, cx: x, cy: 50 });
    try {
      imAny.mouse.mouseSat = 7;
      gl.state.pixelId = 7;
      frame();
      gl.state.status = ALREADY_SIGNALED;
      frame();

      expect(imAny.mouse.mouseSat).toBe(-1);
      expect(imAny.asyncHoverPick_.isPending).toBe(false);
    } finally {
      dots.getPickBox = realGetPickBox;
    }
  });

  it('abandons a read whose fence never signals after 120 polls, reads synchronously and keeps using async reads', () => {
    const sync = vi.spyOn(im, 'getSatIdFromCoord').mockReturnValue(11);

    imAny.mouse.mouseSat = -1;
    frame();
    for (let i = 0; i < 119; i++) {
      frame();
    }
    expect(imAny.asyncHoverPick_.isPending).toBe(true);
    expect(sync).not.toHaveBeenCalled();

    frame();
    expect(imAny.asyncHoverPick_.isPending).toBe(false);
    expect(gl.deleteSync).toHaveBeenCalledTimes(1);
    expect(sync).toHaveBeenCalledWith(10, 10);
    expect(imAny.mouse.mouseSat).toBe(11);
    expect(im.asyncHoverPickStats.timeouts).toBe(1);
    expect(imAny.isAsyncHoverPickBroken_).toBe(false);

    // Next pick past the gate goes back to the fenced read
    imAny.lastUpdateTime = 0;
    frame();
    expect(gl.fenceSync).toHaveBeenCalledTimes(2);
    expect(imAny.asyncHoverPick_.isPending).toBe(true);
  });

  it('discards a pending read when the drawing buffer is resized', () => {
    gl.state.pixelId = 5;
    imAny.mouse.mouseSat = -1;
    frame();
    gl.drawingBufferHeight = 60;
    gl.state.status = ALREADY_SIGNALED;
    frame();

    expect(gl.getBufferSubData).not.toHaveBeenCalled();
    expect(gl.deleteSync).toHaveBeenCalledTimes(1);
    expect(im.asyncHoverPickStats.dropped).toBe(1);
    expect(imAny.mouse.mouseSat).toBe(-1);
    // The gate reopened, so a fresh read at the new size started in the same frame
    expect(gl.fenceSync).toHaveBeenCalledTimes(2);
  });

  it('discards a pending read when the picking framebuffer is replaced', () => {
    const scene = { frameBuffers: { gpuPicking: { kind: 'fb' } as object } };

    vi.spyOn(ServiceLocator, 'getScene').mockReturnValue(scene as never);
    frame();
    scene.frameBuffers.gpuPicking = { kind: 'fb2' };
    gl.state.status = ALREADY_SIGNALED;
    frame();

    expect(gl.getBufferSubData).not.toHaveBeenCalled();
    expect(im.asyncHoverPickStats.dropped).toBe(1);
  });

  it('uses the synchronous read once the cached async read has failed (isAsyncWorking false)', () => {
    im.isAsyncWorking = false;
    const sync = vi.spyOn(im, 'getSatIdFromCoord').mockReturnValue(3);

    frame();

    expect(sync).toHaveBeenCalled();
    expect(gl.fenceSync).not.toHaveBeenCalled();
  });
});
