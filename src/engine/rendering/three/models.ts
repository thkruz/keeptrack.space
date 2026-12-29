/** Lets the satellite model draw with three.js when it runs, without loading it. */
import { ServiceLocator } from '@app/engine/core/service-locator';
import type { ModelLayer } from './model-layer';

/** Null until the Three.js host is ready. */
export const getModelLayer = (): ModelLayer | null => ServiceLocator.getRenderer()?.threeHost?.models ?? null;
