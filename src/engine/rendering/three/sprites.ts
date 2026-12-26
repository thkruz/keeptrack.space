/** Lets engine code draw labels and markers with three.js when it runs, without loading it. */
import { ServiceLocator } from '@app/engine/core/service-locator';
import type { SpriteLayer } from './sprite-layer';

/** Null when three.js is off: the caller then draws with its own shader. */
export const getSpriteLayer = (): SpriteLayer | null => ServiceLocator.getRenderer()?.threeHost?.sprites ?? null;
