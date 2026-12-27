import { checkShaders } from '@app/engine/rendering/three/shader-errors';
import * as THREE from 'three/webgpu';
import { vi } from 'vitest';

describe('checkShaders', () => {
  const compile = async (message: string | null) => {
    await Promise.resolve();
    if (message) {
      (THREE.getConsoleFunction() as unknown as (type: string, message: string) => void)('error', message);
    }
  };

  beforeEach(() => vi.spyOn(console, 'error').mockImplementation(() => undefined));
  afterEach(() => vi.restoreAllMocks());

  it('passes when every shader builds', async () => {
    await expect(checkShaders(compile(null))).resolves.toBeUndefined();
  });

  it.each(['THREE.WebGPURenderer: Async render pipeline creation failed (x): y', 'THREE.WebGLProgram: Shader Error 0'])('fails after "%s" and still logs it', async (message) => {
    await expect(checkShaders(compile(message))).rejects.toThrow('did not build');
    expect(console.error).toHaveBeenCalledWith(message);
  });

  it('ignores other errors and earlier failures', async () => {
    await expect(checkShaders(compile('THREE.Texture: no image'))).resolves.toBeUndefined();
  });
});
