import { drawBrandMark, getBrandLogo, preloadBrandLogo } from '@app/engine/utils/branding';
import { createWatermarkedStream } from '../recording-watermark';

vi.mock('@app/engine/utils/branding', () => ({
  drawBrandMark: vi.fn(),
  getBrandLogo: vi.fn(() => null),
  preloadBrandLogo: vi.fn(),
}));

// The facade re-exports these from the mocked module; overlay the mock so plugin code importing through
// '@keeptrack/plugin-api' still sees it (test/environment/facade-overlay.ts).
vi.mock('@keeptrack/plugin-api', async (importOriginal) => {
  const { overlayFacade } = await import('@test/environment/facade-overlay');

  return overlayFacade(await importOriginal<object>(), [
    [await import('@app/engine/utils/branding'), { drawBrandMark: 'drawBrandMark', getBrandLogo: 'getBrandLogo', preloadBrandLogo: 'preloadBrandLogo' }],
  ]);
});

interface FakeCanvas {
  width: number;
  height: number;
  captureStream?: (fps: number) => unknown;
  getContext: ReturnType<typeof vi.fn>;
}

describe('createWatermarkedStream', () => {
  const realCreate = document.createElement.bind(document);
  let ctx: { drawImage: ReturnType<typeof vi.fn> };
  let composite: FakeCanvas;
  let compositeHandedOut: boolean;
  let overlays: FakeCanvas[];
  let video: Record<string, unknown>;
  let outTrack: { stop: ReturnType<typeof vi.fn> };
  let out: { getVideoTracks: () => unknown[]; addTrack: ReturnType<typeof vi.fn> };
  let captureFps: number | undefined;
  let frameCallbacks: (() => void)[];
  let rafCallbacks: (() => void)[];

  const makeSource = (settings: MediaTrackSettings | undefined, audio: unknown[] = []) => {
    const track = settings === undefined ? { stop: vi.fn() } : { getSettings: () => settings, stop: vi.fn() };

    return { getVideoTracks: () => [track], getAudioTracks: () => audio } as unknown as MediaStream;
  };

  beforeEach(() => {
    ctx = { drawImage: vi.fn() };
    overlays = [];
    compositeHandedOut = false;
    outTrack = { stop: vi.fn() };
    out = { getVideoTracks: () => [outTrack], addTrack: vi.fn() };
    captureFps = undefined;
    frameCallbacks = [];
    rafCallbacks = [];
    composite = {
      width: 0,
      height: 0,
      captureStream: (fps: number) => {
        captureFps = fps;

        return out;
      },
      getContext: vi.fn(() => ctx),
    };
    video = {
      videoWidth: 0,
      videoHeight: 0,
      play: vi.fn(() => Promise.resolve()),
      pause: vi.fn(),
      requestVideoFrameCallback: (cb: () => void) => frameCallbacks.push(cb),
    };
    vi.stubGlobal(
      'MediaStream',
      class {
        constructor(public tracks: unknown[]) {}
      }
    );
    vi.stubGlobal('requestAnimationFrame', (cb: () => void) => rafCallbacks.push(cb));
    vi.stubGlobal('cancelAnimationFrame', vi.fn());
    vi.spyOn(document, 'createElement').mockImplementation(((tag: string) => {
      if (tag === 'video') {
        return video;
      }
      if (tag === 'canvas') {
        if (!compositeHandedOut) {
          compositeHandedOut = true;

          return composite;
        }
        const overlay: FakeCanvas = { width: 0, height: 0, getContext: vi.fn(() => ctx) };

        overlays.push(overlay);

        return overlay;
      }

      return realCreate(tag);
    }) as typeof document.createElement);
    vi.mocked(drawBrandMark).mockClear();
    vi.mocked(preloadBrandLogo).mockClear();
    vi.mocked(getBrandLogo).mockReturnValue(null);
  });

  afterEach(() => {
    vi.mocked(document.createElement).mockRestore();
    vi.unstubAllGlobals();
  });

  it('returns null when the source has no video track', () => {
    expect(createWatermarkedStream({ getVideoTracks: () => [] } as unknown as MediaStream)).toBeNull();
  });

  it('returns null when canvas capture is unavailable', () => {
    delete composite.captureStream;

    expect(createWatermarkedStream(makeSource({}))).toBeNull();
  });

  it('returns null when the 2d context is unavailable', () => {
    composite.getContext.mockReturnValue(null);

    expect(createWatermarkedStream(makeSource({}))).toBeNull();
  });

  it('returns null when setup throws', () => {
    video.play = () => {
      throw new Error('boom');
    };

    expect(createWatermarkedStream(makeSource({}))).toBeNull();
  });

  it('captures at the track frame rate and sizes the canvas to the track', () => {
    const result = createWatermarkedStream(makeSource({ frameRate: 60, width: 1920, height: 1080 }), '/base');

    expect(result?.stream).toBe(out);
    expect(captureFps).toBe(60);
    expect(composite.width).toBe(1920);
    expect(composite.height).toBe(1080);
    expect(preloadBrandLogo).toHaveBeenCalledWith('/base');
  });

  it('falls back to 30 fps and 1280x720 when the track reports neither', () => {
    createWatermarkedStream(makeSource({ frameRate: 0 }));

    expect(captureFps).toBe(30);
    expect(composite.width).toBe(1280);
    expect(composite.height).toBe(720);
  });

  it('copes with a track that has no getSettings', () => {
    createWatermarkedStream(makeSource(undefined));

    expect(captureFps).toBe(30);
  });

  it('passes the source audio tracks through to the output stream', () => {
    const a1 = { kind: 'audio', id: 1 };
    const a2 = { kind: 'audio', id: 2 };

    createWatermarkedStream(makeSource({}, [a1, a2]));

    expect(out.addTrack.mock.calls).toEqual([[a1], [a2]]);
  });

  it('draws nothing while the video has no size yet', () => {
    createWatermarkedStream(makeSource({}));

    frameCallbacks.shift()!();

    expect(ctx.drawImage).not.toHaveBeenCalled();
  });

  it('draws the frame and then the overlay, resizing the canvas to the video', () => {
    createWatermarkedStream(makeSource({}));
    video.videoWidth = 640;
    video.videoHeight = 360;

    frameCallbacks.shift()!();

    expect(composite.width).toBe(640);
    expect(composite.height).toBe(360);
    expect(drawBrandMark).toHaveBeenCalledTimes(1);
    expect(ctx.drawImage).toHaveBeenNthCalledWith(1, video, 0, 0, 640, 360);
    expect(ctx.drawImage).toHaveBeenNthCalledWith(2, overlays[0], 0, 0);
  });

  it('keeps the overlay across frames of the same size and rebuilds it on resize', () => {
    createWatermarkedStream(makeSource({}));
    video.videoWidth = 640;
    video.videoHeight = 360;

    frameCallbacks.shift()!();
    frameCallbacks.shift()!();
    expect(drawBrandMark).toHaveBeenCalledTimes(1);

    video.videoWidth = 800;
    video.videoHeight = 450;
    frameCallbacks.shift()!();

    expect(drawBrandMark).toHaveBeenCalledTimes(2);
  });

  it('rebuilds the overlay once when the logo finishes loading', () => {
    createWatermarkedStream(makeSource({}));
    video.videoWidth = 640;
    video.videoHeight = 360;

    frameCallbacks.shift()!();
    vi.mocked(getBrandLogo).mockReturnValue({} as HTMLImageElement);
    frameCallbacks.shift()!();
    frameCallbacks.shift()!();

    expect(drawBrandMark).toHaveBeenCalledTimes(2);
  });

  it('draws the bare frame when the overlay canvas has no 2d context', () => {
    createWatermarkedStream(makeSource({}));
    video.videoWidth = 640;
    video.videoHeight = 360;
    vi.mocked(document.createElement).mockImplementation((() => ({ width: 0, height: 0, getContext: () => null })) as never);

    frameCallbacks.shift()!();

    expect(ctx.drawImage).toHaveBeenCalledTimes(1);
    expect(drawBrandMark).not.toHaveBeenCalled();
  });

  it('uses requestAnimationFrame when the video has no frame callback', () => {
    delete video.requestVideoFrameCallback;

    createWatermarkedStream(makeSource({}));
    expect(rafCallbacks).toHaveLength(1);

    rafCallbacks.shift()!();
    expect(rafCallbacks).toHaveLength(1);
  });

  it('dispose stops the loop, the output tracks and the hidden video', () => {
    const result = createWatermarkedStream(makeSource({}))!;

    result.dispose();

    expect(outTrack.stop).toHaveBeenCalledTimes(1);
    expect(video.pause).toHaveBeenCalledTimes(1);
    expect(video.srcObject).toBeNull();

    const pending = frameCallbacks.length;

    frameCallbacks.shift()!();
    expect(frameCallbacks).toHaveLength(pending - 1);
  });

  it('dispose cancels the pending animation frame when requestAnimationFrame drove the loop', () => {
    delete video.requestVideoFrameCallback;
    const result = createWatermarkedStream(makeSource({}))!;

    result.dispose();

    expect(cancelAnimationFrame).toHaveBeenCalledTimes(1);
  });
});
