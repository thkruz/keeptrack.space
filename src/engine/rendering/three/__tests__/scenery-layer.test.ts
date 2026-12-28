import { float, vec4 } from 'three/tsl';
import * as THREE from 'three/webgpu';
import { describe, expect, it, vi } from 'vitest';
import { DepthNodes } from '../depth-nodes';
import type { ThreeEffect } from '../fx/effect';
import { EngineTextures } from '../model-textures';
import { registerSceneryLook } from '../scenery';
import { SceneryLayer } from '../scenery-layer';
import type { SceneryLookMaker } from '../scenery-looks';
import { SceneryParams } from '../scenery-params';
import type { SceneryCanvas, SceneryPart } from '../scenery-types';
import type { ThreeView } from '../three-host';

const VIEW = { projection: [], view: [], pane: null, stage: 'test' } as unknown as ThreeView;
const TARGET = { width: 8, height: 4 } as unknown as ThreeView['nativeTarget'];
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
    nativeGpu: null as import('../webgpu/webgpu-session').NativeGpu | null,
    renderer: {
      getContext: () => ({ getError: () => 0, OUT_OF_MEMORY: 1285 }),
      initTexture: vi.fn(),
      getMaxAnisotropy: () => 4,
      resetState: vi.fn(),
      backend: {} as THREE.WebGPURenderer['backend'],
    },
    measurePass: <T>(draw: () => T) => draw(),
    readScenery: vi.fn(),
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

registerSceneryLook('painted-look', () => Promise.resolve((p) => ({ ...LOOK(p), blend: 'solid', isPainted: true })));
registerSceneryLook('picture-look', () => Promise.resolve((p) => ({ ...LOOK(p), color: p.picture('map').sample(vec4(0).xy as never) as unknown as THREE.Node<'vec4'> })));

/** The material that a part is drawn with */
const materialOf = async (kind: string, isAlphaKept = false) => {
  const { layer, host } = setup();

  registerSceneryLook(`${kind}-seen`, () => Promise.resolve((p) => ({ ...LOOK(p), blend: kind as never, isAlphaKept })));
  await prepareParts(layer, [part(1, `${kind}-seen`)]);

  return (host.compile.mock.calls as unknown as [THREE.Mesh][])[0][0].material as THREE.NodeMaterial;
};

