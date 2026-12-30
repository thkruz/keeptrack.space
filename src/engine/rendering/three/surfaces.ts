/** Lets engine and plugin meshes draw with three.js when it runs, without loading it. */
import { ServiceLocator } from '@app/engine/core/service-locator';
import type { SurfaceLayer } from './surface-layer';

/** Null until three.js runs, and in tests: draw nothing then. */
export const getSurfaceLayer = (): SurfaceLayer | null => ServiceLocator.getRenderer()?.threeHost?.surfaces ?? null;
