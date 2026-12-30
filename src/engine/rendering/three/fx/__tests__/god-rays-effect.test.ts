import { GodRaysEffect, type GodRaysInput } from '@app/engine/rendering/three/fx/god-rays/god-rays-effect';
import { float } from 'three/tsl';
import * as THREE from 'three/webgpu';
import { vi } from 'vitest';

const IDENTITY = new THREE.Matrix4().toArray();
const shape = () => ({ vertices: new Float32Array(24), stride: 8, indices: new Uint16Array([0, 1, 2]) });

const input = (occluders: GodRaysInput['occluders']): GodRaysInput => ({
  width: 64,
  height: 32,
  projection: new THREE.Matrix4().makePerspective(-1, 1, 1, -1, 1, 100).toArray(),
  view: IDENTITY,
  sun: { shape: shape(), matrix: IDENTITY, size: 2, picture: new THREE.Texture(), lightDirection: [1, 0, 0], textureBlend: 0, time: 0, isTexture: false },
  occluders,
  depthNode: () => float(0.5) as never,
});

const fakeRenderer = (coordinateSystem: number) => {
  const drawn: { visible: number; near: number[] }[] = [];
  const renderer = {
    coordinateSystem,
    getClearColor: (color: THREE.Color) => color,
    getClearAlpha: () => 0,
    setClearColor: vi.fn(),
    setRenderTarget: vi.fn(),
    render: (scene: THREE.Scene, camera: THREE.Camera) => {
      const { elements } = camera.projectionMatrix;

      drawn.push({ visible: scene.children.filter((child) => child.visible).length, near: [elements[10], elements[14]] });
    },
  };

  return { drawn, renderer: renderer as unknown as THREE.WebGPURenderer };
};

describe('God rays effect', () => {
  it('draws the Sun and only the bodies of this frame, and frees the shapes that left', () => {
    const effect = new GodRaysEffect();
    const { drawn, renderer } = fakeRenderer(THREE.WebGLCoordinateSystem);
    const disposed = vi.spyOn(THREE.BufferGeometry.prototype, 'dispose');

    effect.update(
      input([
        { shape: shape(), matrix: IDENTITY },
        { shape: shape(), matrix: IDENTITY },
      ])
    );
    effect.render(renderer);
    disposed.mockClear();
    effect.update(input([]));
    effect.render(renderer);

    expect(drawn.map((d) => d.visible)).toEqual([3, 1]);
    // The two bodies, and the Sun shape of the frame before
    expect(disposed).toHaveBeenCalledTimes(3);
    effect.dispose();
    disposed.mockRestore();
  });

  it('turns the depth range of the camera into 0 to 1 for WebGPU only', () => {
    const effect = new GodRaysEffect();
    const gl = fakeRenderer(THREE.WebGLCoordinateSystem);
    const gpu = fakeRenderer(THREE.WebGPUCoordinateSystem);

    effect.update(input([]));
    effect.render(gl.renderer);
    effect.render(gpu.renderer);

    const [a, b] = gl.drawn[0].near;

    expect(gpu.drawn[0].near[0]).toBeCloseTo((a - 1) / 2, 6);
    expect(gpu.drawn[0].near[1]).toBeCloseTo(b / 2, 6);
    effect.dispose();
  });
});
