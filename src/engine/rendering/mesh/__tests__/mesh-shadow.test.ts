import { settingsManager } from '@app/engine/core/engine-settings';
import { MeshShadow } from '@app/engine/rendering/mesh/mesh-shadow';
import { AMBIENT_DIRECTIONS, AMBIENT_GRID, ambientDirection, axesAround } from '@app/engine/rendering/mesh/mesh-shadow-shader';
import type { MeshModel } from '@app/engine/rendering/mesh-manager';
import { vec3 } from 'gl-matrix';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const SUN = vec3.fromValues(0, 0, 1);
const EARTH = vec3.fromValues(0, -1, 0);
/** Frames until the ambient atlas is complete, at 8 directions a frame. */
const AMBIENT_FRAMES = AMBIENT_DIRECTIONS / 8;

const setup = () => {
  // Any call works and returns an object; only what matters here is spelled out. Constants are their own names.
  const calls: Record<string, ReturnType<typeof vi.fn>> = {
    getParameter: vi.fn(() => [3, 4, 500, 600]),
    isEnabled: vi.fn((flag: string) => flag === 'SCISSOR_TEST'),
    getProgramParameter: vi.fn(() => true),
    checkFramebufferStatus: vi.fn(() => 'FRAMEBUFFER_COMPLETE'),
    getUniformLocation: vi.fn((_program: unknown, name: string) => name),
  };
  const gl = new Proxy(calls, {
    get: (target, key: string) => (/^[A-Z0-9_]+$/u.test(key) ? key : (target[key] ??= vi.fn(() => ({})))),
  });
  const model = {
    name: 'a',
    bounds: { center: vec3.fromValues(1, 2, 3), radius: 5 },
    layout: { attributeMap: { position: { size: 3, type: 'FLOAT', normalized: false, stride: 72, offset: 0 } } },
    buffers: { vertexBuffer: {}, indexBuffer: {}, indexCount: 3 },
  } as unknown as MeshModel;
  const shadow = new MeshShadow(gl as never, {} as never, 'placeholder' as never, { sun: 7, ambient: 8 });
  const drawn = () => calls.drawElements?.mock.calls.length ?? 0;
  const uniform = (name: string) => calls.uniform1f?.mock.calls.filter((c) => c[0] === name).at(-1)?.[1];
  const settle = (sun: vec3 | null = SUN) => {
    for (let i = 0; i < AMBIENT_FRAMES; i++) {
      shadow.update(model, sun);
    }
  };

  return { calls, model, shadow, drawn, uniform, settle };
};

