/** What the Sun needs to draw with three.js while the engine keeps its own context state. No three.js here. */
import type { SunOccluder } from './sun';

/** Same factor as in the occlusion shader, so that the edge of a body does not cover the light around it. */
const SHRINK = 0.99;

/**
 * Place of a black body, as the occlusion shader computes it: shrunk about the origin of the scene, then shifted.
 * @param offset added after the shrink (km)
 */
export const occluderMatrix = (model: ArrayLike<number>, offset: ArrayLike<number> = [0, 0, 0]): number[] => {
  const out = Array.from(model);

  for (let column = 0; column < 4; column++) {
    for (let row = 0; row < 3; row++) {
      out[column * 4 + row] *= SHRINK;
    }
  }
  for (let axis = 0; axis < 3; axis++) {
    out[12 + axis] += offset[axis];
  }

  return out;
};

interface ModelArrays {
  geometry?: { vertices?: Float32Array; indices?: Uint16Array | Uint32Array };
  layout?: { stride: number };
}

/** The satellite model as a black body. Null when the engine kept no copy of what it draws. */
export const modelOccluder = ({ geometry, layout }: ModelArrays, matrix: ArrayLike<number>): SunOccluder | null => {
  // `vertices` is what the vertex buffer holds, in km for every kind of model. `positions` of an OBJ model is in meters.
  const { vertices, indices } = geometry ?? {};

  if (!vertices || !indices || !layout) {
    return null;
  }

  return { shape: { vertices, stride: layout.stride / Float32Array.BYTES_PER_ELEMENT, indices }, matrix: occluderMatrix(matrix) };
};

/** three.js leaves its own framebuffer and viewport behind. The engine needs the ones it had. */
export const keepingGlTarget = <T>(gl: WebGL2RenderingContext, draw: () => T): T => {
  const framebuffer = gl.getParameter(gl.FRAMEBUFFER_BINDING) as WebGLFramebuffer | null;
  const [x, y, width, height] = gl.getParameter(gl.VIEWPORT) as Int32Array;

  try {
    return draw();
  } finally {
    gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
    gl.viewport(x, y, width, height);
  }
};
