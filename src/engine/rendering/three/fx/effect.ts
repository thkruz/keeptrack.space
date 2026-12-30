import type * as THREE from 'three/webgpu';

/**
 * Files in this folder know only three.js and each other, never the app that shows them. That way another project can
 * use them as they are. What an effect needs from the app (Sun, camera, units, pictures) comes in through its input.
 */

/** Prepares the shader of one pass without holding up the frame. Wait for each before the next. */
export type PreparePass = (object: THREE.Object3D, camera: THREE.Camera, target: THREE.RenderTarget | null) => Promise<void>;

/**
 * A three.js effect that draws pictures of its own, before the scene that uses them.
 *
 * - Its pictures follow three.js: `uv` (0, 0) is the top left corner on both graphics APIs.
 * - It owns its render targets, materials and shapes, and frees them in {@link dispose}.
 * - It keeps no state outside the object, so that two can run on one page.
 */
export interface ThreeEffect<Input> {
  /** Takes the numbers of the next picture. Comes before {@link prepare} and before each {@link render}. */
  update(input: Input): void;
  prepare(pass: PreparePass): Promise<void>;
  /** Draws the passes. `renderer.autoClear` is on, and no render target is set. */
  render(renderer: THREE.WebGPURenderer): void;
  dispose(): void;
}