describe('MeshShadow', () => {
  const before = { quality: settingsManager.satelliteShadowQuality, mobile: settingsManager.isMobileModeEnabled };

  beforeEach(() => {
    settingsManager.satelliteShadowQuality = 'high';
    settingsManager.isMobileModeEnabled = false;
  });
  afterEach(() => {
    settingsManager.satelliteShadowQuality = before.quality;
    settingsManager.isMobileModeEnabled = before.mobile;
  });

  it('draws the ambient atlas once per model and the Sun picture only when the Sun moves', () => {
    const { shadow, model, drawn, settle } = setup();

    settle();
    expect(drawn()).toBe(AMBIENT_DIRECTIONS + 1);
    shadow.update(model, vec3.normalize(vec3.create(), [0, 0.0001, 1]));
    expect(drawn()).toBe(AMBIENT_DIRECTIONS + 1);
    shadow.update(model, vec3.normalize(vec3.create(), [0, 0.01, 1]));
    expect(drawn()).toBe(AMBIENT_DIRECTIONS + 2);
  });

  it('uses the ambient atlas only when every direction is drawn', () => {
    const { shadow, model, uniform, settle } = setup();

    shadow.update(model, SUN);
    shadow.bind(EARTH);
    expect([uniform('uShadowOn'), uniform('uAmbientOn')]).toEqual([1, 0]);
    settle();
    shadow.bind(EARTH);
    expect([uniform('uShadowOn'), uniform('uAmbientOn')]).toEqual([1, 1]);
  });

  it('keeps contact shading but no Sun shadow in eclipse', () => {
    const { shadow, drawn, uniform, settle } = setup();

    settle(null);
    shadow.bind(EARTH);
    expect(drawn()).toBe(AMBIENT_DIRECTIONS);
    expect([uniform('uShadowOn'), uniform('uAmbientOn')]).toEqual([0, 1]);
  });

  it('starts over for another model', () => {
    const { shadow, model, uniform, settle } = setup();

    settle();
    shadow.update({ ...model, buffers: { ...model.buffers, vertexBuffer: {} } } as MeshModel, SUN);
    shadow.bind(EARTH);
    expect(uniform('uAmbientOn')).toBe(0);
  });

  it('draws nothing and binds the placeholder when off', () => {
    const { calls, shadow, drawn, uniform, settle } = setup();

    settingsManager.satelliteShadowQuality = 'off';
    settle();
    shadow.bind(EARTH);
    expect(drawn()).toBe(0);
    expect([uniform('uShadowOn'), uniform('uAmbientOn')]).toEqual([0, 0]);
    expect(calls.bindTexture.mock.calls.slice(-2)).toEqual([
      ['TEXTURE_2D', 'placeholder'],
      ['TEXTURE_2D', 'placeholder'],
    ]);
  });

  it.each([
    ['high', false, 2048],
    ['low', false, 1024],
    ['high', true, 1024],
  ] as const)('sizes the Sun picture for %s (phone: %s)', (quality, isPhone, size) => {
    const { calls, shadow, model } = setup();

    settingsManager.satelliteShadowQuality = quality;
    settingsManager.isMobileModeEnabled = isPhone;
    shadow.update(model, SUN);
    expect(calls.texImage2D.mock.calls[0].slice(3, 5)).toEqual([size, size]);
  });

  it('puts the viewport and scissor test back', () => {
    const { calls, shadow, model } = setup();

    shadow.update(model, SUN);
    expect(calls.viewport).toHaveBeenLastCalledWith(3, 4, 500, 600);
    expect(calls.enable.mock.calls).toEqual([['DEPTH_TEST'], ['SCISSOR_TEST']]);
  });

  it('turns itself off when the device cannot draw the pictures', () => {
    const { calls, shadow, drawn, uniform, settle } = setup();

    calls.checkFramebufferStatus.mockReturnValue('FRAMEBUFFER_UNSUPPORTED');
    settle();
    shadow.bind(EARTH);
    expect(drawn()).toBe(0);
    expect(uniform('uShadowOn')).toBe(0);
    expect(calls.createFramebuffer.mock.calls.length).toBe(2);
  });
});

describe('shadow directions', () => {
  it('fill the atlas and cover the sphere evenly', () => {
    const all = Array.from({ length: AMBIENT_DIRECTIONS }, (_, i) => ambientDirection(i));
    const sum = all.reduce((a, d) => [a[0] + d[0], a[1] + d[1], a[2] + d[2]], [0, 0, 0]);

    expect(AMBIENT_GRID[0] * AMBIENT_GRID[1]).toBe(AMBIENT_DIRECTIONS);
    expect(Math.hypot(...sum) / AMBIENT_DIRECTIONS).toBeLessThan(0.05);
  });

  it.each([[[0, 0, 1]], [[0, 0, -1]], [[0, 1, 0]], [[1, -2, 0.5]]])('get right-handed perpendicular axes %j', (d) => {
    const z = vec3.normalize(vec3.create(), d as [number, number, number]);
    const axes = axesAround(z);
    const cross = vec3.cross(vec3.create(), axes.x as unknown as vec3, axes.y as unknown as vec3);

    expect(vec3.distance(cross, z)).toBeLessThan(1e-6);
    expect(vec3.length(axes.x as unknown as vec3)).toBeCloseTo(1);
  });
});
