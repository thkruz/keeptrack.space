import { ServiceLocator } from '@app/engine/core/service-locator';
import { graphicsFor } from '@app/engine/rendering/graphics-device';
import * as THREE from 'three/webgpu';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SceneryTarget, type SceneryTargetHook } from '../scenery-target';
import { SCENERY_FINISH } from '../three/scenery-finish-types';
import { isBottomFirstTarget } from '../three/target-orientation';

const three = vi.hoisted(() => ({ effects: null as unknown, scenery: null as unknown }));

vi.mock('../three/effects', async (original) => ({ ...(await original<object>()), getEffectLayer: () => three.effects }));
vi.mock('../three/scenery', async (original) => ({ ...(await original<object>()), getSceneryLayer: () => three.scenery }));

const host = {
  isWebGpu: false,
  renderer: { setRenderTarget: vi.fn(), setClearColor: vi.fn(), clear: vi.fn() },
  use: (_stage: string, draw: () => void) => {
    draw();
    return true;
  },
};
const makeGl = ({ width = 800, height = 600 } = {}) => {
  const raw = { drawingBufferWidth: width, drawingBufferHeight: height, lost: false, canvas: new EventTarget(), getExtension: () => ({}), isContextLost: () => raw.lost };
  return { gl: raw as unknown as WebGL2RenderingContext, raw };
};
afterEach(() => {
  vi.restoreAllMocks();
});
beforeEach(() => {
  host.isWebGpu = false;
  vi.clearAllMocks();
  vi.spyOn(ServiceLocator, 'getRenderer').mockReturnValue({ threeHost: host } as never);

  three.effects = { get: () => ({}), run: vi.fn(() => true), remove: vi.fn(), hasFailed: () => false };
  three.scenery = { begin: vi.fn(), prepare: () => true, hasFailed: () => false, add: vi.fn(() => true), finish: vi.fn(), remove: vi.fn() };
});

const makeHook = (over: Partial<SceneryTargetHook> = {}): SceneryTargetHook => ({
  isEnabled: () => true,
  threeLook: { kind: 'hdr', values: () => ({}) },
  getSettings: () => ({ bloomIntensity: 1, bloomRadius: 1, bloomThreshold: 1, gamma: 2.2, sunBoost: 1 }),
  ...over,
});

const CLEAR = [0, 0, 0, 1];

const PASSES = {
  temporal: { renderScale: 0.5 },
  exposure: { key: 0.25, strength: 0.6, minEv: -1, maxEv: 2, dimRate: 3, brightenRate: 1 },
  focus: { distance: 1, radius: 0.01 },
};

describe('SceneryTarget optional passes', () => {
  const withPasses = (over = {}) => makeHook({ getSettings: () => ({ ...makeHook().getSettings(), ...PASSES, ...over }) });

  it('draws the scenery smaller, moves it by less than a pixel each frame and keeps the canvas size for the result', () => {
    const t = new SceneryTarget(graphicsFor(makeGl({ width: 200, height: 100 }).gl));

    expect(t.begin(withPasses(), CLEAR)).toBe(true);
    expect(t.plan).toMatchObject({ width: 100, height: 50, outputWidth: 200, outputHeight: 100 });
    const first = t.jitter;

    t.resolve(withPasses());
    t.begin(withPasses(), CLEAR);

    expect(t.jitter).not.toEqual(first);
    expect(Math.abs(first![0])).toBeLessThanOrEqual(1 / 100);
    expect(Math.abs(first![1])).toBeLessThanOrEqual(1 / 50);
  });

  it('has no offset and full size without temporal antialiasing', () => {
    const t = new SceneryTarget(graphicsFor(makeGl({ width: 200, height: 100 }).gl));

    t.begin(withPasses({ temporal: null }), CLEAR);

    expect(t.jitter).toBeNull();
    expect(t.plan).toMatchObject({ width: 200, height: 100 });
  });
});

