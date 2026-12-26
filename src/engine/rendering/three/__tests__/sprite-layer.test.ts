import type { DepthNodes } from '@app/engine/rendering/three/depth-nodes';
import { DrawOrder } from '@app/engine/rendering/three/draw-order';
import { SpriteLayer } from '@app/engine/rendering/three/sprite-layer';
import type { SpriteImage } from '@app/engine/rendering/three/sprite-types';
import { float } from 'three/tsl';
import * as THREE from 'three/webgpu';

const canvas = () => ({ width: 4, height: 4 }) as unknown as OffscreenCanvas;

describe('SpriteLayer', () => {
  let layer: SpriteLayer;
  let scene: THREE.Scene;
  let order: DrawOrder;
  const visible = () => (scene.children as THREE.Mesh[]).filter((o) => o.visible).sort((a, b) => a.renderOrder - b.renderOrder);
  const count = (mesh: THREE.Mesh) => (mesh.geometry as THREE.InstancedBufferGeometry).instanceCount;
  const numbers = (mesh: THREE.Mesh, name: string, i: number) => Array.from((mesh.geometry.attributes[name].array as Float32Array).slice(i * 4, i * 4 + 4));

  beforeEach(() => {
    scene = new THREE.Scene();
    order = new DrawOrder();
    layer = new SpriteLayer({ logDepth: () => float(0.5) } as unknown as DepthNodes, scene, order, false);
  });

  it('keeps the anchor and the tint for all quads that follow', () => {
    const sprites = layer.begin({ look: 'glow', depth: 'test' });

    sprites.anchor(1, 2, 3, 150);
    sprites.quad(0, 0, 0.5, 0.25);
    sprites.tint(1, 0, 0, 0.5);
    sprites.quad(0.5, 0, 0.5, 0.25, 0.5, 0, 1, 0.5);
    layer.finish();

    const [mesh] = visible();

    expect(count(mesh)).toBe(2);
    expect(numbers(mesh, 'spriteAnchor', 1)).toEqual([1, 2, 3, 150]);
    expect(numbers(mesh, 'spriteTint', 0)).toEqual([1, 1, 1, 1]);
    expect(numbers(mesh, 'spriteTint', 1)).toEqual([1, 0, 0, 0.5]);
    expect(numbers(mesh, 'spriteUv', 0)).toEqual([0, 0, 1, 1]);
    expect(numbers(mesh, 'spriteUv', 1)).toEqual([0.5, 0, 1, 0.5]);
  });

  it('keeps every sprite when there are more than fit', () => {
    const sprites = layer.begin({ look: 'glow', depth: 'test' });

    for (let i = 0; i < 1000; i++) {
      sprites.anchor(i, 0, 0, 0);
      sprites.quad(0, 0, 1, 1);
    }
    layer.finish();

    const [mesh] = visible();

    expect(count(mesh)).toBe(1000);
    expect([0, 255, 256, 999].map((i) => numbers(mesh, 'spriteAnchor', i)[0])).toEqual([0, 255, 256, 999]);
  });

  it('draws the groups in the order of the calls, with the depth that was asked for', () => {
    for (const depth of ['none', 'test', 'write'] as const) {
      layer.begin({ look: 'pin', depth }).quad(0, 0, 1, 1);
      order.next();
    }
    layer.finish();

    const materials = visible().map((o) => o.material as THREE.Material);

    expect(materials.map((m) => [m.depthTest, m.depthWrite])).toEqual([
      [false, false],
      [true, false],
      [true, true],
    ]);
  });

  it('hides empty groups and the groups of the last frame', () => {
    layer.begin({ look: 'glow', depth: 'test' }).quad(0, 0, 1, 1);
    layer.finish();
    expect(visible()).toHaveLength(1);

    layer.reset();
    layer.finish();
    expect(visible()).toHaveLength(0);

    layer.begin({ look: 'glow', depth: 'test' });
    layer.finish();
    expect(visible()).toHaveLength(0);
  });

  it('frees the old picture when the canvas is replaced, and keeps the shader', () => {
    const image: SpriteImage = { canvas: canvas(), minAlpha: 0.1 };
    const dispose = vi.spyOn(THREE.CanvasTexture.prototype, 'dispose');
    const materialOf = () => {
      layer.begin({ look: image, depth: 'none' }).quad(0, 0, 1, 1);
      layer.finish();
      const { material } = visible()[0];

      layer.reset();

      return material;
    };
    const first = materialOf();

    expect(materialOf()).toBe(first);
    expect(dispose).not.toHaveBeenCalled();
    image.canvas = canvas();
    expect(materialOf()).toBe(first);
    expect(dispose).toHaveBeenCalledTimes(1);
  });
});
