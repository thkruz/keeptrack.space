import * as THREE from 'three/webgpu';
import { describe, expect, it, vi } from 'vitest';
import { isBottomFirstTarget } from '../target-orientation';
import { ThreeCanvas } from '../three-canvas';

const setup = (samples: number) => {
  const prior = new THREE.RenderTarget(4, 4);
  const renderer = {
    setRenderTarget: vi.fn(),
    getRenderTarget: () => prior,
    setViewport: vi.fn(),
    setScissor: vi.fn(),
    setScissorTest: vi.fn(),
    render: vi.fn(),
    clear: vi.fn(),
    setClearColor: vi.fn(),
  };
  return { renderer, prior, canvas: new ThreeCanvas(renderer as never, samples) };
};

describe('ThreeCanvas', () => {
  const pane = { x: 5, y: 12, width: 35, height: 22 };
  it('maps a bottom-first viewport into the WebGL2 canvas, leaving presentation to the browser', () => {
    const { canvas, renderer } = setup(0);
    canvas.pane(pane, 100, 80);
    expect(renderer.setViewport).toHaveBeenCalledWith(5, 46, 35, 22);
    expect(renderer.setScissorTest).toHaveBeenCalledWith(true);
    canvas.present();
    expect(renderer.render).not.toHaveBeenCalled();
    canvas.pane(null, 100, 80);
    expect(renderer.setScissorTest).toHaveBeenLastCalledWith(false);
  });
  it('retains multisampled WebGPU color and depth and clips a pane clear to its rectangle', () => {
    const { canvas, renderer } = setup(4);
    const target = canvas.target!;
    expect(isBottomFirstTarget(target)).toBe(true);
    expect(target.samples).toBe(4);
    expect(target.depthTexture?.type).toBe(THREE.FloatType);
    canvas.pane(pane, 100, 80);
    expect(target.viewport.toArray()).toEqual([5, 12, 35, 22]);
    expect(target.scissor.equals(target.viewport)).toBe(true);
    expect(target.scissorTest).toBe(true);
    canvas.clear([0, 1, 0, 1], pane);
    expect(renderer.render).toHaveBeenCalledOnce();
    expect(renderer.clear).not.toHaveBeenCalled();
    canvas.pane(null, 100, 80);
    canvas.clear([1, 0, 0, 1], null);
    expect(target.scissorTest).toBe(false);
    expect(renderer.clear).toHaveBeenCalledWith(true, true, false);
  });
  it('restores the previous render target even if presentation fails', () => {
    const { canvas, renderer, prior } = setup(4);
    renderer.render.mockImplementation(() => {
      throw new Error('lost');
    });
    expect(() => canvas.present()).toThrow('lost');
    expect(renderer.setRenderTarget.mock.calls).toEqual([[null], [prior]]);
  });
});
