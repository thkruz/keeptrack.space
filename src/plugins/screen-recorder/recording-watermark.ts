/**
 * recording-watermark.ts - burns the KeepTrack logo and keeptrack.space into screen recordings.
 *
 * The captured display stream plays in a hidden video element; each decoded frame is copied to a
 * compositing canvas and the pre-rendered brand overlay is drawn on top (one extra drawImage per
 * frame). `canvas.captureStream()` then feeds the MediaRecorder. Audio tracks of the source pass through.
 * Any failure returns the source stream unchanged, so a recording is never lost to branding.
 * https://keeptrack.space
 */

import { drawBrandMark, getBrandLogo, preloadBrandLogo } from '@app/engine/utils/branding';

export interface WatermarkedStream {
  stream: MediaStream;
  /** Stops the frame loop and releases the hidden video and canvas. Does not stop the source tracks. */
  dispose: () => void;
}

type VideoWithFrameCallback = HTMLVideoElement & { requestVideoFrameCallback?: (cb: () => void) => number };

const FALLBACK_FPS = 30;

/** Renders the brand mark onto a transparent canvas the size of the frame (done on size change only). */
const renderOverlay = (width: number, height: number): HTMLCanvasElement | null => {
  const overlay = document.createElement('canvas');

  overlay.width = width;
  overlay.height = height;
  const ctx = overlay.getContext('2d');

  if (!ctx) {
    return null;
  }
  drawBrandMark(ctx, width, height);

  return overlay;
};

interface OverlayState {
  overlay: HTMLCanvasElement | null;
  key: string;
  hadLogo: boolean;
}

/** Canvas plus 2D context used to composite the frames, or null when canvas capture is unavailable. */
const createCompositeCanvas_ = (): { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D } | null => {
  const canvas = document.createElement('canvas');

  if (typeof canvas.captureStream !== 'function') {
    return null;
  }
  const ctx = canvas.getContext('2d', { alpha: false });

  if (!ctx) {
    return null;
  }

  return { canvas, ctx };
};

/** Frame rate of the source track, or the fallback when it reports none. */
const resolveFps_ = (settings: MediaTrackSettings): number => (settings.frameRate && settings.frameRate > 0 ? settings.frameRate : FALLBACK_FPS);

/** Hidden, muted video element that plays the source video track. */
const createSourceVideo_ = (videoTrack: MediaStreamTrack): VideoWithFrameCallback => {
  const video = document.createElement('video') as VideoWithFrameCallback;

  video.muted = true;
  video.playsInline = true;
  video.srcObject = new MediaStream([videoTrack]);

  return video;
};

/** Copies one decoded frame to the canvas and draws the brand overlay on top (no-op until the video has a size). */
const drawFrame_ = (video: HTMLVideoElement, canvas: HTMLCanvasElement, ctx: CanvasRenderingContext2D, state: OverlayState): void => {
  const w = video.videoWidth;
  const h = video.videoHeight;

  if (w > 0 && h > 0) {
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
    const hasLogo = !!getBrandLogo();
    const key = `${w}x${h}`;

    // Rebuild the overlay on resize, and once more when the logo finishes loading.
    if (key !== state.key || (hasLogo && !state.hadLogo)) {
      state.overlay = renderOverlay(w, h);
      state.key = key;
      state.hadLogo = hasLogo;
    }
    ctx.drawImage(video, 0, 0, w, h);
    if (state.overlay) {
      ctx.drawImage(state.overlay, 0, 0);
    }
  }
};

/** Queues the next frame; returns the animation-frame id, or null when the video frame callback was used. */
const requestNextFrame_ = (video: VideoWithFrameCallback, draw: () => void): number | null => {
  if (typeof video.requestVideoFrameCallback === 'function') {
    video.requestVideoFrameCallback(draw);

    return null;
  }

  return requestAnimationFrame(draw);
};

/** Sets the canvas to the source size (before the first decoded frame arrives). */
const applyInitialSize_ = (canvas: HTMLCanvasElement, settings: MediaTrackSettings): void => {
  canvas.width = settings.width ?? 1280;
  canvas.height = settings.height ?? 720;
};

/** Settings of the source video track, or an empty object when the browser reports none. */
const readTrackSettings_ = (videoTrack: MediaStreamTrack): MediaTrackSettings => videoTrack.getSettings?.() ?? {};

/** Forwards the source's audio tracks into the output stream unchanged. */
const passThroughAudio_ = (source: MediaStream, out: MediaStream): void => {
  source.getAudioTracks?.().forEach((track) => {
    out.addTrack(track);
  });
};

/** The per-frame composite loop: starts on the next video frame and runs until stopped. */
const createFrameLoop_ = (
  video: VideoWithFrameCallback,
  canvas: HTMLCanvasElement,
  ctx: CanvasRenderingContext2D,
  state: OverlayState
): { start: () => void; stop: () => void } => {
  let stopped = false;
  let rafId = 0;

  const draw = () => {
    if (stopped) {
      return;
    }
    drawFrame_(video, canvas, ctx, state);
    schedule();
  };

  const schedule = () => {
    if (stopped) {
      return;
    }
    const id = requestNextFrame_(video, draw);

    if (id !== null) {
      rafId = id;
    }
  };

  return {
    start: schedule,
    stop: () => {
      stopped = true;
      if (rafId) {
        cancelAnimationFrame(rafId);
      }
    },
  };
};

/**
 * Returns a stream whose video carries the brand mark, or null when compositing is unavailable
 * (no video track, no canvas capture, or a setup error); callers then record the source as is.
 */
export const createWatermarkedStream = (source: MediaStream, installDirectory = ''): WatermarkedStream | null => {
  try {
    const videoTrack = source.getVideoTracks?.()[0];

    if (!videoTrack || typeof document === 'undefined') {
      return null;
    }
    const composite = createCompositeCanvas_();

    if (!composite) {
      return null;
    }
    const { canvas, ctx } = composite;

    preloadBrandLogo(installDirectory);

    const settings = readTrackSettings_(videoTrack);
    const fps = resolveFps_(settings);
    const video = createSourceVideo_(videoTrack);
    const loop = createFrameLoop_(video, canvas, ctx, { overlay: null, key: '', hadLogo: false });

    applyInitialSize_(canvas, settings);
    const out = canvas.captureStream(fps);

    passThroughAudio_(source, out);
    void video.play().catch(() => undefined);
    loop.start();

    return {
      stream: out,
      dispose: () => {
        loop.stop();
        out.getVideoTracks().forEach((track) => {
          track.stop();
        });
        video.pause();
        video.srcObject = null;
      },
    };
  } catch {
    return null;
  }
};
