import { MeshShadow } from '@app/engine/rendering/mesh/mesh-shadow';
import { classifySurface, SurfaceClass } from '@app/engine/rendering/mesh/surface-class';
import { buildSurfaceLayer, SURFACE_LAYER_COUNT, SurfaceLayer } from '@app/engine/rendering/mesh/surface-textures';
import { mat3, vec3, vec4 } from 'gl-matrix';
import { vi } from 'vitest';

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

describe('MeshShadow', () => {
  const setup = () => {
    // Any call works and returns an object; only what matters here is spelled out.
    const calls: Record<string, ReturnType<typeof vi.fn>> = {
      getParameter: vi.fn(() => [3, 4, 500, 600]),
      isEnabled: vi.fn((flag: string) => flag === 'SCISSOR_TEST'),
      getProgramParameter: vi.fn(() => true),
      checkFramebufferStatus: vi.fn(() => 'FRAMEBUFFER_COMPLETE'),
    };
    const gl = new Proxy(calls, {
      get: (target, key: string) => (/^[A-Z0-9_]+$/u.test(key) ? key : (target[key] ??= vi.fn(() => ({})))),
    });
    const model = {
      name: 'a',
      bounds: { center: vec3.fromValues(1, 2, 3), radius: 5 },
      layout: { attributeMap: { position: { stride: 72, offset: 0 } } },
      buffers: { vertexBuffer: {}, indexBuffer: {}, indexCount: 3 },
    };

    return { calls, model: model as never, shadow: new MeshShadow(gl as never) };
  };

  it('draws once for a still model and again when the Sun moves', () => {
    const { calls, model, shadow } = setup();
    const id = mat3.create();

    expect(shadow.update(model, id, [0, 0, 1])).toBe(true);
    shadow.update(model, id, [0, 0.0001, 1]);
    expect(calls.drawElements).toHaveBeenCalledTimes(1);
    shadow.update(model, id, [0, 0.01, 1]);
    expect(calls.drawElements).toHaveBeenCalledTimes(2);
  });

  it('puts the viewport and scissor test back', () => {
    const { calls, model, shadow } = setup();

    shadow.update(model, mat3.create(), [0, 0, 1]);
    expect(calls.viewport).toHaveBeenLastCalledWith(3, 4, 500, 600);
    expect(calls.enable.mock.calls).toEqual([['SCISSOR_TEST']]);
  });

  it.each([[[0, 0, 1]], [[0, 1, 0]], [[1, -2, 0.5]]])('fits the model in the map with depth growing away from the Sun %j', (sun) => {
    const { model, shadow } = setup();

    shadow.update(model, mat3.create(), sun);
    const dir = vec3.normalize(vec3.create(), sun as [number, number, number]);
    const at = (t: number): vec4 => vec4.transformMat4(vec4.create(), [1 + dir[0] * t, 2 + dir[1] * t, 3 + dir[2] * t, 1], shadow.matrix);

    expect(at(0)[0]).toBeCloseTo(0.5);
    expect(at(0)[1]).toBeCloseTo(0.5);
    expect(at(5)[2]).toBeGreaterThan(0);
    expect(at(5)[2]).toBeLessThan(at(-5)[2]);
    expect(at(-5)[2]).toBeLessThan(1);
  });

  it('turns itself off when the device cannot draw the map', () => {
    const { calls, model, shadow } = setup();

    calls.checkFramebufferStatus.mockReturnValue('FRAMEBUFFER_UNSUPPORTED');
    expect(shadow.update(model, mat3.create(), [0, 0, 1])).toBe(false);
    expect(calls.drawElements).toBeUndefined();
  });
});
