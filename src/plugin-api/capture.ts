/**
 * Main view capture (Plugin API 2.0, v14). A plugin that renders the main canvas into an image (the exposure
 * simulator) prepares a capture before it changes anything, enters capture mode with the size it wants, and disposes
 * the handle when done. The handle owns the renderer and scene state a capture changes: canvas size and viewport,
 * the capture flag, the world shift override and the dot position and in-view buffers. Plugins no longer write
 * `renderer.isCapturing`, `renderer.domElement.width/height`, `scene.worldShiftOverride` or the dot buffers.
 *
 * Availability: needs the renderer, scene and dots manager (after the app has started). Before that
 * `prepareMainViewCapture` throws {@link PluginApiUnavailableError}.
 *
 * Stability: stable from Plugin API 2.0.
 */

import type { Disposable } from '@app/engine/core/disposable';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { EventBus } from '@app/engine/events/event-bus';
import { EventBusEvent } from '@app/engine/events/event-bus-events';
import { PluginApiUnavailableError } from './catalog-commands';

export interface MainViewCaptureSize {
  /** Output width in device pixels, a positive integer. */
  width: number;
  /** Output height in device pixels, a positive integer. */
  height: number;
}

export interface MainViewCapture extends Disposable {
  /**
   * Enters capture mode: sets the capture flag (the game loop and position worker messages stand down), emits
   * `captureStart` once, resizes the canvas and viewport, and pins the world shift to the origin so dots stay in
   * ECI coordinates. The line overlay is taken off the view for the capture (the lines are put back by `dispose`). Throws if already begun or disposed, or for a size that is not a positive integer.
   */
  begin(size: MainViewCaptureSize): void;
  /** Puts the canvas size and viewport back early (before the camera projection is rebuilt). Safe to repeat. */
  restoreCanvasSize(): void;
  /**
   * Restores everything the capture changed, in order: canvas, world shift, dot buffers, then leaves capture mode
   * puts back the lines `begin` took off the view (ahead of any line drawn meanwhile), and emits `captureEnd` once. Safe to call twice. Without `begin` it still restores the snapshot (a capture that failed half-way) but emits no `captureEnd`.
   */
  dispose(): void;
}

const isPositiveInt_ = (n: unknown): n is number => typeof n === 'number' && Number.isSafeInteger(n) && n > 0;

/**
 * Snapshots the state a capture changes, without changing anything yet. Call it before the plugin saves its own
 * state, then `begin` once the plugin has saved everything else.
 */
export function prepareMainViewCapture(): MainViewCapture {
  const renderer = ServiceLocator.getRenderer();
  const scene = ServiceLocator.getScene();
  const dotsManager = ServiceLocator.getDotsManager();

  if (!renderer || !scene || !dotsManager) {
    throw new PluginApiUnavailableError('prepareMainViewCapture: the renderer is not ready; call it after the app has started.');
  }
  const canvas = renderer.domElement;
  const savedWidth = canvas.width;
  const savedHeight = canvas.height;
  const savedWorldShiftOverride = scene.worldShiftOverride;
  const savedInView = dotsManager.inViewData ? new Int8Array(dotsManager.inViewData) : null;
  const savedPositions = dotsManager.positionData ? new Float32Array(dotsManager.positionData) : null;
  let state: 'prepared' | 'capturing' | 'disposed' = 'prepared';
  let canvasRestored = true;
  let hiddenLines: ReturnType<typeof ServiceLocator.getLineManager>['lines'] = [];

  const restoreCanvasSize = (): void => {
    if (canvasRestored) {
      return;
    }
    canvas.width = savedWidth;
    canvas.height = savedHeight;
    renderer.gl.viewport(0, 0, savedWidth, savedHeight);
    canvasRestored = true;
  };

  return {
    begin(size: MainViewCaptureSize): void {
      if (state !== 'prepared') {
        throw new Error(`MainViewCapture.begin: capture is already ${state}`);
      }
      if (!isPositiveInt_(size?.width) || !isPositiveInt_(size?.height)) {
        throw new RangeError('MainViewCapture.begin: width and height must be positive integers');
      }
      state = 'capturing';
      renderer.isCapturing = true;
      EventBus.getInstance().emit(EventBusEvent.captureStart);
      canvas.width = size.width;
      canvas.height = size.height;
      renderer.gl.viewport(0, 0, size.width, size.height);
      canvasRestored = false;
      scene.worldShiftOverride = [0, 0, 0];
      // The capture frames show no line overlay. The host keeps the lines, so they are back when the capture ends.
      const lineManager = ServiceLocator.getLineManager();

      if (lineManager?.lines && lineManager.lines.length > 0) {
        hiddenLines = [...lineManager.lines];
        lineManager.clear();
      }
    },
    restoreCanvasSize,
    dispose(): void {
      if (state === 'disposed') {
        return;
      }
      const wasCapturing = state === 'capturing';

      state = 'disposed';
      restoreCanvasSize();
      scene.worldShiftOverride = savedWorldShiftOverride;
      if (savedInView && dotsManager.inViewData) {
        dotsManager.inViewData.set(savedInView);
      }
      // Dots hidden or hand-propagated during the capture come back now, not on the next worker message.
      if (savedPositions && dotsManager.positionData?.length === savedPositions.length) {
        dotsManager.positionData.set(savedPositions);
      }
      const lineManager = ServiceLocator.getLineManager();

      if (wasCapturing && lineManager && hiddenLines.length > 0) {
        const drawnMeanwhile = [...(lineManager.lines ?? [])];

        lineManager.clear();
        for (const line of [...hiddenLines, ...drawnMeanwhile]) {
          lineManager.add(line);
        }
        hiddenLines = [];
      }
      // Leave capture mode last so the game loop and worker messages resume with every piece of state back.
      renderer.isCapturing = false;
      if (wasCapturing) {
        EventBus.getInstance().emit(EventBusEvent.captureEnd);
      }
    },
  };
}

/**
 * Whether a screenshot is resizing the canvas off-screen right now: true when any `altCanvasResize` listener reports
 * it. A camera mode or overlay that frames itself around the page chrome keeps a plain centred framing while it is.
 *
 * Availability: always callable; false when no listener is registered. Stability: stable from Plugin API 2.0.
 */
export function isScreenshotCanvasResizing(): boolean {
  return EventBus.getInstance().methods.altCanvasResize();
}

/**
 * Whether any `screenshotShouldCropSquare` listener asks the next screenshot to be cropped to a 1:1 square.
 *
 * Availability: always callable; false when no listener is registered. Stability: stable from Plugin API 2.0.
 */
export function isSquareScreenshotRequested(): boolean {
  return EventBus.getInstance().methods.screenshotShouldCropSquare();
}
