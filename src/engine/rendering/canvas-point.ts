import type { CanvasSurface } from '@app/engine/rendering/graphics-device';

/**
 * Drawing-buffer pixels per CSS pixel on each axis (settingsManager.canvasPixelRatio, or a high-resolution picture).
 * A canvas with no layout (hidden, off the page, unit tests) gives null.
 */
export const canvasScale = (surface: CanvasSurface): { x: number; y: number } | null => {
  const width = surface.canvas?.clientWidth ?? 0;
  const height = surface.canvas?.clientHeight ?? 0;

  return width > 0 && height > 0 ? { x: surface.drawingBufferWidth / width, y: surface.drawingBufferHeight / height } : null;
};

/** A pointer position (CSS pixels from the top left corner of the canvas) in drawing-buffer pixels, still from the top left. */
export const toDrawingBuffer = (surface: CanvasSurface, x: number, y: number): { x: number; y: number } => {
  const scale = canvasScale(surface);

  return scale ? { x: x * scale.x, y: y * scale.y } : { x, y };
};
