import { float, vec4 } from 'three/tsl';
import type * as THREE from 'three/webgpu';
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
});
