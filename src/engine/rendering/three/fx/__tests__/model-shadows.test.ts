import { type ModelShadowInput, ModelShadows } from '@app/engine/rendering/three/fx/model-shadows/model-shadows';
import type * as THREE from 'three/webgpu';

const view = (z: number[]) => ({ x: [1, 0, 0], y: [0, 1, 0], z });
const vertices = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]);
const input = (change: Partial<ModelShadowInput> = {}): ModelShadowInput => ({
  vertices,
  stride: 3,
  offset: 0,
  indices: new Uint16Array([0, 1, 2]),
  center: [0, 0, 0],
  radius: 2,
  light: view([0, 0, 1]),
  directions: Array.from({ length: 6 }, () => view([1, 0, 0])),
  columns: 4,
  directionsPerFrame: 4,
  lightSize: 64,
  tileSize: 16,
  movedCos: 0.99,
  ...change,
});

describe('ModelShadows', () => {
  let draws: { width: number; viewport: number[]; isClear: boolean }[];
  let target: THREE.RenderTarget | null;
  let cleared: number;
  const renderer = {
    autoClear: true,
    setRenderTarget: (t: THREE.RenderTarget | null) => {
      target = t;
    },
    clear: () => {
      cleared++;
    },
    render: () => {
      draws.push({ width: target!.width, viewport: target!.viewport.toArray(), isClear: renderer.autoClear });
    },
  };
  let effect: ModelShadows;
  const frame = (of: ModelShadowInput) => {
    draws = [];
    cleared = 0;
    effect.update(of);
    effect.render(renderer as unknown as THREE.WebGPURenderer);
  };

  beforeEach(() => {
    effect = new ModelShadows();
    target = null;
  });

  it('draws the light picture at once and fills the atlas over some frames, from the top left', () => {
    frame(input());

    expect(draws.map(({ width }) => width)).toEqual([64, 64, 64, 64, 64]);
    expect(draws.slice(1).map(({ viewport }) => viewport.slice(0, 2))).toEqual([
      [0, 0],
      [16, 0],
      [32, 0],
      [48, 0],
    ]);
    // A clear on every draw would wipe the other tiles.
    expect(draws.some(({ isClear }) => isClear)).toBe(false);
    expect(renderer.autoClear).toBe(true);
    expect([effect.hasLight, effect.hasAmbient, effect.isDue]).toEqual([true, false, true]);

    frame(input());

    expect(draws.map(({ viewport }) => viewport.slice(0, 2))).toEqual([
      [0, 16],
      [16, 16],
    ]);
    expect(cleared).toBe(0);
    expect([effect.hasAmbient, effect.isDue]).toEqual([true, false]);
  });

  it('draws the light picture again only after the light has turned far enough', () => {
    frame(input());
    frame(input());

    effect.update(input({ light: view([0, 0.01, 0.99995]) }));
    expect(effect.isDue).toBe(false);
    frame(input({ light: view([0, 1, 0]) }));
    expect(draws).toHaveLength(1);
    expect(effect.lightAxes.z).toEqual([0, 1, 0]);
  });

  it('has no light picture without a light, and starts over with another mesh or size', () => {
    frame(input());
    effect.update(input({ light: null }));
    expect(effect.hasLight).toBe(false);

    for (const change of [{ vertices: vertices.slice() }, { tileSize: 32 }]) {
      frame(input());
      frame(input());
      expect(effect.hasAmbient).toBe(true);
      effect.update(input(change));
      expect(effect.hasAmbient).toBe(false);
    }
  });

  it('only clears its pictures when there are no shadows', () => {
    const off = input({ lightSize: 1, tileSize: 1 });

    frame(off);

    expect(draws).toEqual([]);
    expect(cleared).toBe(2);
    expect([effect.isDue, effect.hasLight, effect.hasAmbient]).toEqual([false, false, false]);
  });
});
