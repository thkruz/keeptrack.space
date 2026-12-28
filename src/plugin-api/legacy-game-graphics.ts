import { ServiceLocator } from '@app/engine/core/service-locator';

/** The unmigrated game can request a real WebGL2 context only. */
export function requireMainGl(): WebGL2RenderingContext {
  if (__EDITION__ !== 'kruczek-space') {
    throw new Error('Legacy GL access is limited to the game edition');
  }
  const gl = ServiceLocator.getRenderer()?.gl;
  if (!gl) {
    throw new Error('The game requires native WebGL2 until its Three.js migration is complete');
  }
  return gl;
}

/** The game draws to the canvas. Three.js owns offscreen targets. */
export function getMainPostProcessingBuffer(): null {
  return null;
}
