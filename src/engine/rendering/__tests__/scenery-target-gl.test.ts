import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SCENERY_BLOOM_LEVELS, SceneryTarget, type SceneryTargetHook } from '../scenery-target';
import { SCENERY_FINISH } from '../three/scenery-finish-types';

const three = vi.hoisted(() => ({ effects: null as unknown, scenery: null as unknown }));

vi.mock('../three/effects', async (original) => ({ ...(await original<object>()), getEffectLayer: () => three.effects }));
vi.mock('../three/scenery', async (original) => ({ ...(await original<object>()), getSceneryLayer: () => three.scenery }));

const CONSTS = {
  FRAMEBUFFER: 1,
  COLOR_ATTACHMENT0: 2,
  DEPTH_ATTACHMENT: 3,
  TEXTURE_2D: 4,
  RGBA16F: 5,
  DEPTH_COMPONENT24: 6,
  NEAREST: 7,
  LINEAR: 8,
  TEXTURE_MIN_FILTER: 9,
  TEXTURE_MAG_FILTER: 10,
  TEXTURE_WRAP_S: 11,
  TEXTURE_WRAP_T: 12,
  CLAMP_TO_EDGE: 13,
  NO_ERROR: 0,
  FRAMEBUFFER_COMPLETE: 100,
  TEXTURE_BINDING_2D: 14,
  FRAMEBUFFER_BINDING: 15,
  COLOR_BUFFER_BIT: 1,
  DEPTH_BUFFER_BIT: 2,
  SCISSOR_TEST: 20,
  BLEND: 21,
  DEPTH_TEST: 22,
  CULL_FACE: 23,
  TEXTURE0: 100,
  TEXTURE1: 101,
  TEXTURE2: 102,
  TEXTURE3: 103,
  TRIANGLES: 30,
  ALWAYS: 31,
  ONE: 32,
  VERTEX_SHADER: 33,
  FRAGMENT_SHADER: 34,
  COMPILE_STATUS: 35,
  LINK_STATUS: 36,
  VIEWPORT: 37,
  DEPTH_WRITEMASK: 38,
  DEPTH_FUNC: 39,
  BLEND_SRC_RGB: 40,
  BLEND_DST_RGB: 41,
  BLEND_SRC_ALPHA: 42,
  BLEND_DST_ALPHA: 43,
  ACTIVE_TEXTURE: 44,
  LEQUAL: 45,
  SRC_ALPHA: 46,
  ONE_MINUS_SRC_ALPHA: 47,
  COLOR_CLEAR_VALUE: 48,
};

interface FakeOpts {
  width?: number;
  height?: number;
  ext?: boolean;
  lost?: boolean;
  fbStatus?: number;
  glError?: number;
  compileOk?: boolean;
  linkOk?: boolean;
  /** Caps that isEnabled reports as on. */
  enabled?: number[];
  throwOnStorage?: unknown;
}

