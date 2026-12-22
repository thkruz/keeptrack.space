import { vi } from 'vitest';
import type { PbrSource } from '../../pbr-material';
import { uploadPbrTextures } from '../pbr-textures';

describe('PBR texture upload', () => {
  it('uploads compressed mip levels without bitmap decoding or runtime mip generation', async () => {
    const gl = { ...mockGl(), compressedTexImage2D: vi.fn() };
    const image = {
      ...source.textures[0],
      mimeType: 'image/ktx2',
      transcoded: { target: 'bc7', internalFormat: 0x8e8d, compressed: true, levels: [4, 2, 1].map((size) => ({ width: size, height: size, data: new Uint8Array(16) })) },
    };
    const bitmap = vi.fn();
    vi.stubGlobal('createImageBitmap', bitmap);
    const result = await uploadPbrTextures(gl as unknown as WebGLRenderingContext, { groups: [], textures: [image] });
    expect(gl.compressedTexImage2D).toHaveBeenCalledTimes(3);
    expect(gl.generateMipmap).not.toHaveBeenCalled();
    expect(bitmap).not.toHaveBeenCalled();
    expect(result.textureBytes).toBe(48);
    expect(result.textureFormats).toEqual(['bc7']);
  });

  it('uploads the worker RGBA fallback mip chain without compressed calls', async () => {
    const gl = { ...mockGl(), compressedTexImage2D: vi.fn() };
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
    const result = await uploadPbrTextures(gl as unknown as WebGLRenderingContext, { groups: [], textures: [image] });
    expect(gl.texImage2D).toHaveBeenCalledTimes(3);
    expect(gl.compressedTexImage2D).not.toHaveBeenCalled();
    expect(result.textureBytes).toBe(84);
  });

  const source: PbrSource = {
    groups: [],
    textures: [{ bytes: new Uint8Array([1]), mimeType: 'image/png', srgb: true, wrapS: 10497, wrapT: 10497, minFilter: 9987, magFilter: 9729 }],
  };
  function mockGl() {
    return {
      getExtension: vi.fn(() => null),
      createTexture: vi.fn(() => ({})),
      deleteTexture: vi.fn(),
      activeTexture: vi.fn(),
      bindTexture: vi.fn(),
      texImage2D: vi.fn(),
      texParameteri: vi.fn(),
      generateMipmap: vi.fn(),
      TEXTURE0: 0,
      TEXTURE_2D: 3553,
      RGBA: 6408,
      UNSIGNED_BYTE: 5121,
    };
  }
  afterEach(() => vi.unstubAllGlobals());

  it('uses sRGB internal storage, generates mipmaps, and closes decoded images', async () => {
    const bitmap = { width: 512, height: 512, close: vi.fn() };
    vi.stubGlobal('createImageBitmap', vi.fn().mockResolvedValue(bitmap));
    const gl = mockGl();
    const result = await uploadPbrTextures(gl as unknown as WebGLRenderingContext, source);
    expect(result.textures).toHaveLength(1);
    expect(gl.texImage2D).toHaveBeenCalledWith(3553, 0, 0x8c43, 6408, 5121, bitmap);
    expect(gl.generateMipmap).toHaveBeenCalledOnce();
    expect(bitmap.close).toHaveBeenCalledOnce();
  });

  it('deletes prior GPU textures when a later image fails to decode', async () => {
    const bitmap = { width: 64, height: 64, close: vi.fn() };
    vi.stubGlobal('createImageBitmap', vi.fn().mockResolvedValueOnce(bitmap).mockRejectedValueOnce(new Error('bad PNG')));
    const gl = mockGl();
    await expect(uploadPbrTextures(gl as unknown as WebGLRenderingContext, { groups: [], textures: [...source.textures, ...source.textures] })).rejects.toThrow('bad PNG');
    expect(gl.deleteTexture).toHaveBeenCalledOnce();
    expect(bitmap.close).toHaveBeenCalledOnce();
  });

  it('rejects oversized images and closes them before GPU allocation', async () => {
    const bitmap = { width: 8192, height: 8192, close: vi.fn() };
    vi.stubGlobal('createImageBitmap', vi.fn().mockResolvedValue(bitmap));
    const gl = mockGl();
    await expect(uploadPbrTextures(gl as unknown as WebGLRenderingContext, source)).rejects.toThrow(/budget/u);
    expect(gl.createTexture).not.toHaveBeenCalled();
    expect(bitmap.close).toHaveBeenCalledOnce();
  });
});
