import { StaticImages } from '@app/engine/rendering/three/static-images';
import * as THREE from 'three/webgpu';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { graphicsFor } from '../graphics-device';
import { ShaderMaterial } from '../shader-material';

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

describe('ShaderMaterial pictures', () => {
  const graphics = graphicsFor({} as WebGL2RenderingContext);
  it('uses the supplied color and alpha textures and samples each according to its image size', () => {
    const map = new THREE.Texture(),
      alphaMap = new THREE.Texture();
    const image = { width: 64, height: 32 } as HTMLImageElement,
      alphaImage = { width: 31, height: 11 } as HTMLImageElement;
    const material = new ShaderMaterial(graphics, { map, alphaMap, image, alphaImage, textureType: 'image' });
    expect(material.map).toBe(map);
    expect(material.alphaMap).toBe(alphaMap);
    expect(map.image).toBe(image);
    expect(alphaMap.image).toBe(alphaImage);
    expect(map).toMatchObject({ flipY: false, wrapS: THREE.RepeatWrapping, wrapT: THREE.RepeatWrapping, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter });
    expect(alphaMap).toMatchObject({ flipY: false, wrapS: THREE.ClampToEdgeWrapping, generateMipmaps: false, minFilter: THREE.LinearFilter });
    expect(map.version).toBeGreaterThan(0);
    expect(alphaMap.version).toBeGreaterThan(0);
  });
  it('rejects a missing color or alpha source', () => {
    expect(() => new ShaderMaterial(graphics, { map: new THREE.Texture(), textureType: 'image' })).toThrow('Image is required');
    expect(() => new ShaderMaterial(graphics, { alphaMap: new THREE.Texture(), textureType: 'image' })).toThrow('Alpha image is required');
  });
});
