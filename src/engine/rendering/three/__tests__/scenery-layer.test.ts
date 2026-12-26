import { float, vec4 } from 'three/tsl';
import * as THREE from 'three/webgpu';
import { describe, expect, it, vi } from 'vitest';
import { DepthNodes } from '../depth-nodes';
import { registerSceneryLook } from '../scenery';
import { SceneryLayer } from '../scenery-layer';
import type { SceneryLookMaker } from '../scenery-looks';
import type { SceneryPart } from '../scenery-types';
import type { ThreeView } from '../three-host';

const VIEW = { projection: [], view: [], pane: null, stage: 'test' } as unknown as ThreeView;
const TARGET = { width: 8, height: 4 } as unknown as ThreeView['target'];
const SHAPE = { vertices: new Float32Array(24), indices: new Uint16Array([0, 1, 2]) };
const LOOK: SceneryLookMaker = () => ({ blend: 'mixed', color: vec4(1, 1, 1, float(1)) as unknown as THREE.Node<'vec4'> });

const settle = async () => {
  for (let i = 0; i < 10; i++) {
    await Promise.resolve();
  }
};

const setup = (compile: () => Promise<void> = () => Promise.resolve()) => {
  const drawn: number[][] = [];
  const host = {
    isWebGpu: false,
    depth: new DepthNodes(false),
    canvasRect: { width: 100, height: 50 },
    compile: vi.fn(compile),
    render: vi.fn((scene: THREE.Scene) => {
      drawn.push([...scene.children].sort((a, b) => a.renderOrder - b.renderOrder).map((child) => child.matrixWorld.elements[12]));
    }),
  };

  return { host, drawn, layer: new SceneryLayer(host) };
};

/** `x` tells the parts apart in what was drawn. */
const part = (x: number, kind = 'test-look'): SceneryPart => ({ owner: {}, kind, shape: SHAPE, offset: [x, 0, 0], values: { light: 1 } });

const prepareParts = async (layer: SceneryLayer, parts: SceneryPart[], view = VIEW) => {
  for (let i = 0; i <= parts.length + 1; i++) {
    layer.begin(view);
    parts.forEach((p) => layer.add(p));
    layer.finish();
    await settle();
  }
};

registerSceneryLook('test-look', () => Promise.resolve(LOOK));
const OWN_DEPTH = float(0.5) as unknown as THREE.Node<'float'>;

registerSceneryLook('ground-look', () => Promise.resolve((p) => ({ ...LOOK(p), blend: 'veil', isAlphaKept: true, depth: OWN_DEPTH })));
registerSceneryLook('copies-look', () =>
  Promise.resolve((p) => {
    const { geometry, corner } = p.squares({ direction: 3 });

    return { ...LOOK(p), geometry, clip: p.onScreen(vec4(corner, 0, 1) as unknown as THREE.Node<'vec4'>) };
  })
);

