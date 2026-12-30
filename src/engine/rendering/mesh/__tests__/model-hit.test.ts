import { GLB_VERTEX_FLOATS, GLB_VERTEX_LAYOUT } from '@app/engine/rendering/mesh/mesh-layout';
import { isModelHit } from '@app/engine/rendering/mesh/model-hit';
import type { MeshModel } from '@app/engine/rendering/mesh-manager';
import { mat4, vec3 } from 'gl-matrix';

describe('isModelHit', () => {
  const vertices = new Float32Array(3 * GLB_VERTEX_FLOATS);

  [
    [0, 0, 0],
    [0.02, 0, 0],
    [0, 0.02, 0],
  ].forEach((corner, i) => {
    vertices.set(corner, i * GLB_VERTEX_FLOATS);
  });
  const model = { name: 'panel', layout: GLB_VERTEX_LAYOUT, geometry: { vertices, indices: new Uint32Array([0, 1, 2]) } } as unknown as MeshModel;
  // Turned a quarter to the left, 30 km along x
  const toWorld = mat4.rotateZ(mat4.create(), mat4.fromTranslation(mat4.create(), [30, 0, 0]), Math.PI / 2);
  const hit = (x: number, y: number, eyeZ = 1) => isModelHit(model, toWorld, vec3.fromValues(30, 0, eyeZ), vec3.fromValues(x, y, 0));

  it('finds a face from both sides', () => {
    expect(hit(29.995, 0.005)).toBe(true);
    expect(hit(29.995, 0.005, -1)).toBe(true);
  });

  it('misses beside the face, and a face behind the eye', () => {
    expect(hit(30.005, 0.005)).toBe(false);
    expect(hit(29.985, 0.015)).toBe(false);
    expect(isModelHit(model, toWorld, vec3.fromValues(29.995, 0.005, 1), vec3.fromValues(29.995, 0.005, 2))).toBe(false);
  });

  it('is never true for a model that is still loading', () => {
    expect(isModelHit({ name: 'x' } as MeshModel, toWorld, vec3.create(), vec3.create())).toBe(false);
  });
});
