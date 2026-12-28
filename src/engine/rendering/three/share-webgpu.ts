import type { WebGPURenderer } from 'three/webgpu';
import { isBottomFirstTarget } from './target-orientation';

/** The three.js release whose private functions are replaced below. Must equal `three` in package.json. */
export const SUPPORTED_THREE_REVISION = '188';

type Fn = (...args: unknown[]) => unknown;
/** The parts of a three.js render context that tell our canvas from a render target. */
interface RenderContext {
  renderTarget?: object | null;
}
interface RenderObject {
  context: RenderContext;
}

const isStoredBottomFirst = (context: RenderContext): boolean => isBottomFirstTarget(context.renderTarget);

const replace = (owner: object, name: string, make: (original: Fn) => Fn): void => {
  const original = (owner as Record<string, unknown>)[name];

  if (typeof original !== 'function') {
    throw new Error(`three.js has no ${name}(); see share-webgpu.ts before changing the three.js version`);
  }
  (owner as Record<string, unknown>)[name] = make(original.bind(owner) as Fn);
};

/** Keep the bottom-first camera winding and the sample count of external plugin images. */
export const configureWebGpu = (renderer: WebGPURenderer): void => {
  const backend = renderer.backend as unknown as { compatibilityMode: boolean; utils: object; pipelineUtils: object };
  // Before it first uses a depth picture that the engine made, three.js assumes that it has as many samples as the canvas.
  replace(
    backend.utils,
    'getTextureSampleData',
    (original) => (texture) => ((texture as { isExternalTexture?: boolean }).isExternalTexture ? { samples: 1, primarySamples: 1, isMSAA: false } : original(texture))
  );

  // Our canvas is stored bottom row first, so the camera flips y. That also turns front faces into back faces.
  // Two render targets of identical formats share a render object. Revisit its pipeline
  // when crossing between a bottom-first picture and an ordinary Three.js pass.
  const orientations = new WeakMap<RenderObject, boolean>();
  replace(backend, 'needsRenderUpdate', (original) => (object) => {
    const item = object as RenderObject;
    const flipped = isStoredBottomFirst(item.context);
    const changed = orientations.get(item) !== flipped;
    orientations.set(item, flipped);
    return original(object) || changed;
  });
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
};