const makeGl = (opts: FakeOpts = {}) => {
  const o = { width: 64, height: 32, ext: true, lost: false, fbStatus: CONSTS.FRAMEBUFFER_COMPLETE, glError: 0, compileOk: true, linkOk: true, enabled: [] as number[], ...opts };
  let id = 0;
  let errCalls = 0;
  const obj = (kind: string) => ({ kind, id: ++id });
  const gl: Record<string, unknown> = {
    ...CONSTS,
    canvas: new EventTarget(),
    drawingBufferWidth: o.width,
    drawingBufferHeight: o.height,
    isContextLost: vi.fn(() => o.lost),
    getExtension: vi.fn(() => (o.ext ? {} : null)),
    isTexture: vi.fn(() => true),
    isProgram: vi.fn(() => true),
    getParameter: vi.fn((p: number) => {
      if (p === CONSTS.VIEWPORT) {
        return new Int32Array([0, 0, 10, 10]);
      }

      if (p === CONSTS.DEPTH_WRITEMASK) {
        return true;
      }

      if (p === CONSTS.ACTIVE_TEXTURE) {
        return CONSTS.TEXTURE2;
      }

      // The engine baseline the Earth passes leave before the resolve.
      if (p === CONSTS.DEPTH_FUNC) {
        return CONSTS.LEQUAL;
      }

      if (p === CONSTS.BLEND_SRC_RGB || p === CONSTS.BLEND_SRC_ALPHA) {
        return CONSTS.SRC_ALPHA;
      }

      if (p === CONSTS.BLEND_DST_RGB || p === CONSTS.BLEND_DST_ALPHA) {
        return CONSTS.ONE_MINUS_SRC_ALPHA;
      }

      return null;
    }),
    isEnabled: vi.fn((cap: number) => o.enabled.includes(cap)),
    getError: vi.fn(() => (++errCalls > 1 ? o.glError : 0)),
    createTexture: vi.fn(() => obj('tex')),
    createFramebuffer: vi.fn(() => obj('fb')),
    createShader: vi.fn(() => obj('shader')),
    createProgram: vi.fn(() => obj('prog')),
    createVertexArray: vi.fn(() => obj('vao')),
    getShaderParameter: vi.fn(() => o.compileOk),
    getProgramParameter: vi.fn(() => o.linkOk),
    getShaderInfoLog: vi.fn(() => 'shader log'),
    getProgramInfoLog: vi.fn(() => 'link log'),
    getUniformLocation: vi.fn((_p: unknown, n: string) => `loc:${n}`),
    checkFramebufferStatus: vi.fn(() => o.fbStatus),
    texStorage2D: vi.fn(() => {
      if (o.throwOnStorage) {
        throw o.throwOnStorage;
      }
    }),
  };

  for (const fn of [
    'bindTexture',
    'texParameteri',
    'bindFramebuffer',
    'framebufferTexture2D',
    'deleteFramebuffer',
    'deleteTexture',
    'deleteProgram',
    'deleteShader',
    'deleteVertexArray',
    'shaderSource',
    'compileShader',
    'attachShader',
    'linkProgram',
    'colorMask',
    'depthMask',
    'clearColor',
    'clear',
    'disable',
    'enable',
    'bindVertexArray',
    'viewport',
    'useProgram',
    'activeTexture',
    'uniform1i',
    'uniform1f',
    'uniform2f',
    'uniform4f',
    'uniformMatrix4fv',
    'drawArrays',
    'depthFunc',
    'blendFunc',
    'blendFuncSeparate',
  ]) {
    gl[fn] = vi.fn();
  }

  return { gl: gl as unknown as WebGL2RenderingContext, raw: gl as Record<string, ReturnType<typeof vi.fn>>, o };
};

beforeEach(() => {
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
    const t = new SceneryTarget(makeGl({ width: 200, height: 100 }).gl);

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
    const t = new SceneryTarget(makeGl({ width: 200, height: 100 }).gl);

    t.begin(withPasses({ temporal: null }), CLEAR);

    expect(t.jitter).toBeNull();
    expect(t.plan).toMatchObject({ width: 200, height: 100 });
  });
});

describe('SceneryTarget with three.js', () => {
  const setup = ({ isEffectReady = true, isLookReady = true, hasLook = true } = {}) => {
    const effects = { get: () => (isEffectReady ? {} : null), prepare: vi.fn(), hasFailed: () => false, run: vi.fn((..._: unknown[]) => true), remove: vi.fn() };
    const scenery = { begin: vi.fn(), prepare: () => isLookReady, hasFailed: () => false, add: vi.fn((..._: unknown[]) => true), finish: vi.fn(), remove: vi.fn() };
    const { gl, raw } = makeGl({ width: 200, height: 100 });
    const target = new SceneryTarget(gl);
    const hook = makeHook({
      getSettings: () => ({ ...makeHook().getSettings(), ...PASSES, exposureBias: 1 }),
      threeLook: hasLook ? { kind: 'look', values: () => ({ film: 1 }) } : undefined,
    });

    Object.assign(three, { effects, scenery });
    const active = target.begin(hook, CLEAR);
    if (active) {
      target.resolve(hook);
    }
    return { effects, scenery, target, active, oldDraws: raw.drawArrays.mock.calls.length };
  };

  afterEach(() => Object.assign(three, { effects: null, scenery: null }));

  it('hands over the whole end of the frame and draws nothing itself', () => {
    const { effects, scenery, oldDraws } = setup();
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
    expect(oldDraws).toBe(0);
  });

  it.each([{ isEffectReady: false }, { isLookReady: false }, { hasLook: false }])('stays on canvas during warmup %o', (state) => {
    const result = setup(state);
    expect(result.active).toBe(false);
    expect(result.oldDraws).toBe(0);
    expect(result.effects.run).not.toHaveBeenCalled();
  });
});

