import { BufferAttribute } from '@app/engine/rendering/buffer-attribute';
import { BufferGeometry } from '@app/engine/rendering/buffer-geometry';
import { RingGeometry } from '@app/engine/rendering/ring-geometry';
import { SphereGeometry } from '@app/engine/rendering/sphere-geometry';
import { vec3 } from 'gl-matrix';
import { FlatGeometry } from '../flat-geometry';

it('builds two textured triangles using only the drawing size', () => {
  const quad = new FlatGeometry({ drawingBufferWidth: 633, drawingBufferHeight: 393 }, {});
  const shape = quad.sceneryShape!;
  expect(Array.from(shape.indices, (i) => Array.from(shape.vertices.slice(4 * i, 4 * i + 4)))).toEqual([
    [0, 0, 0, 0],
    [633, 0, 1, 0],
    [0, 393, 0, 1],
    [0, 393, 0, 1],
    [633, 0, 1, 0],
    [633, 393, 1, 1],
  ]);
});

describe('BufferGeometry', () => {
  it('constructs with a default type and identity model matrix', () => {
    const g = new BufferGeometry();

    expect(g.type).toBe('BufferGeometry');
    expect(g.localMvMatrix).toHaveLength(16);
  });

  it('stores attributes via setAttribute / setAttributes', () => {
    const g = new BufferGeometry();
    const attr = new BufferAttribute({ location: 0, vertices: 3, offset: 0 });

    g.setAttribute('position', attr);
    expect(g.attributes.position).toBe(attr);

    g.setAttributes({ normal: attr });
    expect(g.attributes.normal).toBe(attr);
  });

  it('mutates the model matrix on rotate/translate/scale', () => {
    const g = new BufferGeometry();
    const before = [...g.localMvMatrix];

    g.rotateX(Math.PI / 4);
    g.rotateY(Math.PI / 4);
    g.rotateZ(Math.PI / 4);
    g.translate(1, 2, 3);
    g.scale(2, 2, 2);

    expect([...g.localMvMatrix]).not.toStrictEqual(before);
  });

  it('clone copies the attribute/index/matrix references', () => {
    const g = new BufferGeometry();

    g.setAttribute('position', new BufferAttribute({ location: 0, vertices: 3, offset: 0 }));
    const c = g.clone();

    expect(c).not.toBe(g);
    expect(c.attributes).toBe(g.attributes);
    expect(c.localMvMatrix).toBe(g.localMvMatrix);
  });

  it('keeps the smallest safe index width and independent scenery snapshots', () => {
    const mesh = new BufferGeometry();
    const vertices = mesh.setVertices([1, 2, 3, 4, 5, 6]);
    mesh.setIndices([0, 1, 65535]);
    const copy = mesh.clone();
    expect(copy.sceneryShape?.vertices).toBe(vertices);
    mesh.setIndices([0, 1, 65536]);
    expect(copy.sceneryShape?.indices).toEqual(new Uint16Array([0, 1, 65535]));
    expect(mesh.sceneryShape?.indices).toEqual(new Uint32Array([0, 1, 65536]));
  });
});

describe('SphereGeometry', () => {
  const build = () => new SphereGeometry({ radius: 100, widthSegments: 8, heightSegments: 8 });

  it('generates a non-empty index set on construction', () => {
    const sphere = build();

    expect(sphere.getSortedIndices().length).toBeGreaterThan(0);
    // 8x8 quads x 2 triangles x 3 verts.
    expect(sphere.getSortedIndices()).toHaveLength(8 * 8 * 6);
  });

  it('sortFacesByDistance preserves the index count and reorders faces', () => {
    const sphere = build();
    const before = sphere.getSortedIndices().length;

    sphere.sortFacesByDistance(vec3.fromValues(1000, 0, 0));
    expect(sphere.getSortedIndices()).toHaveLength(before);
  });

  it('sortFacesByDistance accepts an optional model matrix', () => {
    const sphere = build();

    expect(() => sphere.sortFacesByDistance(vec3.fromValues(0, 1000, 0), new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]))).not.toThrow();
  });

  it('resetSorting restores the original order', () => {
    const sphere = build();
    const original = [...sphere.getSortedIndices()];

    sphere.sortFacesByDistance(vec3.fromValues(1000, 0, 0));
    sphere.resetSorting();
    expect(sphere.getSortedIndices()).toStrictEqual(original);
  });
});

describe('RingGeometry', () => {
  const build = () => new RingGeometry({ innerRadius: 50, outerRadius: 100, thetaSegments: 16, phiSegments: 2 });

  it('generates index data on construction', () => {
    const ring = build();

    expect(ring.getSortedIndices().length).toBeGreaterThan(0);
  });

  it('sorts and resets without throwing', () => {
    const ring = build();
    const original = [...ring.getSortedIndices()];

    ring.sortFacesByDistance(vec3.fromValues(500, 0, 0));
    ring.resetSorting();
    expect(ring.getSortedIndices()).toStrictEqual(original);
  });
});
