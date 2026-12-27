import * as THREE from 'three/webgpu';

/** What three.js logs when the device turns a shader down: WebGPU, then WebGL2. */
const SHADER_ERROR = /pipeline creation failed|Shader Error/u;

let failures = 0;
let isWatching = false;

/** three.js only logs a shader that does not build, and `compileAsync` still succeeds. */
const watch = (): void => {
  if (isWatching) {
    return;
  }
  isWatching = true;
  THREE.setConsoleFunction((type: 'log' | 'warn' | 'error', message: string, ...details: unknown[]) => {
    if (type === 'error' && SHADER_ERROR.test(message)) {
      failures++;
    }
    // eslint-disable-next-line no-console
    console[type](message, ...details);
  });
};

/**
 * Waits for a compile and fails when a shader did not build, so that the caller can use its own shaders instead of
 * drawing nothing. A shader of another object that fails in the same time counts too.
 */
export const checkShaders = async (compile: Promise<unknown>): Promise<void> => {
  watch();
  const before = failures;

  await compile;
  if (failures > before) {
    throw new Error('A three.js shader did not build');
  }
};
