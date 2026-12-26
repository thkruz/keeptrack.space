/** Lets the sky and the planets draw with three.js when it runs, without loading it. */
import { type Disposable, toDisposable } from '@app/engine/core/disposable';
import { ServiceLocator } from '@app/engine/core/service-locator';
import type { mat4, vec3 } from 'gl-matrix';
import type { SceneryLayer } from './scenery-layer';
import type { SceneryLookMaker } from './scenery-looks';
import type { SceneryPart, SceneryValue } from './scenery-types';

const loaders = new Map<string, () => Promise<SceneryLookMaker>>();

/** Null when three.js is off: the caller then draws with its own shaders. */
export const getSceneryLayer = (): SceneryLayer | null => ServiceLocator.getRenderer()?.threeHost?.scenery ?? null;

/** Place of a planet, moon, ring or shell of air, and the directions that light it. Summed in doubles. */
export const bodyPlace = (matrix: mat4, offset: ArrayLike<number>, sunPosition: vec3): Pick<SceneryPart, 'matrix' | 'offset'> & { values: Record<string, SceneryValue> } => {
  // Despite its name this is the position of the camera, in scene axes.
  const camera = ServiceLocator.getMainCamera().getForwardVector();
  const sunDistance = Math.hypot(sunPosition[0], sunPosition[1], sunPosition[2]) || 1;

  return {
    matrix,
    offset,
    values: {
      /** From the middle of the body */
      camera: [0, 1, 2].map((axis) => camera[axis] - matrix[12 + axis] - offset[axis]),
      sun: [sunPosition[0] / sunDistance, sunPosition[1] / sunDistance, sunPosition[2] / sunDistance],
      pole: [matrix[8], matrix[9], matrix[10]],
    },
  };
};

/** Registers a kind of scenery of a plugin. `load` runs only when three.js draws it, so it can import three.js code. */
export const registerSceneryLook = (kind: string, load: () => Promise<SceneryLookMaker>): Disposable => {
  loaders.set(kind, load);

  return toDisposable(() => {
    if (loaders.get(kind) === load) {
      loaders.delete(kind);
    }
  });
};

export const getSceneryLookLoader = (kind: string): (() => Promise<SceneryLookMaker>) | null => loaders.get(kind) ?? null;
