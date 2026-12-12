import { buildIrregularSurface, IrregularBodyShape } from '@app/engine/rendering/irregular-body-shape';
import { describe, expect, it } from 'vitest';

const POINT_SHAPE: IrregularBodyShape = {
  semiAxesKm: [0, 0, 0],
  craters: [],
  roughnessKm: 0,
  roughnessFrequency: 2,
  seed: 1,
};

describe('buildIrregularSurface degenerate geometry', () => {
  it('falls back to a zero normal when the surface collapses to a point', () => {
    const surface = buildIrregularSurface(POINT_SHAPE, 4, 4);

    expect(surface.maxRadiusKm).toBe(0);
    expect(surface.combined).toHaveLength(5 * 5 * 8);
    for (let v = 0; v < 25; v++) {
      expect(surface.combined.slice(v * 8, v * 8 + 6).every((c) => c === 0)).toBe(true);
    }
  });

  it('emits two triangles per grid cell', () => {
    expect(buildIrregularSurface(POINT_SHAPE, 3, 2).indices).toHaveLength(3 * 2 * 6);
  });
});
