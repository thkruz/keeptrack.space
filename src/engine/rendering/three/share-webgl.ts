import type { WebGPURenderer } from 'three/webgpu';
import type { EngineTarget } from './engine-targets';
import type { PaneRect } from './three-host';

/** Pictures that one shader can always read in WebGL2 */
const SHADER_PICTURES = 16;

interface DrawBufferState {
  currentDrawbuffers?: WeakMap<WebGLFramebuffer, number[]>;
}

/**
 * Tells three.js that the engine has used the context. three.js also forgets which of its own targets have their draw
 * buffers set, and then sets them before it binds the target: a WebGL error in every frame for a target with two pictures.
 * Only three.js draws into its targets, so what it knew about them is still true.
 */
export const resetThreeState = (renderer: Pick<WebGPURenderer, 'resetState' | 'backend'>): void => {
  const state = (renderer.backend as unknown as { state?: DrawBufferState } | undefined)?.state;
  const known = state?.currentDrawbuffers;

  renderer.resetState();
  if (state && known) {
    state.currentDrawbuffers = known;
  }
};

/**
 * Sets the WebGL state that the engine's draw code expects to find, after three.js has used the context. Covers what
 * three.js changes: `WebGLState.js` in three.js lists it.
 */
export const restoreEngineGlState = (gl: WebGL2RenderingContext, pane: PaneRect | null, target: EngineTarget | null = null): void => {
  gl.bindVertexArray(null);
  gl.bindBuffer(gl.ARRAY_BUFFER, null);
  gl.bindBuffer(gl.PIXEL_UNPACK_BUFFER, null);
  gl.bindFramebuffer(gl.FRAMEBUFFER, target?.framebuffer ?? null);
  gl.useProgram(null);
  // Engine shaders may draw before one of their pictures has loaded. They must then find nothing, not a picture of three.js
  // that can be the one they draw into. Backwards, so that unit 0 is the active one afterwards.
  for (let unit = SHADER_PICTURES - 1; unit >= 0; unit--) {
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, null);
  }

  gl.enable(gl.DEPTH_TEST);
  gl.depthFunc(gl.LEQUAL);
  gl.depthMask(true);
  gl.colorMask(true, true, true, true);
  gl.disable(gl.BLEND);
  gl.blendEquation(gl.FUNC_ADD);
  gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
  gl.disable(gl.CULL_FACE);
  gl.cullFace(gl.BACK);
  gl.frontFace(gl.CCW);
  gl.disable(gl.POLYGON_OFFSET_FILL);
  gl.disable(gl.STENCIL_TEST);
  gl.disable(gl.SAMPLE_ALPHA_TO_COVERAGE);

  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
  gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
  gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.BROWSER_DEFAULT_WEBGL);

  if (pane) {
    gl.viewport(pane.x, pane.y, pane.width, pane.height);
    gl.scissor(pane.x, pane.y, pane.width, pane.height);
    gl.enable(gl.SCISSOR_TEST);
  } else {
    gl.viewport(0, 0, target?.width ?? gl.drawingBufferWidth, target?.height ?? gl.drawingBufferHeight);
    gl.disable(gl.SCISSOR_TEST);
  }
};
