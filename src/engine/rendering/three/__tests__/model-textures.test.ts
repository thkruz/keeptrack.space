import * as THREE from 'three/webgpu';
import { describe, expect, it } from 'vitest';
import { EngineTextures } from '../model-textures';

const engineTexture = (gpu: object | null) => ({ gpu, minFilter: 0x2601, magFilter: 0x2601, wrapS: 0x2901, wrapT: 0x812f, anisotropy: 1 }) as unknown as WebGLTexture;

describe('EngineTextures', () => {
  it('hands a single-level attachment to GPU copies by identity', () => {
    const gpu = { mipLevelCount: 1 };
    const source = new EngineTextures(true).get(engineTexture(gpu)) as THREE.ExternalTexture;
    expect(source.sourceTexture).toBe(gpu);
  });
  it('shows black for a WebGPU texture that has no picture, and the picture as soon as it is there', () => {
    const textures = new EngineTextures(true);
    const source = engineTexture(null);
    const empty = textures.get(source);

    expect([...(empty.image as { data: Uint8Array }).data]).toEqual([0, 0, 0, 255]);
    // "Nearest" here would stay in the shader for the real picture
    expect([empty.minFilter, empty.magFilter]).toEqual([THREE.LinearFilter, THREE.LinearFilter]);
    expect((textures.get(source, 'layers') as THREE.DataArrayTexture).isDataArrayTexture).toBe(true);

    (source as unknown as { gpu: object }).gpu = { width: 2, height: 2, depthOrArrayLayers: 1, format: 'rgba8unorm' };
    const picture = textures.get(source);

    expect((picture as THREE.ExternalTexture).isExternalTexture).toBe(true);
    expect(textures.get(source)).toBe(picture);
  });

  it('does not make up a depth picture', () => {
    expect(() => new EngineTextures(true).get(engineTexture(null), 'depth')).toThrow('empty');
  });
});
