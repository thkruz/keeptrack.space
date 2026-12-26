import { ServiceLocator } from '@app/engine/core/service-locator';
import type { DotsManager } from '@app/engine/rendering/dots-manager';
import type { DotData, DotShape, DotView } from '@app/engine/rendering/three/dot-types';
import * as dots from '@app/engine/rendering/three/dots';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { mat4 } from 'gl-matrix';
import { vi } from 'vitest';

describe('DotsManager draws with three.js', () => {
  let manager: DotsManager;
  let layer: { draw: ReturnType<typeof vi.fn>; forget: ReturnType<typeof vi.fn> };

  const draw = (target: WebGLFramebuffer | null = null): boolean => manager['drawWithThree_'](mat4.create(), target);

  beforeEach(() => {
    setupStandardEnvironment();
    manager = ServiceLocator.getDotsManager();
    manager['settings_'] = settingsManager;
    manager.positionData = new Float32Array(30);
    manager.sizeData = new Int8Array(10);
    layer = { draw: vi.fn(() => true), forget: vi.fn() };
    vi.spyOn(dots, 'getDotLayer').mockImplementation(() => layer as never);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('hands over the arrays of the engine, not copies', () => {
    expect(draw()).toBe(true);
    const [data, view, shape] = layer.draw.mock.calls[0] as [DotData, DotView, DotShape];

    expect(data.positions).toBe(manager.positionData);
    expect(data.status).toBe(manager.sizeData);
    expect(data.edits).toBe(manager.edits);
    expect(view.count).toBeLessThanOrEqual(10);
    expect(Object.values(shape).every((value) => typeof value === 'number' && Number.isFinite(value))).toBe(true);
    expect(layer.forget).not.toHaveBeenCalled();
  });

  it('forgets the last picture when three.js refuses, so a pick cannot use an old view', () => {
    layer.draw.mockReturnValue(false);

    expect(draw()).toBe(false);
    expect(layer.forget).toHaveBeenCalledTimes(1);
  });

  it('leaves pictures of other sizes to the engine', () => {
    expect(draw({} as WebGLFramebuffer)).toBe(false);
    expect(layer.draw).not.toHaveBeenCalled();
    expect(layer.forget).toHaveBeenCalledTimes(1);
  });

  it('leaves the dots to the engine while a plugin has its own shader and no three.js version of it', () => {
    manager['shaderProvider_'] = {} as never;

    expect(draw()).toBe(false);
    expect(layer.draw).not.toHaveBeenCalled();
  });

  it('does nothing when three.js is off', () => {
    vi.spyOn(dots, 'getDotLayer').mockReturnValue(null);

    expect(draw()).toBe(false);
  });
});
