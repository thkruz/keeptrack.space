import { SphereGeometry } from '@app/engine/rendering/sphere-geometry';
import { vi } from 'vitest';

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

type Params = ConstructorParameters<typeof SphereGeometry>[1];

const build = (params: Params) => {
  const spy = vi.spyOn(SphereGeometry.prototype, 'setCombinedBuffer');

  const geometry = new SphereGeometry(makeGl(), params);
  const combined = [...(spy.mock.calls.at(-1)![1] as number[])];

  spy.mockRestore();

  return { geometry, combined };
};

/** [x, y, z] of each vertex (stride 8; radius 1 so position equals the unit direction). */
const positions = (combined: number[]) => {
  const out: number[][] = [];

  for (let i = 0; i < combined.length; i += 8) {
    out.push([combined[i], combined[i + 1], combined[i + 2]]);
  }

  return out;
};

describe('SphereGeometry sweeps keep a full grid', () => {
  it('keeps every vertex of a reversed (negative) latitude sweep and ends at thetaStart + thetaLength', () => {
    // thetaStart 0.5, thetaLength -2, 2 segments: theta = 0.5 - hs - pi/2 (z = sin theta).
    // The request is 3 rows of 3 vertices, so all 9 must exist (the index buffer addresses a full 3 x 3 grid).
    const v = positions(build({ radius: 1, widthSegments: 2, heightSegments: 2, thetaStart: 0.5, thetaLength: -2 }).combined);

    expect(v.length).toBe(9);
    expect(v[0][2]).toBeCloseTo(Math.sin(0.5 - Math.PI / 2), 6);
    expect(v[8][2]).toBeCloseTo(Math.sin(0.5 - 2 - Math.PI / 2), 6);
  });

  it('keeps every vertex of a reversed (negative) longitude sweep and ends at phiStart + phiLength', () => {
    // phiStart 1, phiLength -0.5, 2 segments, one equator ring (theta 0): phi = 1, 0.75, 0.5.
    const v = positions(build({ radius: 1, widthSegments: 2, heightSegments: 1, thetaStart: Math.PI / 2, thetaLength: 0, phiStart: 1, phiLength: -0.5 }).combined);

    expect(v.length).toBe(6);
    expect(v[0][0]).toBeCloseTo(Math.cos(1), 6);
    expect(v[2][0]).toBeCloseTo(Math.cos(0.5), 6);
    expect(v[2][1]).toBeCloseTo(Math.sin(0.5), 6);
  });

  it('keeps the last column of a longitude sweep whose step does not divide evenly', () => {
    // 0.7 / 7 * 7 can differ from 0.7 by an ulp; the 8th column must still exist at phi = 0.7.
    const v = positions(build({ radius: 1, widthSegments: 7, heightSegments: 1, thetaStart: Math.PI / 2, thetaLength: 0, phiLength: 0.7 }).combined);

    expect(v.length).toBe(16);
    expect(v[7][0]).toBeCloseTo(Math.cos(0.7), 9);
    expect(v[7][1]).toBeCloseTo(Math.sin(0.7), 9);
  });
});
