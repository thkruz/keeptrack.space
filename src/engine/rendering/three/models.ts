/** Lets the satellite model draw with three.js when it runs, without loading it. */
import { ServiceLocator } from '@app/engine/core/service-locator';
import type { ModelLayer } from './model-layer';

/** Null when three.js is off: the caller then draws with its own shaders. */
export const getModelLayer = (): ModelLayer | null => ServiceLocator.getRenderer()?.threeHost?.models ?? null;
