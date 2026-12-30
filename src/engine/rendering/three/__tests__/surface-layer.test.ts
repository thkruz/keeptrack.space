import type { DepthNodes } from '@app/engine/rendering/three/depth-nodes';
import { SurfaceLayer } from '@app/engine/rendering/three/surface-layer';
import type { SurfaceShape } from '@app/engine/rendering/three/surface-types';
import { mat4 } from 'gl-matrix';
import { float } from 'three/tsl';
import type * as THREE from 'three/webgpu';

const RED = [1, 0, 0, 0.5];
const BLUE = [0, 0, 1, 0.25];
const triangle = (x: number) => new Float32Array([x, 0, 0, x, 1, 0, x, 0, 1]);
const INDICES = [0, 1, 2];
const shapeAt = (x: number): SurfaceShape => ({ vertices: triangle(x), indices: new Uint16Array(INDICES), version: 0 });

describe('SurfaceLayer', () => {
  let layer: SurfaceLayer;
  const visible = () => (layer.scene.children as THREE.Mesh[]).filter((mesh) => mesh.visible).sort((a, b) => a.renderOrder - b.renderOrder);
  const nextFrame = () => {
    layer.finish();
    layer.reset();
  };

  beforeEach(() => {
    layer = new SurfaceLayer({ logDepth: () => float(0.5) } as unknown as DepthNodes);
  });

  it('merges neighboring fills into one draw, with moved indices and own colors', () => {
    layer.fill(triangle(1), INDICES, RED);
    layer.fill(triangle(2), INDICES, BLUE);
    layer.finish();

    const [mesh, ...others] = visible();
    const { position, color } = mesh.geometry.attributes;

    expect(others).toHaveLength(0);
    expect(mesh.geometry.drawRange.count).toBe(6);
    expect([...mesh.geometry.index!.array.slice(0, 6)]).toEqual([0, 1, 2, 3, 4, 5]);
    expect([position.getX(0), position.getX(3)]).toEqual([1, 2]);
    expect([...color.array.slice(0, 4), ...color.array.slice(12, 16)]).toEqual([...RED, ...BLUE]);
  });

  it('separates ground fills from ordinary fills without disabling Earth occlusion', () => {
    const logDepth = vi.fn(() => float(0.5));
    layer = new SurfaceLayer({ logDepth } as unknown as DepthNodes);
    layer.fill(triangle(1), INDICES, RED);
    layer.fill(triangle(2), INDICES, BLUE, { isGround: true });
    nextFrame();
    expect(visible()).toHaveLength(2);
    expect(visible()[1].material).toMatchObject({ depthTest: true, depthWrite: false });
    expect(logDepth).toHaveBeenLastCalledWith({ wScale: 0.999 });
  });

  it('copies fill arrays, so a caller can reuse its own', () => {
    const vertices = triangle(1);

    layer.fill(vertices, INDICES, RED);
    vertices.fill(9);
    layer.finish();

    expect(visible()[0].geometry.attributes.position.getX(0)).toBe(1);
  });

  it('keeps the order of the calls when a surface comes between two fills', () => {
    const shape = shapeAt(5);

    layer.fill(triangle(1), INDICES, RED);
    layer.surface(shape, { color: RED });
    layer.fill(triangle(2), INDICES, RED);
    layer.finish();

    expect(visible().map((mesh) => mesh.geometry.attributes.position.getX(0))).toEqual([1, 5, 2]);
  });

  it('keeps what it has when a batch outgrows its buffers', () => {
    for (let i = 0; i < 400; i++) {
      layer.fill(triangle(i), INDICES, RED);
    }
    layer.finish();

    const [mesh, ...others] = visible();

    expect(others).toHaveLength(0);
    expect(mesh.geometry.drawRange.count).toBe(1200);
    for (const i of [0, 170, 171, 399]) {
      expect(mesh.geometry.attributes.position.getX(i * 3)).toBe(i);
      expect(mesh.geometry.index!.getX(i * 3)).toBe(i * 3);
    }
  });

  it('hides what nobody asked for in this frame', () => {
    const shape = shapeAt(5);

    layer.fill(triangle(1), INDICES, RED);
    layer.surface(shape, { color: RED });
    nextFrame();
    expect(layer.isEmpty).toBe(true);
    layer.surface(shape, { color: RED });
    layer.finish();

    expect(visible().map((mesh) => mesh.geometry.attributes.position.getX(0))).toEqual([5]);
  });

  it('keeps the mesh of a surface and uploads only after a new version', () => {
    const shape = shapeAt(5);

    layer.surface(shape, { color: RED });
    const [mesh] = visible();
    const position = mesh.geometry.attributes.position as THREE.BufferAttribute;
    const before = position.version;

    nextFrame();
    layer.surface(shape, { color: BLUE });
    expect(visible()[0]).toBe(mesh);
    expect(position.version).toBe(before);
    nextFrame();
    shape.version++;
    layer.surface(shape, { color: BLUE });
    expect(position.version).toBe(before + 1);
  });

  it('builds a surface again when its arrays were replaced', () => {
    const shape = shapeAt(5);

    layer.surface(shape, { color: RED });
    nextFrame();
    shape.vertices = triangle(6);
    layer.surface(shape, { color: RED });

    expect(visible().map((mesh) => mesh.geometry.attributes.position.getX(0))).toEqual([6]);
  });

  it('applies the matrix first and the world shift second', () => {
    layer.surface(shapeAt(0), { color: RED, matrix: mat4.fromTranslation(mat4.create(), [1, 2, 3]), shift: [10, 20, 30] });

    expect(visible()[0].matrixWorld.elements.slice(12, 15)).toEqual([11, 22, 33]);
  });

  it('frees a surface at once on release, and by itself after 300 frames without a draw', () => {
    const [released, forgotten] = [shapeAt(1), shapeAt(2)];

    layer.surface(released, { color: RED });
    layer.surface(forgotten, { color: RED });
    layer.release(released);
    expect(layer.scene.children).toHaveLength(1);
    for (let i = 0; i <= 300; i++) {
      nextFrame();
    }
    expect(layer.scene.children).toHaveLength(1);
    nextFrame();
    expect(layer.scene.children).toHaveLength(0);
  });

  it('keeps the warm-up shapes, so their shaders stay', () => {
    layer.requestOneOfEach();
    const count = layer.scene.children.length;

    for (let i = 0; i < 400; i++) {
      nextFrame();
    }

    expect(count).toBe(7);
    expect(layer.scene.children).toHaveLength(count);
    expect(visible()).toHaveLength(0);
  });

  it('ignores empty shapes', () => {
    layer.fill(new Float32Array(0), INDICES, RED);
    layer.surface({ vertices: new Float32Array(0), indices: new Uint16Array(0), version: 0 }, { color: RED });

    expect(layer.isEmpty).toBe(true);
  });
});
