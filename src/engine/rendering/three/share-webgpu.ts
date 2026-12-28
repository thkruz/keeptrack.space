import type { WebGpuGlContext } from '@app/engine/rendering/webgpu/webgpu-gl-context';
import type { WebGPURenderer } from 'three/webgpu';
import { isBottomFirstTarget } from './target-orientation';

/** The three.js release whose private functions are replaced below. Must equal `three` in package.json. */
export const SUPPORTED_THREE_REVISION = '188';

type Fn = (...args: unknown[]) => unknown;
/** The parts of a three.js render context that tell our canvas from a render target. */
interface RenderContext {
  textures: unknown[] | null;
  renderTarget?: object | null;
}
interface RenderObject {
  context: RenderContext;
}

const isCanvasPass = (context: RenderContext): boolean => context.textures === null;
/** Our canvas and our framebuffers are stored bottom row first; what three.js makes itself is not. */
const isStoredBottomFirst = (context: RenderContext): boolean => isCanvasPass(context) || isBottomFirstTarget(context.renderTarget);

const replace = (owner: object, name: string, make: (original: Fn) => Fn): void => {
  const original = (owner as Record<string, unknown>)[name];

  if (typeof original !== 'function') {
    throw new Error(`three.js has no ${name}(); see share-webgpu.ts before changing the three.js version`);
  }
  (owner as Record<string, unknown>)[name] = make(original.bind(owner) as Fn);
};

/**
 * Makes three.js draw into the canvas textures of our WebGPU layer instead of its own, in the middle of our frame.
 *
 * three.js has no public way to do this, so private functions are replaced. That is why the version is pinned; the check
 * in `three-check.ts` shows whether a new version still works. All of this goes away with our own WebGPU layer.
 */
export const shareWebGpuCanvas = (renderer: WebGPURenderer, layer: WebGpuGlContext): void => {
  const backend = renderer.backend as unknown as { compatibilityMode: boolean; textureUtils: object; utils: object; pipelineUtils: object };

  replace(backend.textureUtils, 'getColorBuffer', () => () => layer.canvasTextures.multisampled);
  replace(backend.textureUtils, 'getDepthBuffer', () => () => layer.canvasTextures.depth);
  replace(backend.utils, 'getPreferredCanvasFormat', () => () => 'rgba8unorm');
  replace(backend.utils, 'getCurrentDepthStencilFormat', (original) => (context) => (isCanvasPass(context as RenderContext) ? 'depth32float' : original(context)));

  // Before it first uses a depth picture that the engine made, three.js assumes that it has as many samples as the canvas.
  replace(
    backend.utils,
    'getTextureSampleData',
    (original) => (texture) => ((texture as { isExternalTexture?: boolean }).isExternalTexture ? { samples: 1, primarySamples: 1, isMSAA: false } : original(texture))
  );

  // An external texture has no format of its own in three.js, but a pass that draws into one needs it.
  replace(backend.utils, 'getTextureFormatGPU', (original) => (texture) => (texture as { userData?: { gpuFormat?: string } }).userData?.gpuFormat ?? original(texture));

  // Our canvas is stored bottom row first, so the camera flips y. That also turns front faces into back faces.
  let isFlipped = false;

  replace(backend.pipelineUtils, 'createRenderPipeline', (original) => (object, promises) => {
    isFlipped = isStoredBottomFirst((object as RenderObject).context);
    try {
      return original(object, promises);
    } finally {
      isFlipped = false;
    }
  });
  replace(backend.pipelineUtils, '_getPrimitiveState', (original) => (...args) => {
    const state = original(...args) as GPUPrimitiveState;

    return isFlipped ? { ...state, frontFace: state.frontFace === 'cw' ? 'ccw' : 'cw' } : state;
  });
  replace(backend, 'getRenderCacheKey', (original) => (object) => `${original(object) as string}${isStoredBottomFirst((object as RenderObject).context) ? ',flipped' : ''}`);

  // A browser that does not list 'core-features-and-limits' makes three.js assume a reduced device without multisampling.
  // Our layer never asks for one.
  backend.compatibilityMode = false;
  (renderer as unknown as { _samples: number })._samples = layer.samples > 1 ? layer.samples : 0;
};
