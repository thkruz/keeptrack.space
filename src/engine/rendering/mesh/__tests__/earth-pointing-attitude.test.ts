import { mat4, vec3 } from 'gl-matrix';
import { describe, expect, it } from 'vitest';
import { applyEarthPointingAttitude } from '../earth-pointing-attitude';

describe('Local orbital attitude', () => {
  it.each([
    [6800, 0, 0],
    [0, 0, 6800],
    [-3000, 4500, 4000],
  ])('keeps zenith radial and preserves translation at %j', (...p) => {
    const matrix = mat4.fromTranslation(mat4.create(), [12, 34, 56]);
    expect(applyEarthPointingAttitude(matrix, p, [2, 7, 1])).toBe(true);
    const up = vec3.normalize(vec3.create(), p as [number, number, number]);
    const forward = vec3.fromValues(2, 7, 1);
    vec3.scaleAndAdd(forward, forward, up, -vec3.dot(forward, up));
    vec3.normalize(forward, forward);
    for (let i = 0; i < 3; i++) {
      expect(matrix[4 + i]).toBeCloseTo(up[i], 6);
      expect(-matrix[8 + i]).toBeCloseTo(forward[i], 6);
    }
    expect(Array.from(matrix.slice(12, 15))).toEqual([12, 34, 56]);
    expect(mat4.determinant(matrix)).toBeCloseTo(1, 6);
  });
  it('remains finite without velocity and rejects an invalid position', () => {
    const matrix = mat4.create();
    expect(applyEarthPointingAttitude(matrix, [0, 0, 1], [0, 0, 0])).toBe(true);
    expect(mat4.determinant(matrix)).toBeCloseTo(1, 6);
    const previous = Array.from(matrix);
    expect(applyEarthPointingAttitude(matrix, [0, 0, 0], [1, 0, 0])).toBe(false);
    expect(Array.from(matrix)).toEqual(previous);
  });
});
