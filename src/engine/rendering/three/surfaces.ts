/** Lets engine and plugin meshes draw with three.js when it runs, without loading it. */
import { ServiceLocator } from '@app/engine/core/service-locator';
import type { SurfaceLayer } from './surface-layer';

/** Null when three.js is off: the caller then draws with its own shaders. */
export const getSurfaceLayer = (): SurfaceLayer | null => ServiceLocator.getRenderer()?.threeHost?.surfaces ?? null;
