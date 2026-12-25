import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

/** Mean position of the vertices of one named object in an OBJ file. */
const objectCenter = (obj: string, name: string): number[] => {
  const sum = [0, 0, 0];
  let current = '';
  let count = 0;

  for (const line of obj.split('\n')) {
    const [tag, ...values] = line.trim().split(/\s+/u);

    if (tag === 'o') {
      current = values[0];
    } else if (tag === 'v' && current === name) {
      values.slice(0, 3).forEach((value, axis) => {
        sum[axis] += Number(value);
      });
      count++;
    }
  }
  expect(count, name).toBeGreaterThan(0);

  return sum.map((value) => value / count);
};

describe('low-detail ISS model', () => {
  const obj = readFileSync(path.join(process.cwd(), 'public', 'meshes', 'iss.obj'), 'utf8');

  // The app flies -Z along the velocity and +Y away from Earth. See the mesh README.
  it('has the Russian end trailing the truss', () => {
    expect(objectCenter(obj, 'Soyuz')[2]).toBeGreaterThan(objectCenter(obj, 'ITSSolarPanels')[2]);
  });

  it('carries the truss radiators on the side away from Earth', () => {
    expect(objectCenter(obj, 'RadiatorsLeft')[1]).toBeGreaterThan(objectCenter(obj, 'Soyuz')[1]);
  });
});