describe('SceneryTarget with three.js', () => {
  const setup = ({ isEffectReady = true, isLookReady = true, hasLook = true } = {}) => {
    const effects = { get: () => (isEffectReady ? {} : null), prepare: vi.fn(), hasFailed: () => false, run: vi.fn((..._: unknown[]) => true), remove: vi.fn() };
    const scenery = { begin: vi.fn(), prepare: () => isLookReady, hasFailed: () => false, add: vi.fn((..._: unknown[]) => true), finish: vi.fn(), remove: vi.fn() };
    const { gl } = makeGl({ width: 200, height: 100 });
    const target = new SceneryTarget(graphicsFor(gl));
    const hook = makeHook({
      getSettings: () => ({ ...makeHook().getSettings(), ...PASSES, exposureBias: 1 }),
      threeLook: hasLook ? { kind: 'look', values: () => ({ film: 1 }) } : undefined,
    });

    Object.assign(three, { effects, scenery });
    const active = target.begin(hook, CLEAR);
    if (active) {
      target.resolve(hook);
    }
    return { effects, scenery, target, active, clears: host.renderer.clear.mock.calls.length };
  };

  afterEach(() => Object.assign(three, { effects: null, scenery: null }));

  it('hands over the whole end of the frame after a single clear', () => {
    const { effects, scenery, clears } = setup();
    const [kind, , input] = effects.run.mock.calls[0];

    expect(kind).toBe(SCENERY_FINISH);
    expect(input).toMatchObject({
      width: 100,
      height: 50,
      outputWidth: 200,
      outputHeight: 100,
      gain: 2,
      focus: PASSES.focus,
      exposure: PASSES.exposure,
      bloom: { threshold: 1, radius: 1 },
    });
    expect(scenery.add.mock.calls[0][0]).toMatchObject({ kind: 'look', values: { film: 1 } });
    expect(clears).toBe(1);
  });

  it.each([{ isEffectReady: false }, { isLookReady: false }, { hasLook: false }])('stays on canvas during warmup %o', (state) => {
    const result = setup(state);
    expect(result.active).toBe(false);
    expect(result.clears).toBe(0);
    expect(result.effects.run).not.toHaveBeenCalled();
  });
});

