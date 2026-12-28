import { ServiceLocator } from '@app/engine/core/service-locator';
import type { LineLayer } from './line-layer';

/** Available once the browser renderer starts. */
export const getLineLayer = (): LineLayer | null => ServiceLocator.getRenderer()?.threeHost?.lines ?? null;
