import { GlUtils } from '@app/engine/rendering/gl-utils';
import { StaticImages } from '@app/engine/rendering/three/static-images';
import { afterEach, describe, expect, it, vi } from 'vitest';

const parse = (resp: Response | null) => (StaticImages as unknown as { parseRetryAfterMs_: (r: Response | null) => number | null }).parseRetryAfterMs_(resp);

describe('StaticImages.parseRetryAfterMs_', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('returns null without a response or header', () => {
    expect(parse(null)).toBeNull();
    expect(parse(new Response('', { status: 503 }))).toBeNull();
  });

  it('converts delta-seconds to milliseconds', () => {
    expect(parse(new Response('', { headers: { 'Retry-After': '2' } }))).toBe(2000);
    expect(parse(new Response('', { headers: { 'Retry-After': '0.5' } }))).toBe(500);
    expect(parse(new Response('', { headers: { 'Retry-After': '0' } }))).toBe(0);
  });

  it('converts a future HTTP date to the remaining milliseconds', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-01-01T00:00:00Z'));
    expect(parse(new Response('', { headers: { 'Retry-After': 'Thu, 01 Jan 2026 00:00:10 GMT' } }))).toBe(10000);
  });

  it('clamps a past HTTP date to zero', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-01-01T00:01:00Z'));
    expect(parse(new Response('', { headers: { 'Retry-After': 'Thu, 01 Jan 2026 00:00:10 GMT' } }))).toBe(0);
  });

  it('returns null for a negative numeric value instead of falling through to the date parser', () => {
    expect(parse(new Response('', { headers: { 'Retry-After': '-5' } }))).toBeNull();
  });

  it('returns null for an unparseable value', () => {
    expect(parse(new Response('', { headers: { 'Retry-After': 'soon' } }))).toBeNull();
  });
});

describe('GlUtils.bindImageToTexture', () => {
  const makeGl = (ext: unknown) =>
    ({
      bindTexture: vi.fn(),
      texImage2D: vi.fn(),
      texParameteri: vi.fn(),
      texParameterf: vi.fn(),
      generateMipmap: vi.fn(),
      getExtension: vi.fn(() => ext),
      getParameter: vi.fn(() => 16),
      TEXTURE_2D: 1,
      RGBA: 2,
      UNSIGNED_BYTE: 3,
      LINEAR_MIPMAP_LINEAR: 4,
      LINEAR: 5,
      REPEAT: 6,
      CLAMP_TO_EDGE: 7,
      TEXTURE_WRAP_S: 8,
      TEXTURE_WRAP_T: 9,
      TEXTURE_MIN_FILTER: 10,
      TEXTURE_MAG_FILTER: 11,
    }) as unknown as WebGL2RenderingContext;

  const img = (w: number, h: number) => ({ width: w, height: h }) as HTMLImageElement;

  it('builds mipmaps and applies anisotropy for power-of-two images', () => {
    const gl = makeGl({ MAX_TEXTURE_MAX_ANISOTROPY_EXT: 100, TEXTURE_MAX_ANISOTROPY_EXT: 200 });
    const tex = {} as WebGLTexture;

    GlUtils.bindImageToTexture(gl, tex, img(256, 128));

    expect(gl.bindTexture).toHaveBeenCalledWith(1, tex);
    expect(gl.texParameteri).toHaveBeenCalledWith(1, 10, 4);
    expect(gl.texParameteri).toHaveBeenCalledWith(1, 8, 6);
    expect(gl.texParameterf).toHaveBeenCalledWith(1, 200, 16);
    expect(gl.generateMipmap).toHaveBeenCalledWith(1);
  });

  it('skips anisotropy when the extension is missing', () => {
    const gl = makeGl(null);

    GlUtils.bindImageToTexture(gl, {} as WebGLTexture, img(64, 64));

    expect(gl.texParameterf).not.toHaveBeenCalled();
    expect(gl.generateMipmap).toHaveBeenCalled();
  });

  it('clamps and skips mipmaps for non power-of-two images', () => {
    const gl = makeGl(null);

    GlUtils.bindImageToTexture(gl, {} as WebGLTexture, img(100, 64));

    expect(gl.generateMipmap).not.toHaveBeenCalled();
    expect(gl.texParameteri).toHaveBeenCalledWith(1, 8, 7);
    expect(gl.texParameteri).toHaveBeenCalledWith(1, 9, 7);
    expect(gl.texParameteri).toHaveBeenCalledWith(1, 10, 5);
  });
});