describe('native scenery attachments', () => {
  it.each([true, false])('clears one HDR color and depth pair, then hands the same textures to the finish pass (WebGPU %s)', (gpu) => {
    host.isWebGpu = gpu;
    const { gl } = makeGl();
    const t = new SceneryTarget(graphicsFor(gl));
    const hook = makeHook();
    expect(t.renderTarget).toBeNull();
    expect(t.begin(hook, [0.25, 0.5, 0.75, 0.9])).toBe(true);
    const target = t.renderTarget!;
    expect(isBottomFirstTarget(target)).toBe(true);
    expect(target.samples).toBe(0);
    expect(target.texture).toMatchObject({ type: THREE.HalfFloatType, format: THREE.RGBAFormat, generateMipmaps: false });
    expect(target.depthTexture).toMatchObject({ isDepthTexture: true, type: gpu ? THREE.FloatType : THREE.UnsignedIntType, minFilter: THREE.NearestFilter });
    expect(host.renderer.setRenderTarget.mock.calls[0][0]).toBe(target);
    expect(host.renderer.setClearColor).toHaveBeenCalledWith(new THREE.Color(0.25, 0.5, 0.75), 0.9);
    expect(host.renderer.clear).toHaveBeenCalledExactlyOnceWith(true, true, false);
    t.resolve(hook);
    const input = (three.effects as any).run.mock.calls[0][2];
    expect(input.color).toBe(target.texture);
    expect(input.depth).toBe(target.depthTexture);
    t.begin(hook, CLEAR);
    expect(t.renderTarget).toBe(target);
    expect(host.renderer.clear).toHaveBeenCalledTimes(2);
  });

  it('does not ask WebGPU for a float extension, but refuses an unsupported WebGL2 target', () => {
    const { gl } = makeGl();
    gl.getExtension = vi.fn(() => null);
    const t = new SceneryTarget(graphicsFor(gl));
    host.isWebGpu = true;
    expect(t.begin(makeHook(), CLEAR)).toBe(true);
    expect(gl.getExtension).not.toHaveBeenCalled();
    t.reset();
    host.isWebGpu = false;
    expect(t.begin(makeHook(), CLEAR)).toBe(false);
    expect(t.status).toBe('unsupported');
    expect(t.isUsable).toBe(false);
    expect(t.renderTarget).toBeNull();
  });

  it('replaces attachments only when dimensions change and releases the last pair on disposal', () => {
    const { gl, raw } = makeGl();
    const t = new SceneryTarget(graphicsFor(gl));
    t.resize();
    expect(t.plan).toBeNull();
    t.begin(makeHook(), CLEAR);
    const old = t.renderTarget!;
    const release = vi.spyOn(old, 'dispose');
    t.resize();
    expect(t.renderTarget).toBe(old);
    raw.drawingBufferWidth = 731;
    t.resize();
    expect(release).toHaveBeenCalledOnce();
    expect(t.renderTarget!.width).toBe(731);
    const last = vi.spyOn(t.renderTarget!, 'dispose');
    t.dispose();
    t.dispose();
    expect(last).toHaveBeenCalledOnce();
    expect(t.renderTarget).toBeNull();
  });

  it('skips an empty buffer or a lost context and reinitializes on restoration', () => {
    const { gl, raw } = makeGl();
    const t = new SceneryTarget(graphicsFor(gl));
    t.begin(makeHook(), CLEAR);
    const old = t.renderTarget;
    raw.lost = true;
    expect(t.begin(makeHook(), CLEAR)).toBe(false);
    t.resolve(makeHook());
    expect((three.effects as any).run).not.toHaveBeenCalled();
    raw.lost = false;
    raw.canvas.dispatchEvent(new Event('webglcontextrestored'));
    t.begin(makeHook(), CLEAR);
    expect(t.renderTarget).not.toBe(old);
    const next = t.renderTarget;
    t.begin(makeHook(), CLEAR);
    expect(t.renderTarget).toBe(next);
    raw.drawingBufferHeight = 0;
    t.resize();
    expect(t.plan).toBeNull();
    expect(t.begin(makeHook(), CLEAR)).toBe(false);
  });

  it('captures at full size with no history or automatic exposure', () => {
    const { gl } = makeGl({ width: 400, height: 240 });
    const t = new SceneryTarget(graphicsFor(gl));
    const hook = makeHook({ getSettings: () => ({ ...makeHook().getSettings(), ...PASSES }) });
    t.begin(hook, CLEAR, true);
    t.resolve(hook);
    expect((three.effects as any).run.mock.calls[0][2]).toMatchObject({ width: 400, height: 240, jitter: null, exposure: null, motion: null });
  });

  it.each(['clear', 'display', 'effect', 'compile'])('gives up after a %s failure and permits an explicit retry', (failure) => {
    const { gl, raw } = makeGl();
    const t = new SceneryTarget(graphicsFor(gl));
    const hook = makeHook();
    if (failure === 'clear') {
      host.renderer.clear.mockImplementationOnce(() => {
        throw new Error('unavailable');
      });
    }
    if (failure === 'display') {
      (three.scenery as any).add.mockReturnValueOnce(false);
    }
    if (failure === 'effect') {
      (three.effects as any).run.mockReturnValueOnce(false);
    }
    if (failure === 'compile') {
      Object.assign(three.scenery!, { hasFailed: vi.fn().mockReturnValueOnce(true) });
    }
    if (t.begin(hook, CLEAR)) {
      t.resolve(hook);
    }
    expect(t.isUsable).toBe(false);
    expect(t.renderTarget).toBeNull();
    expect(t.begin(hook, CLEAR)).toBe(false);
    expect((three.effects as any).remove).toHaveBeenCalledOnce();
    if (failure === 'clear') {
      raw.canvas.dispatchEvent(new Event('webglcontextrestored'));
    } else {
      t.reset();
    }
    expect(t.isUsable).toBe(true);
    expect(t.begin(hook, CLEAR)).toBe(true);
  });
});
