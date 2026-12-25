import { classifySurface, SurfaceClass } from '@app/engine/rendering/mesh/surface-class';
import { buildSurfaceLayer, SURFACE_LAYER_COUNT, SurfaceLayer } from '@app/engine/rendering/mesh/surface-textures';

const gray = { metallic: 0, roughness: 0.6, baseColor: [0.5, 0.5, 0.5] };

describe('classifySurface', () => {
  it.each([
    ['ThermalBlankets', SurfaceClass.FOIL],
    ['GoldFoil.001', SurfaceClass.FOIL],
    ['CellGlass', SurfaceClass.CELL],
    ['SolarPanels.004', SurfaceClass.CELL],
    ['CellInterconnect', SurfaceClass.METAL],
    ['WingSubstrate', SurfaceClass.COMPOSITE],
    ['Solar blanket back', SurfaceClass.COMPOSITE],
    ['ThermalRadiators', SurfaceClass.RADIATOR],
    ['MachinedRails', SurfaceClass.METAL],
    ['AnodizedHousing', SurfaceClass.DARK],
    ['hullWeathered', SurfaceClass.HULL],
    ['nozzleInner', SurfaceClass.NOZZLE],
    ['lensGlass', SurfaceClass.OPTIC],
    ['GildedReflectorMesh', SurfaceClass.MESH],
    ['struct', SurfaceClass.PAINT],
  ])('%s', (name, expected) => {
    expect(classifySurface({ ...gray, name })).toBe(expected);
  });

  it('treats a gold bus as film and other paint as paint', () => {
    expect(classifySurface({ ...gray, name: 'bus', baseColor: [0.52, 0.4, 0.14] })).toBe(SurfaceClass.FOIL);
    expect(classifySurface({ ...gray, name: 'bus' })).toBe(SurfaceClass.PAINT);
  });

  it('uses the authored numbers when the name says nothing', () => {
    expect(classifySurface({ ...gray, metallic: 0.9 })).toBe(SurfaceClass.METAL);
    expect(classifySurface({ ...gray, baseColor: [0.02, 0.02, 0.02] })).toBe(SurfaceClass.DARK);
    expect(classifySurface({ ...gray, name: 'Material.007' })).toBe(SurfaceClass.PAINT);
  });
});

describe('buildSurfaceLayer', () => {
  it.each(Array.from({ length: SURFACE_LAYER_COUNT }, (_, i) => i))('layer %i repeats without a seam and is the same every time', (layer) => {
    const size = 64;
    const mips = buildSurfaceLayer(layer, size);

    expect(mips.map((mip) => mip.length)).toEqual([64, 32, 16, 8, 4, 2, 1].map((s) => s * s * 4));
    expect(buildSurfaceLayer(layer, size)[0]).toEqual(mips[0]);
    // The step across the tile edge is no bigger than the steps inside it.
    const step = (x: number): number => {
      let sum = 0;

      for (let y = 0; y < size; y++) {
        sum += Math.abs(mips[0][(y * size + x) * 4 + 3] - mips[0][(y * size + ((x + 1) % size)) * 4 + 3]);
      }

      return sum;
    };
    const inside = Array.from({ length: size - 1 }, (_, x) => step(x));

    expect(step(size - 1)).toBeLessThanOrEqual(Math.max(...inside) * 1.25);
  });

  it('gets rougher as creases shrink below a texel, so distant foil does not sparkle', () => {
    const mips = buildSurfaceLayer(SurfaceLayer.FOIL, 64);

    expect(mips.at(-1)![2]).toBeGreaterThan(mips[0].filter((_, i) => i % 4 === 2).reduce((a, b) => a + b, 0) / (64 * 64) + 10);
  });
});