describe('SceneryLayer', () => {
  it('leaves everything to the engine outside a pass', () => {
    expect(setup().layer.add(part(1))).toBe(false);
  });

  it('leaves a part to the engine until its shader is ready', async () => {
    const { layer } = setup();
    const planet = part(1);

    layer.begin(VIEW);
    expect(layer.add(planet)).toBe(false);
    layer.finish();
    await prepareParts(layer, [planet]);
    layer.begin(VIEW);

    expect(layer.add(planet)).toBe(true);
  });

  it('draws the parts together, in the order they were added', async () => {
    const { layer, drawn, host } = setup();
    const parts = [part(3), part(1), part(2)];

    await prepareParts(layer, parts);
    drawn.length = 0;
    host.render.mockClear();
    layer.begin(VIEW);
    parts.forEach((p) => layer.add(p));
    layer.finish();

    expect(drawn).toEqual([[3, 1, 2]]);
  });

  it('draws what it has before the engine draws a part that is not ready', async () => {
    const { layer, drawn } = setup();
    const ready = [part(1), part(2)];

    await prepareParts(layer, ready);
    drawn.length = 0;
    layer.begin(VIEW);
    layer.add(ready[0]);
    expect(layer.add(part(9))).toBe(false);
    expect(drawn).toEqual([[1]]);
    layer.add(ready[1]);
    layer.finish();

    expect(drawn).toEqual([[1], [2]]);
  });

  it('prepares a part again for the scenery picture', async () => {
    const { layer } = setup();
    const planet = part(1);

    await prepareParts(layer, [planet]);
    layer.begin({ ...VIEW, target: TARGET });

    expect(layer.add(planet)).toBe(false);
  });

  it('prepares one part at a time', async () => {
    const { layer, host } = setup(() => new Promise(() => undefined));

    await prepareParts(layer, [part(1), part(2)]);

    expect(host.compile).toHaveBeenCalledTimes(1);
  });

  it('leaves a part to the engine for good when its shader fails', async () => {
    const { layer, host } = setup(() => Promise.reject(new Error('bad shader')));
    const planet = part(1);

    await prepareParts(layer, [planet]);
    layer.begin(VIEW);

    expect(layer.add(planet)).toBe(false);
    expect(host.compile).toHaveBeenCalledTimes(1);
  });

  it('asks a plugin once for its look, and leaves the part to the engine when that fails', async () => {
    const load = vi.fn(() => Promise.reject(new Error('offline')));
    const { layer } = setup();
    const dust = part(1, 'failing-look');

    registerSceneryLook('failing-look', load);
    await prepareParts(layer, [dust]);
    layer.begin(VIEW);

    expect(layer.add(dust)).toBe(false);
    expect(load).toHaveBeenCalledTimes(1);
  });

  it('refuses a kind that nobody registered', () => {
    const { layer } = setup();

    layer.begin(VIEW);

    expect(() => layer.add(part(1, 'nobody'))).toThrow('Unknown kind of scenery: nobody');
  });

  it('frees a removed part and starts over when it comes back', async () => {
    const { layer, drawn } = setup();
    const planet = part(1);

    await prepareParts(layer, [planet]);
    layer.begin(VIEW);
    layer.add(planet);
    layer.remove(planet.owner);
    drawn.length = 0;
    layer.finish();
    layer.begin(VIEW);

    expect(drawn).toEqual([]);
    expect(layer.add(planet)).toBe(false);
  });

  it('keeps the canvas opaque and uses its own depth when a look asks for that', async () => {
    const { layer, host } = setup();
    const ground = part(1, 'ground-look');
    let mesh: THREE.Mesh | null = null;

    host.render.mockImplementation((scene) => {
      mesh = (scene.children[0] as THREE.Mesh) ?? mesh;
    });
    await prepareParts(layer, [ground]);

    const material = mesh!.material as THREE.NodeMaterial;

    expect([material.blendSrcAlpha, material.blendDstAlpha]).toEqual([THREE.ZeroFactor, THREE.OneFactor]);
    expect([material.blendSrc, material.blendDst]).toEqual([THREE.OneFactor, THREE.SrcAlphaFactor]);
    expect(material.depthNode).toBe(OWN_DEPTH);
  });

  describe('copies', () => {
    const data = new Float32Array(12);
    const stars = (): SceneryPart => ({ ...part(1, 'copies-look'), shape: null, copies: { data, floats: 3, count: 4, version: 1, moving: 1 } });
    const watch = async () => {
      const { layer, host } = setup();
      const seen: { count: number; ranges: number[] }[] = [];
      let version = 0;

      host.render.mockImplementation((scene) => {
        const geometry = (scene.children[0] as THREE.Mesh).geometry as THREE.InstancedBufferGeometry;
        const numbers = (geometry.getAttribute('direction') as THREE.InterleavedBufferAttribute).data;

        seen.push({ count: geometry.instanceCount, ranges: numbers.version === version ? [] : numbers.updateRanges.map((r) => r.count) });
        ({ version } = numbers);
      });
      const planet = stars();
      const draw = () => {
        layer.begin(VIEW);
        layer.add(planet);
        layer.finish();
      };

      for (let i = 0; i < 5 && seen.length === 0; i++) {
        draw();
        await settle();
      }

      return { planet, draw, seen };
    };

    it('sends all of them at first, then only those that move', async () => {
      const { draw, seen } = await watch();

      draw();
      expect(seen).toEqual([
        { count: 4, ranges: [12] },
        { count: 4, ranges: [3] },
      ]);
    });

    it('sends all of them again after a change, also when there are fewer', async () => {
      const { planet, draw, seen } = await watch();

      planet.copies = { ...planet.copies!, version: 2, count: 2 };
      draw();
      expect(seen.at(-1)).toEqual({ count: 2, ranges: [6] });
    });

    it('sends nothing when nothing moves', async () => {
      const { planet, draw, seen } = await watch();

      planet.copies = { ...planet.copies!, moving: 0 };
      draw();
      expect(seen.at(-1)).toEqual({ count: 4, ranges: [] });
    });
  });
});
