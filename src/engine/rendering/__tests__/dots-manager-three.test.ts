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

  const draw = () => manager.draw(mat4.create());

  beforeEach(() => {
    setupStandardEnvironment();
    manager = ServiceLocator.getDotsManager();
    manager.isReady = true;
    settingsManager.cruncherReady = true;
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
    draw();
    const [data, view, shape] = layer.draw.mock.calls[0] as [DotData, DotView, DotShape];

    expect(data.positions).toBe(manager.positionData);
    expect(data.status).toBe(manager.sizeData);
    expect(data.edits).toBe(manager.edits);
    expect(view.count).toBeLessThanOrEqual(10);
    expect(Object.values(shape).every((value) => typeof value === 'number' && Number.isFinite(value))).toBe(true);
    expect(layer.forget).not.toHaveBeenCalled();
  });

  describe('positions far from Earth', () => {
    const mars = [213456789.123, -98765432.1, 45678901.7] as const;

    it('gives back the position in full precision', () => {
      expect(manager.setPosition(4, ...mars)).toBe(true);
      expect(manager.positionData[12]).not.toBe(mars[0]);
      expect(manager.getPositionArray(4)).toEqual(mars);
      expect(manager.getRenderedPositionArray(4)).toEqual(mars);
      expect(manager.getCurrentPosition(4)).toEqual({ x: mars[0], y: mars[1], z: mars[2] });
    });

    it('keeps the exact position of an object that is updated from the dots', () => {
      const object = { isStatic: () => false, velocity: { x: 0, y: 0, z: 0 }, position: { x: 0, y: 0, z: 0 } };

      manager.velocityData = new Float32Array(30);
      manager.setPosition(4, ...mars);
      manager.updatePosVel(object as never, 4);
      expect(object.position).toEqual({ x: mars[0], y: mars[1], z: mars[2] });
    });

    it('drops the exact position when something else writes the slot', () => {
      manager.setPosition(4, ...mars);
      manager.positionData[13] = 7000;
      expect(manager.getPositionArray(4)).toEqual([Math.fround(mars[0]), 7000, Math.fround(mars[2])]);
    });

    it('hands over only the exact positions that still hold', () => {
      manager.setPosition(4, ...mars);
      manager.setPosition(5, ...mars);
      manager.positionData[15] = 1;
      draw();
      const { exactPositions } = layer.draw.mock.calls[0][0] as DotData;

      expect([...exactPositions.keys()]).toEqual([4]);
    });

    it('refuses an index past the end', () => {
      expect(manager.setPosition(10, ...mars)).toBe(false);
    });
  });

  it('forgets the previous view when the catalog becomes unavailable', () => {
    manager.isReady = false;
    draw();
    expect(layer.forget).toHaveBeenCalledOnce();
    expect(layer.draw).not.toHaveBeenCalled();
  });

  it('passes the active pane and frame to Three.js', () => {
    const pane = { width: 800, height: 500 };
    vi.spyOn(ServiceLocator, 'getViewportManager').mockReturnValue({ activePane: pane, frame: 42 } as never);
    draw();
    expect(layer.draw.mock.calls[0][1].pane).toBe(pane);
    expect(layer.draw.mock.calls[0][3]).toBe(42);
  });

  it('requests the ID visualization from the same layer', () => {
    manager.debugShowPicking = true;
    draw();
    expect(layer.draw.mock.calls[0][5]).toBe(true);
  });

  it('does not submit a legacy draw when shaders are still compiling', () => {
    const gl = ServiceLocator.getRenderer().gl;
    const legacy = vi.spyOn(gl, 'drawArrays').mockClear();

    layer.draw.mockReturnValue(false);
    draw();
    expect(layer.draw).toHaveBeenCalledOnce();
    expect(legacy).not.toHaveBeenCalled();
  });
});
