import { ServiceLocator } from '@app/engine/core/service-locator';
import type { SpriteLayer } from './sprite-layer';

/** Available after renderer initialization. */
export const getSpriteLayer = (): SpriteLayer | null => ServiceLocator.getRenderer()?.threeHost?.sprites ?? null;