describe('SceneryLayer', () => {
  it('caps anisotropy and resets WebGL state once per batch', () => {
    const { host, layer } = setup();
    const texture = new THREE.Texture();
    texture.anisotropy = 8;

    layer.uploadTextures((upload) => {
      upload(texture);
      upload(new THREE.Texture());
    });
    expect(texture.anisotropy).toBe(4);
    expect(host.renderer.initTexture).toHaveBeenCalledTimes(2);
    expect(host.renderer.resetState).toHaveBeenCalledTimes(1);
  });

  it('checks WebGPU allocations on the device and balances the scope on failure', async () => {
    const { host, layer } = setup();
    const device = { pushErrorScope: vi.fn(), popErrorScope: vi.fn().mockResolvedValue({}) };
    host.nativeGpu = { device } as unknown as NonNullable<typeof host.nativeGpu>;
    const full = vi.fn();
    const texture = new THREE.Texture();
    const release = vi.spyOn(texture, 'dispose');

    host.renderer.initTexture.mockImplementationOnce(() => {
      throw new Error('upload failed');
    });
    expect(() => layer.uploadTextures((upload) => upload(texture), full)).toThrow('upload failed');
    await Promise.resolve();
    expect(device.pushErrorScope).toHaveBeenCalledWith('out-of-memory');
    expect(device.popErrorScope).toHaveBeenCalledTimes(1);
    expect(full).toHaveBeenCalledOnce();
    expect(release).toHaveBeenCalledOnce();
    expect(host.renderer.resetState).not.toHaveBeenCalled();
  });

  it('changes only the alpha with the blend "alpha"', async () => {
    const { blendSrc, blendDst, blendSrcAlpha, blendDstAlpha } = await materialOf('alpha');

    expect([blendSrc, blendDst]).toEqual([THREE.ZeroFactor, THREE.OneFactor]);
    expect([blendSrcAlpha, blendDstAlpha]).toEqual([THREE.OneFactor, THREE.ZeroFactor]);
  });

  it('can keep the alpha under a solid part', async () => {
    const material = await materialOf('solid', true);

    expect(material.blending).toBe(THREE.CustomBlending);
    expect([material.blendSrc, material.blendDst]).toEqual([THREE.OneFactor, THREE.ZeroFactor]);
    expect([material.blendSrcAlpha, material.blendDstAlpha]).toEqual([THREE.ZeroFactor, THREE.OneFactor]);
  });

  describe('paint', () => {
    const CANVAS = new THREE.RenderTarget(16, 9, { depthBuffer: false });
    const paintUntilReady = async (layer: SceneryLayer, painting: SceneryPart, canvas: SceneryCanvas = CANVAS) => {
      for (let i = 0; i < 4; i++) {
        layer.begin(VIEW);
        if (layer.paint(canvas, painting)) {
          return true;
        }
        layer.finish();
        await settle();
      }

      return false;
    };

    it('compiles and draws a native sky table into the same target', async () => {
      const { layer, host } = setup();
      const target = new THREE.RenderTarget(96, 72, { depthBuffer: false, type: THREE.HalfFloatType });
      expect(await paintUntilReady(layer, part(7, 'painted-look'), target)).toBe(true);
      expect(host.compile).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ nativeTarget: target }));
      expect(host.render).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ nativeTarget: target }));
      layer.finish();
      target.dispose();
    });
    it('leaves the picture to the caller outside a pass', () => {
      expect(setup().layer.paint(CANVAS, part(1, 'painted-look'))).toBe(false);
    });

    it('fills the picture at once and leaves the parts that wait', async () => {
      const { layer, drawn, host } = setup();
      const waiting = part(1);
      const painting = part(7, 'painted-look');

      await prepareParts(layer, [waiting]);
      expect(await paintUntilReady(layer, painting)).toBe(true);
      layer.finish();
      drawn.length = 0;
      host.render.mockClear();
      layer.begin(VIEW);
      layer.add(waiting);
      expect(layer.paint(CANVAS, painting)).toBe(true);
      expect(drawn).toEqual([[7]]);
      layer.finish();
      expect(drawn).toEqual([[7], [1]]);
      const views = (host.render.mock.calls as unknown as [THREE.Scene, ThreeView][]).map(([, view]) => view);

      expect(views[0].nativeTarget).toBe(CANVAS);
      expect(views[1]).toBe(VIEW);
    });

    it('uses no depth, because the picture has none', async () => {
      const { layer, host } = setup();

      await paintUntilReady(layer, part(1, 'painted-look'));
      const material = (host.compile.mock.calls as unknown as [THREE.Mesh][])[0][0].material as THREE.NodeMaterial;

      expect(material.depthNode).toBeNull();
      expect([material.depthTest, material.depthWrite]).toEqual([false, false]);
    });

    it('leaves the picture to the caller for good when the shader fails', async () => {
      const { layer, host } = setup(() => Promise.reject(new Error('bad shader')));

      expect(await paintUntilReady(layer, part(1, 'painted-look'))).toBe(false);
      expect(host.compile).toHaveBeenCalledTimes(1);
      expect(host.render).not.toHaveBeenCalled();
    });
  });

  it('keeps shared canvas textures alive across redraws and removal', async () => {
    const { layer } = setup();
    const source = new THREE.CanvasTexture({ width: 4096, height: 2048 } as HTMLCanvasElement);
    const dispose = vi.spyOn(source, 'dispose');
    const borders = { ...part(1, 'picture-look'), pictures: { map: { source } } };
    await prepareParts(layer, [borders]);
    await prepareParts(layer, [borders]);
    layer.remove(borders.owner);
    expect(dispose).not.toHaveBeenCalled();
  });

  it('keeps atlas rows upright and releases the texture with its part', async () => {
    const { layer, host } = setup();
    const canvas = { width: 256, height: 256 } as HTMLCanvasElement;
    const glyph = { ...part(1, 'picture-look'), pictures: { map: { source: null, canvas } } };
    await prepareParts(layer, [glyph]);
    const { fragmentNode } = (host.compile.mock.calls as unknown as [THREE.Mesh][])[0][0].material as unknown as { fragmentNode: { value: THREE.Texture } };
    const texture = fragmentNode.value;
    expect(texture).toBeInstanceOf(THREE.CanvasTexture);
    expect(texture.image).toBe(canvas);
    expect(texture.flipY).toBe(false);
    const dispose = vi.spyOn(texture, 'dispose');
    layer.remove(glyph.owner);
    layer.remove(glyph.owner);
    expect(dispose).toHaveBeenCalledOnce();
  });

  it('smooths a picture that arrives later', async () => {
    const { layer, host } = setup();

    await prepareParts(layer, [{ ...part(1, 'picture-look'), pictures: { map: { source: null } } }]);
    const { fragmentNode } = (host.compile.mock.calls as unknown as [THREE.Mesh][])[0][0].material as unknown as { fragmentNode: { value: THREE.Texture } };

    // With "nearest", three.js makes a WebGPU shader that never smooths any picture.
    expect([fragmentNode.value.minFilter, fragmentNode.value.magFilter]).toEqual([THREE.LinearFilter, THREE.LinearFilter]);
  });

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
    layer.begin({ ...VIEW, nativeTarget: TARGET });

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

    layer.retry('failing-look');
    expect(layer.hasFailed(dust)).toBe(false);
    layer.add(dust);
    expect(load).toHaveBeenCalledTimes(2);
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

  it('frees a part that is removed while its shader is being prepared only when that is done', async () => {
    let finish = () => {};
    const { layer, host } = setup(() => new Promise((resolve) => (finish = resolve)));
    const planet = part(1);

    for (let i = 0; i < 3; i++) {
      layer.begin(VIEW);
      layer.add(planet);
      layer.finish();
      await settle();
    }
    const mesh = (host.compile.mock.calls as unknown as [THREE.Mesh<THREE.BufferGeometry, THREE.Material>][])[0][0];
    const freed = vi.fn();

    mesh.material.addEventListener('dispose', freed);
    mesh.geometry.addEventListener('dispose', freed);
    layer.remove(planet.owner);
    expect(freed).not.toHaveBeenCalled();
    finish();
    await settle();
    expect(freed).toHaveBeenCalledTimes(2);
  });

  it('keeps the vertices that another part still uses', async () => {
    const { layer, host } = setup();
    const [a, b] = [part(1), part(2)];

    await prepareParts(layer, [a, b]);
    const { geometry } = (host.compile.mock.calls as unknown as [THREE.Mesh][])[0][0];
    const freed = vi.fn();

    geometry.addEventListener('dispose', freed);
    layer.remove(a.owner);
    expect(freed).not.toHaveBeenCalled();
    expect(geometry.index).not.toBeNull();
    layer.remove(b.owner);
    expect(freed).toHaveBeenCalledTimes(1);
  });

  it('prepares one shader for a family, and frees it with the family', async () => {
    const { layer, host } = setup();
    const family = {};
    const tiles = [part(1), part(2)].map((p) => ({ ...p, family }));

    await prepareParts(layer, tiles);
    expect(host.compile).toHaveBeenCalledTimes(1);
    const freed = vi.fn();

    ((host.compile.mock.calls as unknown as [THREE.Mesh][])[0][0].material as THREE.Material).addEventListener('dispose', freed);
    tiles.forEach(({ owner }) => layer.remove(owner));
    expect(freed).not.toHaveBeenCalled();
    layer.removeFamily(family);
    expect(freed).toHaveBeenCalledTimes(1);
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

  it('gives a look the effect of the same owner, and names the look when there is none', () => {
    const { host } = setup();
    const shown = { ...part(0), owner: {} };
    const effect = { dispose: vi.fn() } as unknown as ThreeEffect<unknown>;
    const make = (known: ThreeEffect<unknown> | null) =>
      new SceneryParams(shown, new EngineTextures(false), { depth: host.depth, isWebGpu: false, effect: known } as unknown as ConstructorParameters<typeof SceneryParams>[2]);

    expect(make(effect).effect()).toBe(effect);
    expect(() => make(null).effect()).toThrow('No effect is ready for the scenery "test-look"');
  });
});

describe('prepare', () => {
  it('gets a part ready without drawing it, and agrees with add', async () => {
    const { layer, drawn, host } = setup();
    const p = part(3);

    expect(layer.prepare(p)).toBe(false);
    for (let i = 0; i < 3; i++) {
      layer.begin(VIEW);
      expect(layer.prepare(p)).toBe(i === 2);
      layer.finish();
      await settle();
    }
    expect(host.compile).toHaveBeenCalledOnce();
    expect(drawn).toEqual([]);
    layer.begin(VIEW);
    expect(layer.add(p)).toBe(true);
    layer.finish();
    expect(drawn).toEqual([[3]]);
  });

  it('stays false when the shader does not build', async () => {
    const { layer } = setup(() => Promise.reject(new Error('no')));
    const p = part(3);

    await prepareParts(layer, [p]);
    layer.begin(VIEW);
    expect(layer.prepare(p)).toBe(false);
  });
});
