import { BufferGeometry } from '@app/engine/rendering/buffer-geometry';
import { RingGeometry } from '@app/engine/rendering/ring-geometry';
import { mat4, vec3 } from 'gl-matrix';
import { describe, expect, it, vi } from 'vitest';

const makeGl = () =>
  ({
    createBuffer: vi.fn(() => ({}) as WebGLBuffer),
    bindBuffer: vi.fn(),
    bufferData: vi.fn(),
    ARRAY_BUFFER: 0x8892,
    ELEMENT_ARRAY_BUFFER: 0x8893,
    STATIC_DRAW: 0x88e4,
    UNSIGNED_SHORT: 0x1403,
    UNSIGNED_INT: 0x1405,
  }) as unknown as WebGL2RenderingContext;

describe('BufferGeometry.lookAt', () => {
  it('uses +Y as up when aiming straight up the Z axis', () => {
    const g = new BufferGeometry();

    g.lookAt(vec3.fromValues(0, 0, 5));

    const expected = mat4.create();

    mat4.lookAt(expected, [0, 0, 0], [0, 0, 0], [0, 1, 0]);
    expect([...g.localMvMatrix]).toEqual([...expected]);
  });

  it('uses +Z as up and the vector as the target otherwise', () => {
    const g = new BufferGeometry();

    g.lookAt(vec3.fromValues(1, 2, 3));

    const expected = mat4.create();

    mat4.lookAt(expected, [0, 0, 0], [1, 2, 3], [0, 0, 1]);
    expect([...g.localMvMatrix]).toEqual([...expected]);
  });

  it('does not take the straight-up path when aiming down the Z axis', () => {
    const g = new BufferGeometry();

    g.lookAt(vec3.fromValues(0, 0, -5));

    const expected = mat4.create();

    mat4.lookAt(expected, [0, 0, 0], [0, 0, -5], [0, 0, 1]);
    expect([...g.localMvMatrix]).toEqual([...expected]);
  });
});

describe('RingGeometry vertex layout', () => {
  const upload = (isSkipTexture: boolean) => {
    const gl = makeGl();

    const ring = new RingGeometry(gl, { innerRadius: 1, outerRadius: 3, thetaSegments: 4, phiSegments: 2, isSkipTexture });
    expect(ring.getSortedIndices().length).toBeGreaterThan(0);
    const calls = (gl.bufferData as ReturnType<typeof vi.fn>).mock.calls.filter((c) => c[1] instanceof Float32Array);

    return calls[0][1] as Float32Array;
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