describe('SceneryTarget', () => {
  it('starts idle and unallocated', () => {
    const t = new SceneryTarget(makeGl().gl);

    expect(t.status).toBe('idle');
    expect(t.framebuffer).toBeNull();
    expect(t.plan).toBeNull();
    expect(t.isUsable).toBe(true);
  });

  it('begin allocates, clears and exposes framebuffer and plan', () => {
    const { gl, raw } = makeGl();
    const t = new SceneryTarget(gl);

    expect(t.begin(makeHook(), [0.1, 0.2, 0.3, 1])).toBe(true);
    expect(t.status).toBe('active');
    expect(t.framebuffer).not.toBeNull();
    expect(t.plan).toMatchObject({ width: 64, height: 32 });
    expect(t.plan?.bloom).toHaveLength(SCENERY_BLOOM_LEVELS);
    expect(raw.clearColor).toHaveBeenCalledWith(0.1, 0.2, 0.3, 1);
    expect(raw.clear).toHaveBeenCalledWith(CONSTS.COLOR_BUFFER_BIT | CONSTS.DEPTH_BUFFER_BIT);
    expect(raw.createTexture).toHaveBeenCalledTimes(2);
    expect(raw.createFramebuffer).toHaveBeenCalledTimes(1);
  });

  it('begin does not reallocate for the same size and reuses programs', () => {
    const { gl, raw } = makeGl();
    const t = new SceneryTarget(gl);
    const hook = makeHook();

    t.begin(hook, CLEAR);
    t.begin(hook, CLEAR);

    expect(raw.createTexture).toHaveBeenCalledTimes(2);
    expect(raw.createProgram).not.toHaveBeenCalled();
  });

  it('begin returns false when the context is lost or the size is empty', () => {
    expect(new SceneryTarget(makeGl({ lost: true }).gl).begin(makeHook(), CLEAR)).toBe(false);

    const empty = makeGl({ width: 0 });

    expect(new SceneryTarget(empty.gl).begin(makeHook(), CLEAR)).toBe(false);
    expect(empty.raw.createTexture).not.toHaveBeenCalled();
  });

  it('fails as unsupported without a float extension and stays failed', () => {
    const t = new SceneryTarget(makeGl({ ext: false }).gl);

    expect(t.begin(makeHook(), CLEAR)).toBe(false);
    expect(t.status).toBe('unsupported');
    expect(t.isUsable).toBe(false);
    expect(t.failureReason).toContain('EXT_color_buffer_float');
    expect(t.begin(makeHook(), CLEAR)).toBe(false);
  });

  it('fails as incomplete when a framebuffer is incomplete', () => {
    const { gl, raw } = makeGl({ fbStatus: 0 });
    const t = new SceneryTarget(gl);

    expect(t.begin(makeHook(), CLEAR)).toBe(false);
    expect(t.status).toBe('incomplete');
    expect(t.failureReason).toContain('framebuffer status 0');
    expect(t.framebuffer).toBeNull();
    expect(raw.deleteFramebuffer).toHaveBeenCalled();
  });

  it('fails as incomplete on a GL error even when framebuffers are complete', () => {
    const t = new SceneryTarget(makeGl({ glError: 1281 }).gl);

    expect(t.begin(makeHook(), CLEAR)).toBe(false);
    expect(t.status).toBe('incomplete');
    expect(t.failureReason).toContain('gl error 1281');
  });

  it('fails as error when allocation throws, using the message or the stringified value', () => {
    const a = new SceneryTarget(makeGl({ throwOnStorage: new Error('boom') }).gl);

    expect(a.begin(makeHook(), CLEAR)).toBe(false);
    expect(a.status).toBe('error');
    expect(a.failureReason).toBe('boom');

    const b = new SceneryTarget(makeGl({ throwOnStorage: 'plain' }).gl);

    b.begin(makeHook(), CLEAR);

    expect(b.failureReason).toBe('plain');
  });

  it('restores texture and framebuffer bindings after allocation', () => {
    const { gl, raw } = makeGl();

    new SceneryTarget(gl).begin(makeHook(), CLEAR);

    expect(raw.bindTexture).toHaveBeenCalledWith(CONSTS.TEXTURE_2D, null);
    expect(raw.bindFramebuffer).toHaveBeenCalledWith(CONSTS.FRAMEBUFFER, null);
  });

  it('disables a failed look before clearing the shared target', () => {
    const { gl, raw } = makeGl();
    const target = new SceneryTarget(gl);
    Object.assign(three.scenery as object, { hasFailed: () => true });
    expect(target.begin(makeHook(), CLEAR)).toBe(false);
    expect(target.status).toBe('error');
    expect(raw.clear).not.toHaveBeenCalled();
  });
  it('rebuilds everything when the context was lost and restored', () => {
    const { gl, raw, o } = makeGl();
    const t = new SceneryTarget(gl);
    const hook = makeHook();

    t.begin(hook, CLEAR);
    (gl.canvas as EventTarget).dispatchEvent(new Event('webglcontextrestored'));

    expect(t.begin(hook, CLEAR)).toBe(true);
    expect(raw.createTexture).toHaveBeenCalledTimes(4);
  });

  it('rebuilds only once per restore event', () => {
    const { gl, raw } = makeGl();
    const t = new SceneryTarget(gl);
    const hook = makeHook();

    t.begin(hook, CLEAR);
    (gl.canvas as EventTarget).dispatchEvent(new Event('webglcontextrestored'));
    t.begin(hook, CLEAR);
    t.begin(hook, CLEAR);

    expect(raw.createTexture).toHaveBeenCalledTimes(4);
  });

  it('does not probe objects with isTexture or isProgram on a steady frame', () => {
    const { gl, raw } = makeGl();
    const t = new SceneryTarget(gl);
    const hook = makeHook();

    t.begin(hook, CLEAR);
    t.resolve(hook);
    raw.isTexture.mockClear();
    raw.isProgram.mockClear();
    t.begin(hook, CLEAR);
    t.resolve(hook);

    expect(raw.isTexture).not.toHaveBeenCalled();
    expect(raw.isProgram).not.toHaveBeenCalled();
  });

  it('reset clears the failure and releases resources', () => {
    const t = new SceneryTarget(makeGl({ ext: false }).gl);

    t.begin(makeHook(), CLEAR);
    t.reset();

    expect(t.isUsable).toBe(true);
    expect(t.status).toBe('idle');
    expect(t.failureReason).toBe('');
  });

  describe('resize', () => {
    it('does nothing before allocation', () => {
      const a = makeGl();

      new SceneryTarget(a.gl).resize();

      expect(a.raw.createTexture).not.toHaveBeenCalled();
    });

    it('does nothing on a lost context', () => {
      const b = makeGl();
      const t = new SceneryTarget(b.gl);

      t.begin(makeHook(), CLEAR);
      b.o.lost = true;
      (b.gl as unknown as { drawingBufferWidth: number }).drawingBufferWidth = 10;
      t.resize();

      expect(t.plan?.width).toBe(64);
    });

    it('reallocates on a size change and keeps the target on the same size', () => {
      const { gl, raw } = makeGl();
      const t = new SceneryTarget(gl);

      t.begin(makeHook(), CLEAR);
      t.resize();

      expect(raw.createTexture).toHaveBeenCalledTimes(2);

      (gl as unknown as { drawingBufferWidth: number }).drawingBufferWidth = 128;
      t.resize();

      expect(t.plan?.width).toBe(128);
      expect(raw.createTexture).toHaveBeenCalledTimes(4);
    });

    it('releases the target when the buffer becomes empty', () => {
      const { gl } = makeGl();
      const t = new SceneryTarget(gl);

      t.begin(makeHook(), CLEAR);
      (gl as unknown as { drawingBufferHeight: number }).drawingBufferHeight = 0;
      t.resize();

      expect(t.framebuffer).toBeNull();
    });
  });

  describe('resolve', () => {
    it('does nothing when unallocated', () => {
      const { gl, raw } = makeGl();

      new SceneryTarget(gl).resolve(makeHook());

      expect(raw.drawArrays).not.toHaveBeenCalled();
    });

    it('does nothing when the target failed', () => {
      const { gl, raw } = makeGl({ ext: false });
      const t = new SceneryTarget(gl);

      t.begin(makeHook(), CLEAR);
      t.resolve(makeHook());

      expect(raw.drawArrays).not.toHaveBeenCalled();
    });

    it('restores the saved GL state afterwards', () => {
      const { gl, raw } = makeGl();
      const t = new SceneryTarget(gl);
      const hook = makeHook();

      t.begin(hook, CLEAR);
      t.resolve(hook);

      expect(raw.viewport).toHaveBeenLastCalledWith(0, 0, 10, 10);
      expect(raw.useProgram).toHaveBeenLastCalledWith(null);
      expect(raw.bindVertexArray).toHaveBeenLastCalledWith(null);
    });

    it('puts back the enable flags and active unit it read, and the engine baseline for depth and blend', () => {
      const { gl, raw } = makeGl({ enabled: [CONSTS.BLEND, CONSTS.DEPTH_TEST] });
      const t = new SceneryTarget(gl);
      const hook = makeHook();

      t.begin(hook, CLEAR);
      for (const fn of [raw.enable, raw.disable, raw.depthMask, raw.depthFunc, raw.blendFunc, raw.activeTexture]) {
        fn.mockClear();
      }
      t.resolve(hook);

      expect(raw.enable).toHaveBeenCalledWith(CONSTS.BLEND);
      expect(raw.enable).toHaveBeenCalledWith(CONSTS.DEPTH_TEST);
      expect(raw.disable).toHaveBeenLastCalledWith(CONSTS.CULL_FACE);
      expect(raw.depthMask).toHaveBeenLastCalledWith(true);
      expect(raw.depthFunc).toHaveBeenLastCalledWith(CONSTS.LEQUAL);
      expect(raw.blendFunc).toHaveBeenLastCalledWith(CONSTS.SRC_ALPHA, CONSTS.ONE_MINUS_SRC_ALPHA);
      expect(raw.activeTexture).toHaveBeenLastCalledWith(CONSTS.TEXTURE2);
      expect(raw.bindFramebuffer).toHaveBeenLastCalledWith(CONSTS.FRAMEBUFFER, null);
    });

    it('skips resolve when context loss clears the viewport mid-frame', () => {
      const { gl, raw } = makeGl();
      const t = new SceneryTarget(gl);
      const hook = makeHook();

      t.begin(hook, CLEAR);
      raw.getParameter.mockReturnValueOnce(null);
      raw.viewport.mockClear();
      t.resolve(hook);
      expect(raw.viewport).not.toHaveBeenCalled();
    });

    it('reads back only the viewport and active unit with getParameter', () => {
      const { gl, raw } = makeGl();
      const t = new SceneryTarget(gl);
      const hook = makeHook();

      t.begin(hook, CLEAR);
      raw.getParameter.mockClear();
      t.resolve(hook);

      const pnames = raw.getParameter.mock.calls.map((c) => c[0]);

      expect(pnames.sort()).toEqual([CONSTS.VIEWPORT, CONSTS.ACTIVE_TEXTURE].sort());
    });

    it('restores state if Three cannot finish', () => {
      const { gl, raw } = makeGl();
      const target = new SceneryTarget(gl);
      const hook = makeHook();
      target.begin(hook, CLEAR);
      Object.assign(three.effects as object, { run: () => false });
      target.resolve(hook);
      expect(target.status).toBe('error');
      expect(raw.bindFramebuffer).toHaveBeenLastCalledWith(CONSTS.FRAMEBUFFER, null);
    });
  });

  describe('dispose', () => {
    it('frees the shared color and depth attachments', () => {
      const { gl, raw } = makeGl();
      const t = new SceneryTarget(gl);

      t.begin(makeHook(), CLEAR);
      t.dispose();

      expect(raw.deleteTexture).toHaveBeenCalledTimes(2);
      expect(raw.deleteFramebuffer).toHaveBeenCalledTimes(1);
      expect(t.framebuffer).toBeNull();
    });

    it('stops listening for context restores', () => {
      const { gl } = makeGl();
      const canvas = gl.canvas as EventTarget;
      const add = vi.spyOn(canvas, 'addEventListener');
      const remove = vi.spyOn(canvas, 'removeEventListener');
      const t = new SceneryTarget(gl);

      t.dispose();

      expect(add).toHaveBeenCalledWith('webglcontextrestored', expect.any(Function));
      expect(remove).toHaveBeenCalledWith('webglcontextrestored', add.mock.calls[0][1]);
    });

    it('frees what the optional passes made', () => {
      const { gl, raw } = makeGl();
      const t = new SceneryTarget(gl);
      const hook = makeHook({ getSettings: () => ({ ...makeHook().getSettings(), ...PASSES }) });

      t.begin(hook, CLEAR);
      t.resolve(hook);
      t.dispose();

      expect(raw.deleteTexture.mock.calls.filter(([x]) => x)).toHaveLength(raw.createTexture.mock.calls.length);
      expect(raw.deleteFramebuffer.mock.calls.filter(([x]) => x)).toHaveLength(raw.createFramebuffer.mock.calls.length);
    });

    it('is safe on a target that never allocated', () => {
      const { gl, raw } = makeGl();

      new SceneryTarget(gl).dispose();

      expect(raw.deleteProgram).not.toHaveBeenCalled();
      expect(raw.deleteVertexArray).not.toHaveBeenCalled();
    });

    it('swallows errors from a gone context while releasing', () => {
      const { gl, raw } = makeGl();
      const t = new SceneryTarget(gl);

      t.begin(makeHook(), CLEAR);
      raw.deleteFramebuffer.mockImplementation(() => {
        throw new Error('lost');
      });
      t.dispose();

      expect(t.plan).toBeNull();
    });
  });
});
