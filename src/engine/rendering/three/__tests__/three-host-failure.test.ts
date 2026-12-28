import { ThreeHost } from '@app/engine/rendering/three/three-host';
import * as THREE from 'three/webgpu';
import { afterEach, describe, expect, it, vi } from 'vitest';

const setup = (isLost = false) => {
  const setSize = vi.fn(() => {
    throw new Error('three.js broke');
  });
  // Any use of the renderer fails; the test does not depend on which call comes first.
  const renderer = new Proxy({} as Record<string, unknown>, { get: () => setSize, set: () => true });
  const gl = new Proxy({} as Record<string, unknown>, {
    get: (_target, name) => (name === 'isContextLost' ? () => isLost : name === 'isWebGpu' ? false : /^[A-Z]/u.test(String(name)) ? 1 : () => null),
  });
  const onFailure = vi.fn();
  const Host = ThreeHost as unknown as new (...args: unknown[]) => ThreeHost;
  const host = new Host(gl, renderer, onFailure);
  const view = { projection: new Float32Array(16), near: 1, far: 2, width: 8, height: 4, target: null } as never;

  return { host, onFailure, setSize, draw: () => host.render(new THREE.Scene(), view) };
};

describe('ThreeHost when three.js breaks while it draws', () => {
  afterEach(() => vi.restoreAllMocks());

  it('warns and reports it once, then leaves the picture to the engine', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const { host, onFailure, setSize, draw } = setup();

    expect(draw).not.toThrow();
    const calls = setSize.mock.calls.length;

    draw();
    expect(setSize.mock.calls.length).toBe(calls);
    expect(onFailure).toHaveBeenCalledOnce();
    expect(warn).toHaveBeenCalledOnce();
    const work = vi.fn();

    expect(host.use('test', work)).toBe(false);
    expect(work).not.toHaveBeenCalled();
  });

  it('does not blame three.js for a lost context', () => {
    const { onFailure, draw } = setup(true);

    draw();
    expect(onFailure).not.toHaveBeenCalled();
  });
});

describe('ThreeHost native state', () => {
  it('checks a WebGPU pane before connecting external draws and rejects the wrong device', () => {
    const Host = ThreeHost as unknown as new (...args: unknown[]) => ThreeHost;
    const session = { nativeGpu: {}, device: {}, samples: 4, drawingBufferWidth: 800, drawingBufferHeight: 600 };
    const host = new Host(session, { setSize: vi.fn() }, vi.fn());
    const pane = { x: 20, y: 30, width: 120, height: 90 };
    const commands = { flush: vi.fn(), flushCanvas: vi.fn(), releaseCanvas: vi.fn() };
    host.setPane(pane);
    expect(host.hasCanvasPane(pane)).toBe(true);
    expect(host.hasCanvasPane({ ...pane, x: 21 })).toBe(false);
    host.setPane(null);
    expect(host.hasCanvasPane(pane)).toBe(false);
    expect(() => host.connectCanvas({} as GPUDevice, commands)).toThrow('Mismatched WebGPU device');
    session.drawingBufferWidth++;
    host.setPane(pane);
    expect(commands.releaseCanvas).not.toHaveBeenCalled();
    host.connectCanvas(session.device as GPUDevice, commands);
    session.drawingBufferHeight++;
    host.setPane(null);
    expect(commands.releaseCanvas).toHaveBeenCalledOnce();
  });
});
