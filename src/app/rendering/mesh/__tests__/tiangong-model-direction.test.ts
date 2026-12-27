import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const obj = readFileSync(path.join(process.cwd(), 'public', 'meshes', 'tiangong.obj'), 'utf8').split('\n');
const points = obj.filter((line) => line.startsWith('v ')).map((line) => line.split(' ').slice(1).map(Number));

/** Mean corner position of the triangles that use one material. */
const materialCenter = (name: string): number[] => {
  const sum = [0, 0, 0];
  let current = '';
  let count = 0;

  for (const line of obj) {
    const [tag, ...values] = line.split(' ');

    if (tag === 'usemtl') {
      current = values[0];
    } else if (tag === 'f' && current === name) {
      for (const corner of values) {
        points[Number.parseInt(corner, 10) - 1].forEach((value, axis) => {
          sum[axis] += value;
        });
        count++;
      }
    }
  }
  expect(count, name).toBeGreaterThan(0);

  return sum.map((value) => value / count);
};

describe('low-detail Tiangong model', () => {
  // The app flies -Z along the velocity and +Y away from Earth. See the mesh README.
  it('has crew ships in front and below, and the cargo ship behind', () => {
    const crewShips = materialCenter('Pale_green_stripe');

    expect(crewShips[2]).toBeLessThan(-2);
    expect(crewShips[1]).toBeLessThan(-2);
    expect(materialCenter('Tianzhou_solar_cells')[2]).toBeGreaterThan(15);
  });

  it('has Wentian and its rows of sockets to starboard', () => {
    expect(materialCenter('Dark_sockets')[0]).toBeGreaterThan(8);
  });

  it('has laboratory wings that span just over 55 m', () => {
    const z = points.map((point) => point[2]);

    expect(Math.max(...z) - Math.min(...z)).toBeGreaterThan(55);
    expect(Math.max(...z) - Math.min(...z)).toBeLessThan(56);
  });
});
