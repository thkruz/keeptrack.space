import { keepTrackApi as appKeepTrackApi } from '@app/keepTrackApi';
import { keepTrackApi } from '@keeptrack/plugin-api';
import { vi } from 'vitest';

/**
 * The five render getters return narrow views, not the live managers. A manager carries the WebGL context, the canvas
 * and the dot buffers' owner; the view must expose none of those and must not link back to the class.
 */
class FakeManager {
  gl = { fake: 'gl' };
  domElement = { fake: 'canvas' };
  secretInternal = 1;
  positionData = new Float32Array([1, 2, 3]);
  inViewData = new Int8Array([1]);
  sensorPos = { x: 1, y: 2, z: 3, lat: 4, lon: 5, gmst: 6 };
  isCapturing = false;
  dt = 16;
  clear = vi.fn(() => 'cleared');
  removeLinesByKind = vi.fn(() => 'removed');
  getCurrentPosition = vi.fn((id: number) => ({ x: id, y: 0, z: 0 }));
}

const GETTERS = ['getDotsManager', 'getOrbitManager', 'getLineManager', 'getColorSchemeManager', 'getRenderer'] as const;

describe('render service views', () => {
  const manager = new FakeManager();
  const original: Record<string, unknown> = {};

  beforeEach(() => {
    for (const name of GETTERS) {
      original[name] = (appKeepTrackApi as unknown as Record<string, unknown>)[name];
      (appKeepTrackApi as unknown as Record<string, unknown>)[name] = () => manager;
    }
  });

  afterEach(() => {
    for (const name of GETTERS) {
      (appKeepTrackApi as unknown as Record<string, unknown>)[name] = original[name];
    }
  });

  it.each(GETTERS)('%s returns a frozen null-prototype object that is not the manager', (name) => {
    const view = keepTrackApi[name]() as unknown as Record<string, unknown>;

    expect(view).not.toBe(manager);
    expect(Object.getPrototypeOf(view)).toBeNull();
    expect(Object.isFrozen(view)).toBe(true);
    expect(view.constructor).toBeUndefined();
    expect(view instanceof FakeManager).toBe(false);
    for (const forbidden of ['gl', 'domElement', 'secretInternal', 'canvas', 'scene']) {
      expect(forbidden in view, `${name}.${forbidden}`).toBe(false);
    }
  });

  it('returns the same object on every call', () => {
    for (const name of GETTERS) {
      expect(keepTrackApi[name]()).toBe(keepTrackApi[name]());
    }
  });

  it('getRenderer exposes frame state only, read live', () => {
    const renderer = keepTrackApi.getRenderer();

    expect(Object.keys(renderer).sort()).toEqual(['dt', 'isCapturing', 'projectionCameraMatrix', 'sensorPos']);
    manager.dt = 33;
    expect(renderer.dt).toBe(33);
    expect(renderer.sensorPos?.lat).toBe(4);
  });

  it('getDotsManager delegates methods and exposes the typed arrays as read-only live views', () => {
    const dots = keepTrackApi.getDotsManager();

    expect(dots.getCurrentPosition(7)).toEqual({ x: 7, y: 0, z: 0 });
    expect(dots.positionData).toBe(manager.positionData);
    expect(dots.positionData.length).toBe(3);
  });

  it('writes to a view are rejected: members have no setter and the object is frozen', () => {
    const dots = keepTrackApi.getDotsManager() as unknown as Record<string, unknown>;

    expect(() => {
      dots.positionData = new Float32Array(1);
    }).toThrow(TypeError);
    expect(() => {
      dots.injected = 1;
    }).toThrow(TypeError);
    expect(manager.positionData[0]).toBe(1);
  });

  it('getLineManager forwards a call to the live manager and throws PluginApiUnavailableError when it is missing', () => {
    expect(keepTrackApi.getLineManager().removeLinesByKind('x')).toBe('removed');
    expect(manager.removeLinesByKind).toHaveBeenCalledTimes(1);
    (appKeepTrackApi as unknown as Record<string, unknown>).getLineManager = () => undefined;
    expect(() => keepTrackApi.getLineManager().removeLinesByKind('x')).toThrow(/not built yet/u);
  });
});
