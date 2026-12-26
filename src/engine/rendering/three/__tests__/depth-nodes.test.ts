import { keepInDepthRange } from '@app/engine/rendering/three/depth-nodes';
import { mat4, vec4 } from 'gl-matrix';

describe('keepInDepthRange', () => {
  const clip = (projection: mat4, z: number) => [...vec4.transformMat4(vec4.create(), [300, 200, z, 1], projection)];

  it('keeps far points of an orthographic view inside the clip range and at the same place', () => {
    const projection = mat4.ortho(mat4.create(), -1000, 1000, -1000, 1000, -100000, 100000);
    const before = clip(projection, 400000);

    keepInDepthRange(projection as unknown as number[]);
    const after = clip(projection, 400000);

    expect(Math.abs(before[2])).toBeGreaterThan(1);
    expect(Math.abs(after[2])).toBeLessThan(0.01);
    expect(after.slice(0, 2)).toEqual(before.slice(0, 2));
  });

  it('leaves a perspective view alone', () => {
    const projection = mat4.perspective(mat4.create(), 1, 1.5, 0.1, 1000);
    const before = [...projection];

    keepInDepthRange(projection as unknown as number[]);

    expect([...projection]).toEqual(before);
  });
});
