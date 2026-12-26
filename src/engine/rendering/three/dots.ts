/** Lets engine code draw the dots with three.js when it runs, without loading it. */

import { type Disposable, toDisposable } from '@app/engine/core/disposable';
import { ServiceLocator } from '@app/engine/core/service-locator';
import type { DotLayer } from './dot-layer';
import type { DotExtension } from './dot-types';

let loadExtension: (() => Promise<DotExtension>) | null = null;

/** Null when three.js is off: the caller then draws with its own shader. */
export const getDotLayer = (): DotLayer | null => ServiceLocator.getRenderer()?.threeHost?.dots ?? null;

/** Registers the one extension of the dots. `load` runs only when three.js draws them, so it can import three.js code. */
export const registerDotExtension = (load: () => Promise<DotExtension>): Disposable => {
  loadExtension = load;

  return toDisposable(() => {
    if (loadExtension === load) {
      loadExtension = null;
    }
  });
};

export const getDotExtensionLoader = (): (() => Promise<DotExtension>) | null => loadExtension;
