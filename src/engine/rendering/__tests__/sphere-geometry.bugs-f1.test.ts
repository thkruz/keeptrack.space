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

  expect(geometry.ellipsoid).toBeNull();

  return combined;
};

const STRIDE = 8;

describe('SphereGeometry sweep with a nonzero start (F1 item 1)', () => {
  /*
   * Independent expectation: a sweep of `length` starting at `start` visits start, start + length/n, ... start + length.
   * The vertical sweep is measured from the south pole, so a vertex's latitude is sweepAngle - pi/2 (z = sin latitude).
   */
  it('puts the last ring at thetaStart + thetaLength (measured from the south pole)', () => {
    const n = 4;
    const w = 4;
    const thetaStart = 0.2;
    const thetaLength = Math.PI / 2;
    const combined = build({ radius: 1, widthSegments: w, heightSegments: n, thetaStart, thetaLength });

    expect(combined.length / STRIDE).toBe((n + 1) * (w + 1));
    for (let r = 0; r <= n; r++) {
      const expectedLat = thetaStart + (thetaLength * r) / n - Math.PI / 2;
      const z = combined[r * (w + 1) * STRIDE + 2];

      expect(z).toBeCloseTo(Math.sin(expectedLat), 5);
    }
  });

  it('puts the last column at phiStart + phiLength', () => {
    const w = 4;
    const phiStart = 0.3;
    const phiLength = Math.PI;
    const combined = build({ radius: 1, widthSegments: w, heightSegments: 4, phiStart, phiLength });

    // Equator row (r = 2) has latitude 0 for the default theta sweep, so x = cos(phi), y = sin(phi).
    for (let c = 0; c <= w; c++) {
      const phi = phiStart + (phiLength * c) / w;
      const base = (2 * (w + 1) + c) * STRIDE;

      expect(combined[base]).toBeCloseTo(Math.cos(phi), 5);
      expect(combined[base + 1]).toBeCloseTo(Math.sin(phi), 5);
    }
  });
});
