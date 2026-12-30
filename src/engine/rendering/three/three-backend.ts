import type { WebGpuSession } from '../webgpu/webgpu-session';
import type { ThreeHost } from './three-host';

/** Let the caller retry WebGPU setup failures on Three's WebGL2 backend. */
export const createThreeHost = async (gl: WebGL2RenderingContext | WebGpuSession, onFailure: () => void): Promise<ThreeHost> => {
  const { ThreeHost } = await import('./three-host');

  return ThreeHost.create(gl, onFailure);
};
