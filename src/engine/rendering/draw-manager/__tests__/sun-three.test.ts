import { modelOccluder, occluderMatrix } from '@app/engine/rendering/draw-manager/sun-three';
import { mat4 } from 'gl-matrix';

describe('The Sun with three.js', () => {
  it('shrinks a black body about the origin and then shifts it, as the occlusion shader does', () => {
    const model = mat4.fromTranslation(mat4.create(), [1000, 2000, 3000]);
    const out = occluderMatrix(model, [10, 20, 30]);

    expect(out[0]).toBeCloseTo(0.99, 6);
    expect(out[5]).toBeCloseTo(0.99, 6);
    expect(out.slice(12)).toEqual([1000, 2000, 3000].map((v, i) => expect.closeTo(v * 0.99 + (i + 1) * 10, 3)).concat([1] as never));
    expect(model[12]).toBe(1000);
  });

  it('takes what the vertex buffer holds, not the positions, which are in meters for an OBJ model', () => {
    const vertices = new Float32Array(16);
    const model = { geometry: { vertices, positions: new Float32Array(6), indices: new Uint16Array([0, 1, 0]) }, layout: { stride: 32 } };
    const { shape, matrix } = modelOccluder(model, mat4.create())!;

    expect(shape.vertices).toBe(vertices);
    expect(shape.stride).toBe(8);
    expect(matrix[0]).toBeCloseTo(0.99, 6);
  });

  it('refuses a model without a copy of its vertices', () => {
    expect(modelOccluder({}, mat4.create())).toBeNull();
    expect(modelOccluder({ geometry: { indices: new Uint16Array(3) }, layout: { stride: 32 } }, mat4.create())).toBeNull();
  });
});
