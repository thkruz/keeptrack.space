import * as THREE from 'three/webgpu';
import { describe, expect, it, vi } from 'vitest';
import { EffectLayer } from '../effect-layer';
import { registerThreeEffect } from '../effects';
import type { PreparePass, ThreeEffect } from '../fx/effect';

const settle = async () => {
  for (let i = 0; i < 12; i++) {
    await Promise.resolve();
  }
};

const setup = () => {
  const calls: string[] = [];
  let finish: () => void = () => undefined;
  const waiting = { isHeld: false };
  const effect = {
    update: vi.fn((input: number) => calls.push(`update ${input}`)),
    prepare: vi.fn(async (pass: PreparePass) => {
      await pass({} as THREE.Object3D, {} as THREE.Camera, null);
      calls.push('prepared');
    }),
    render: vi.fn(() => calls.push('render')),
    dispose: vi.fn(() => calls.push('dispose')),
  };
  const host = {
    isWebGpu: false,
    renderer: {} as THREE.WebGPURenderer,
    use: vi.fn((_stage: string, draw: () => void) => {
      draw();

      return true;
    }),
    compileWith: vi.fn(() => (waiting.isHeld ? new Promise<void>((resolve) => (finish = resolve)) : Promise.resolve())),
  };

  return { calls, effect, host, waiting, finish: () => finish(), layer: new EffectLayer(host) };
};

describe('EffectLayer', () => {
  it('leaves the drawing to the engine until the effect is loaded and prepared', async () => {
    const { calls, effect, layer } = setup();
    const owner = {};

    registerThreeEffect('normal', () => Promise.resolve(() => effect as ThreeEffect<number>));
    expect(layer.run('normal', owner, 1, 'test')).toBe(false);
    await settle();
    expect(layer.run('normal', owner, 2, 'test')).toBe(false);
    expect(layer.get(owner)).toBeNull();
    await settle();
    expect(layer.run('normal', owner, 3, 'test')).toBe(true);
    expect(calls).toEqual(['update 2', 'prepared', 'update 3', 'render']);
    expect(layer.get(owner)).toBe(effect);
  });

  it('gives a failed effect back to the engine for good', async () => {
    const { effect, host, layer } = setup();
    const owner = {};

    registerThreeEffect('broken', () => Promise.resolve(() => effect as ThreeEffect<number>));
    layer.run('broken', owner, 1, 'test');
    await settle();
    layer.run('broken', owner, 1, 'test');
    await settle();
    effect.render.mockImplementationOnce(() => {
      throw new Error('no memory');
    });
    expect(layer.hasFailed('broken', owner)).toBe(false);
    expect(layer.run('broken', owner, 1, 'test')).toBe(false);
    expect(layer.run('broken', owner, 1, 'test')).toBe(false);
    expect(layer.hasFailed('broken', owner)).toBe(true);
    expect(host.use).toHaveBeenCalledTimes(1);
    expect(layer.get(owner)).toBeNull();
    expect(effect.dispose).toHaveBeenCalledTimes(1);
    layer.remove(owner);
    expect(effect.dispose).toHaveBeenCalledTimes(1);
  });

  it('frees an effect that is removed while its shaders are prepared only afterward', async () => {
    const { calls, effect, layer, waiting, finish } = setup();
    const owner = {};

    waiting.isHeld = true;
    registerThreeEffect('removed', () => Promise.resolve(() => effect as ThreeEffect<number>));
    layer.run('removed', owner, 1, 'test');
    await settle();
    layer.run('removed', owner, 1, 'test');
    await settle();
    layer.remove(owner);
    expect(effect.dispose).not.toHaveBeenCalled();
    finish();
    await settle();
    expect(calls).toEqual(['update 1', 'prepared', 'dispose']);
    expect(layer.get(owner)).toBeNull();
  });

  it('prepares a waiting effect with the pictures of the frame in which its turn comes', async () => {
    const { calls, effect, layer, waiting, finish } = setup();
    const [first, second] = [{}, {}];

    waiting.isHeld = true;
    registerThreeEffect('queued', () => Promise.resolve(() => effect as ThreeEffect<number>));
    layer.run('queued', first, 1, 'test');
    await settle();
    layer.run('queued', first, 1, 'test');
    layer.run('queued', second, 10, 'test');
    await settle();
    expect(calls).toEqual(['update 1']);
    waiting.isHeld = false;
    finish();
    await settle();
    expect(calls).toEqual(['update 1', 'prepared']);
    layer.run('queued', second, 20, 'test');
    await settle();
    expect(calls).toEqual(['update 1', 'prepared', 'update 20', 'prepared']);
    expect(layer.run('queued', second, 30, 'test')).toBe(true);
  });

  it('frees a ready effect at once, and prepares it again for the same owner', async () => {
    const { effect, layer } = setup();
    const owner = {};

    registerThreeEffect('again', () => Promise.resolve(() => effect as ThreeEffect<number>));
    layer.run('again', owner, 1, 'test');
    await settle();
    layer.run('again', owner, 1, 'test');
    await settle();
    layer.remove(owner);
    layer.remove(owner);
    expect(effect.dispose).toHaveBeenCalledTimes(1);
    expect(layer.run('again', owner, 1, 'test')).toBe(false);
    await settle();
    expect(layer.run('again', owner, 1, 'test')).toBe(true);
  });

  it('keeps the shaders of the engine when the code of an effect does not load', async () => {
    const { layer } = setup();
    const load = vi.fn(() => Promise.reject(new Error('offline')));

    registerThreeEffect('offline', load);
    expect(layer.run('offline', {}, 1, 'test')).toBe(false);
    await settle();
    expect(layer.hasFailed('offline', {})).toBe(true);
    expect(layer.run('offline', {}, 1, 'test')).toBe(false);
    expect(load).toHaveBeenCalledTimes(1);

    layer.retry('offline');
    expect(layer.hasFailed('offline', {})).toBe(false);
    layer.run('offline', {}, 1, 'test');
    layer.retry('offline');
    layer.run('offline', {}, 1, 'test');
    // A kind that is still on its way is not asked for twice.
    expect(load).toHaveBeenCalledTimes(2);
  });

  it('names a kind that nobody registered', () => {
    const { layer } = setup();
    const kind = registerThreeEffect('gone', () => Promise.reject(new Error('never loaded')));

    kind.dispose();
    expect(() => layer.run('gone', {}, 1, 'test')).toThrow('Unknown kind of effect: gone');
  });

  it('gives up an effect whose compute shader does not build', async () => {
    const { effect, host, layer } = setup();
    const owner = {};
    const compileComputeAsync = vi.fn(async () => {
      await Promise.resolve();
      THREE.error('Async compute pipeline creation failed');
    });

    host.renderer = { compileComputeAsync } as unknown as THREE.WebGPURenderer;
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    registerThreeEffect('compute', () => Promise.resolve((tools) => ({ ...(effect as ThreeEffect<number>), prepare: () => tools.compileCompute([]) }) as ThreeEffect<number>));
    layer.run('compute', owner, 1, 'test');
    await settle();
    layer.run('compute', owner, 1, 'test');
    await settle();
    expect(compileComputeAsync).toHaveBeenCalledOnce();
    expect(layer.hasFailed('compute', owner)).toBe(true);
  });
});
