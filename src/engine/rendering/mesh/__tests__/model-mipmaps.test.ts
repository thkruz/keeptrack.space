import * as THREE from 'three/webgpu';
import { describe, expect, it, vi } from 'vitest';
import { SurfaceDetail } from '../pbr-bindings';
import { SURFACE_LAYER_COUNT, SURFACE_TEXTURE_SIZE } from '../surface-textures';

describe('model surface mipmaps', () => {
  it('keeps the neutral map until every layer arrives, then packs layers within each level', () => {
    const surface = new SurfaceDetail({} as WebGL2RenderingContext);
    const fallback = surface.detail;
    const dispose = vi.spyOn(fallback, 'dispose');
    expect(surface.hasDetail).toBe(false);
    expect(fallback.image).toMatchObject({ width: 1, height: 1, depth: SURFACE_LAYER_COUNT });
    expect(fallback.mipmaps[0].data).toEqual(new Uint8Array(Array(SURFACE_LAYER_COUNT).fill([128, 128, 0, 128]).flat()));
    expect(() => surface.setSurfaceDetail([])).toThrow('Incomplete');
    expect(dispose).not.toHaveBeenCalled();
    const layers = Array.from({ length: SURFACE_LAYER_COUNT }, (_, i) =>
      Array.from({ length: 1 + Math.log2(SURFACE_TEXTURE_SIZE) }, (_, j) => new Uint8Array(4 * (SURFACE_TEXTURE_SIZE >> j) ** 2).fill(i * 16 + j))
    );
    surface.setSurfaceDetail(layers);
    expect(surface.hasDetail).toBe(true);
    expect(dispose).toHaveBeenCalledOnce();
    const t = surface.detail;
    expect(t.format).toBe(THREE.RGBAFormat);
    expect(t.colorSpace).toBe(THREE.NoColorSpace);
    expect(t.generateMipmaps).toBe(false);
    expect(t.mipmaps).toHaveLength(10);
    t.mipmaps.forEach(({ width, data }, level) => {
      expect(width).toBe(SURFACE_TEXTURE_SIZE >> level);
      for (let i = 0; i < SURFACE_LAYER_COUNT; i++) {
        expect(data[4 * width * width * i]).toBe(i * 16 + level);
      }
    });
    t.onUpdate!(t);
    expect(t.mipmaps.every((mip) => mip.data.byteLength === 0)).toBe(true);
  });
});
