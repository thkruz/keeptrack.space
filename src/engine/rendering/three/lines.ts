/** Lets engine and plugin code draw lines with three.js when it runs, without loading it. */
import { ServiceLocator } from '@app/engine/core/service-locator';
import type { LineLayer } from './line-layer';

/** Null when three.js is off: the caller then draws with the line shader of the engine. */
export const getLineLayer = (): LineLayer | null => ServiceLocator.getRenderer()?.threeHost?.lines ?? null;
