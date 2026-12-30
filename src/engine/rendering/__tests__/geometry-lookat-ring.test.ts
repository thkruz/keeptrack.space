import { BufferGeometry } from '@app/engine/rendering/buffer-geometry';
import { RingGeometry } from '@app/engine/rendering/ring-geometry';
import { mat4, vec3 } from 'gl-matrix';
import { describe, expect, it, vi } from 'vitest';

describe('RingGeometry vertex layout', () => {
  const upload = (isSkipTexture: boolean) => {
    const ring = new RingGeometry({ innerRadius: 1, outerRadius: 3, thetaSegments: 4, phiSegments: 2, isSkipTexture });
    expect(ring.getSortedIndices().length).toBeGreaterThan(0);
    return ring.sceneryShape!.vertices;
  };

  it('packs position, normal and uv (8 floats per vertex) by default', () => {
    const data = upload(false);

    expect(data.length).toBe(5 * 3 * 8);
    // first vertex: inner radius at theta 0, normal up, u 0, v 0
    expect([...data.slice(0, 8)]).toEqual([1, 0, 0, 0, 0, 1, 0, 0]);
    // last vertex of the first ring row: u 0, v 1
    expect(data[4 * 8 + 6]).toBe(0);
    expect(data[4 * 8 + 7]).toBe(1);
  });

  it('omits uv (6 floats per vertex) when skipping the texture', () => {
    const data = upload(true);

    expect(data.length).toBe(5 * 3 * 6);
    expect([...data.slice(0, 6)]).toEqual([1, 0, 0, 0, 0, 1]);
    // outer ring vertex starts at radius 3
    expect(data[10 * 6]).toBeCloseTo(3);
  });
});
