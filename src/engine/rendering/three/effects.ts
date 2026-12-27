/** Lets engine and plugin code run three.js effects, without loading three.js. */
import { type Disposable, toDisposable } from '@app/engine/core/disposable';
import { ServiceLocator } from '@app/engine/core/service-locator';
import type { EffectLayer } from './effect-layer';
import type { EffectMaker } from './effect-types';

type EffectLoader = () => Promise<EffectMaker>;

const loaders = new Map<string, EffectLoader>();

/** Null when three.js is off: the caller then draws with its own shaders. */
export const getEffectLayer = (): EffectLayer | null => ServiceLocator.getRenderer()?.threeHost?.effects ?? null;

/** Registers a kind of effect. `load` runs only when three.js draws it, so it can import three.js code. */
export const registerThreeEffect = <Input>(kind: string, load: () => Promise<EffectMaker<Input>>): Disposable => {
  const loader = load as EffectLoader;

  loaders.set(kind, loader);

  return toDisposable(() => {
    if (loaders.get(kind) === loader) {
      loaders.delete(kind);
    }
  });
};

export const getEffectLoader = (kind: string): EffectLoader | null => loaders.get(kind) ?? null;
