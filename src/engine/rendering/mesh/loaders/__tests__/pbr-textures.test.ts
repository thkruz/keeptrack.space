import { graphicsFor } from '@app/engine/rendering/graphics-device';
import * as THREE from 'three/webgpu';
import { vi } from 'vitest';
import { StaticImages } from '../../../three/static-images';
import type { PbrSource } from '../../pbr-material';
import { uploadPbrTextures } from '../pbr-textures';

describe('PBR texture upload', () => {
  it.each([
    ['bc7', THREE.RGBA_BPTC_Format],
    ['astc', THREE.RGBA_ASTC_4x4_Format],
    ['etc2', THREE.RGBA_ETC2_EAC_Format],
  ] as const)('uploads %s mip levels without runtime generation', async (target, format) => {
    const gl = mockGl();
    const image = {
      ...source.textures[0],
      mimeType: 'image/ktx2',
      transcoded: { target, internalFormat: format, compressed: true, levels: [4, 2, 1].map((size) => ({ width: size, height: size, data: new Uint8Array(16) })) },
    };
    const bitmap = vi.fn();
    vi.stubGlobal('createImageBitmap', bitmap);
    const result = await uploadPbrTextures(graphicsFor(gl as unknown as WebGLRenderingContext), { groups: [], textures: [image] });
    expect(result.textures[0]).toMatchObject({ isCompressedTexture: true, format, generateMipmaps: false, colorSpace: THREE.SRGBColorSpace });
    expect(result.textures[0].mipmaps).toEqual(image.transcoded.levels);
    expect(gl.renderer.initTexture).toHaveBeenCalledExactlyOnceWith(result.textures[0]);
    expect(bitmap).not.toHaveBeenCalled();
    const texture = result.textures[0];
    texture.onUpdate!(texture);
    expect(texture.mipmaps).toMatchObject([{ width: 4, data: new Uint8Array(0) }, { width: 2 }, { width: 1 }]);
    expect(result.textureBytes).toBe(48);
    expect(result.textureFormats).toEqual([target]);
  });

  it('uploads the worker RGBA fallback mip chain without compressed calls', async () => {
    const gl = mockGl();
    const image = {
      ...source.textures[0],
      mimeType: 'image/ktx2',
      transcoded: {
        target: 'rgba',
        internalFormat: 0x8c43,
        compressed: false,
        levels: [4, 2, 1].map((size) => ({ width: size, height: size, data: new Uint8Array(size * size * 4) })),
      },
    };
    const result = await uploadPbrTextures(graphicsFor(gl as unknown as WebGLRenderingContext), { groups: [], textures: [image] });
    expect(result.textures[0]).toMatchObject({ isDataTexture: true, generateMipmaps: false, colorSpace: THREE.SRGBColorSpace });
    expect(result.textures[0].mipmaps).toEqual(image.transcoded.levels);
    const texture = result.textures[0];
    texture.onUpdate!(texture);
    expect(texture.image.data).toBeNull();
    expect(texture.mipmaps).toMatchObject([{ width: 4, data: new Uint8Array(0) }, { width: 2 }, { width: 1 }]);
    expect(image.transcoded.levels[0].data.length).toBe(64);
    expect(result.textureBytes).toBe(84);
  });

  const source: PbrSource = {
    groups: [],
    textures: [{ bytes: new Uint8Array([1]), mimeType: 'image/png', srgb: true, wrapS: 10497, wrapT: 10497, minFilter: 9987, magFilter: 9729 }],
  };
  function mockGl() {
    const dispose = vi.fn();
    const renderer = { backend: {}, resetState: vi.fn(), getMaxAnisotropy: () => 16, initTexture: vi.fn((t: THREE.Texture) => t.addEventListener('dispose', dispose)) };
    const gl = { isContextLost: () => false, renderer, dispose };
    StaticImages.attach(graphicsFor(gl as never), renderer as never);
    return gl;
  }
  afterEach(() => vi.unstubAllGlobals());

  it('uses sRGB internal storage, generates mipmaps, and closes decoded images', async () => {
    const bitmap = { width: 512, height: 512, close: vi.fn() };
    vi.stubGlobal('createImageBitmap', vi.fn().mockResolvedValue(bitmap));
    const gl = mockGl();
    const result = await uploadPbrTextures(graphicsFor(gl as unknown as WebGLRenderingContext), source);
    expect(result.textures).toHaveLength(1);
    expect(result.textures[0]).toMatchObject({
      colorSpace: THREE.SRGBColorSpace,
      generateMipmaps: true,
      flipY: false,
      anisotropy: 8,
      wrapS: THREE.RepeatWrapping,
      minFilter: THREE.LinearMipmapLinearFilter,
    });
    expect(gl.renderer.initTexture.mock.invocationCallOrder[0]).toBeLessThan(bitmap.close.mock.invocationCallOrder[0]);
    expect(bitmap.close).toHaveBeenCalledOnce();
  });

  it('deletes prior GPU textures when a later image fails to decode', async () => {
    const bitmap = { width: 64, height: 64, close: vi.fn() };
    vi.stubGlobal('createImageBitmap', vi.fn().mockResolvedValueOnce(bitmap).mockRejectedValueOnce(new Error('bad PNG')));
    const gl = mockGl();
    await expect(uploadPbrTextures(graphicsFor(gl as unknown as WebGLRenderingContext), { groups: [], textures: [...source.textures, ...source.textures] })).rejects.toThrow(
      'bad PNG'
    );
    expect(gl.dispose).toHaveBeenCalledOnce();
    expect(bitmap.close).toHaveBeenCalledOnce();
  });

  it('keeps data maps linear and respects the non-mip sampler', async () => {
    const gl = mockGl();
    vi.stubGlobal('createImageBitmap', vi.fn().mockResolvedValue({ width: 3, height: 7, close: vi.fn() }));
    const result = await uploadPbrTextures(graphicsFor(gl as never), {
      groups: [],
      textures: [{ ...source.textures[0], srgb: false, minFilter: 9728, magFilter: 9728, wrapS: 33648, wrapT: 33071 }],
    });
    expect(result.textures[0]).toMatchObject({
      colorSpace: THREE.NoColorSpace,
      generateMipmaps: false,
      minFilter: THREE.NearestFilter,
      magFilter: THREE.NearestFilter,
      wrapS: THREE.MirroredRepeatWrapping,
      wrapT: THREE.ClampToEdgeWrapping,
    });
    expect(result.textureBytes).toBe(84);
  });

  it('rejects oversized images and closes them before GPU allocation', async () => {
    const bitmap = { width: 8192, height: 8192, close: vi.fn() };
    vi.stubGlobal('createImageBitmap', vi.fn().mockResolvedValue(bitmap));
    const gl = mockGl();
    await expect(uploadPbrTextures(graphicsFor(gl as unknown as WebGLRenderingContext), source)).rejects.toThrow(/budget/u);
    expect(gl.renderer.initTexture).not.toHaveBeenCalled();
    expect(bitmap.close).toHaveBeenCalledOnce();
  });
});
