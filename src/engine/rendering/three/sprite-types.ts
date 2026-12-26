/** What callers hand to {@link SpriteLayer}. No three.js here, so engine code can import it freely. */

/** A picture with one or more sprites in it. Keep one object per picture: the layer recognizes it by identity. */
export interface SpriteImage {
  /** Replace the canvas to change the picture. */
  canvas: OffscreenCanvas;
  /** Pixels with less alpha are not drawn. */
  minAlpha: number;
}

export interface SpriteStyle {
  /** A picture, or a shape that the shader draws in the color of the sprite */
  look: SpriteImage | 'glow' | 'pin';
  /**
   * - none: drawn over everything
   * - test: hidden behind what is closer
   * - write: also hides what is drawn later and is farther away
   */
  depth: 'none' | 'test' | 'write';
}

/** Collects sprites. {@link anchor} and {@link tint} hold for all following {@link quad} calls. */
export interface SpriteWriter {
  /** Point in the scene, world shift included. `pullKm` moves the sprite toward the camera for the depth test only. */
  anchor(x: number, y: number, z: number, pullKm: number): void;
  tint(r: number, g: number, b: number, a: number): void;
  /**
   * Position of the lower left corner relative to the anchor, and size, as parts of the view (1 = its full width or height).
   * `u0`, `v0` is the upper left corner in the picture, `u1`, `v1` the lower right one.
   */
  quad(x: number, y: number, width: number, height: number, u0?: number, v0?: number, u1?: number, v1?: number): void;
}
