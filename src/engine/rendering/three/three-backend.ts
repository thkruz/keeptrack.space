/** Decides whether three.js runs beside the engine, and loads it only then. */
import { errorManagerInstance } from '@app/engine/utils/errorManager';
import type { ThreeHost } from './three-host';

/** `?three=1` or `?three=0` in the address wins over the setting. */
export const isThreeWanted = (setting: boolean): boolean => {
  const param = new URLSearchParams(globalThis.location?.search ?? '').get('three');

  if (param === '1' || param === '0') {
    return param === '1';
  }

  return setting;
};

/**
 * Null means the engine draws everything itself, as it does without three.js.
 * @param onFailure three.js broke later, while it drew. The engine must draw everything itself from now on.
 */
export const createThreeHost = async (gl: WebGL2RenderingContext, onFailure: () => void): Promise<ThreeHost | null> => {
  try {
    const { ThreeHost } = await import('./three-host');

    return await ThreeHost.create(gl, onFailure);
  } catch (error) {
    errorManagerInstance.debug(`three.js is not available: ${error instanceof Error ? error.message : String(error)}`);

    return null;
  }
};
