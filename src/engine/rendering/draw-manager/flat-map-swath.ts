import type { SurfaceShape } from '../three/surface-types';
import { MAP_WIDTH, writeFlatMapVertices } from './flat-map-vertices';

/** Earth-fixed vertices need no sidereal rotation. Keep adjacent world copies for horizontal panning. */
export function projectSwath(shape: SurfaceShape): SurfaceShape {
  const points = writeFlatMapVertices(shape.vertices, 0, 0, new Float32Array(shape.vertices.length));
  const count = points.length / 3;
  const vertices: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];
  const rgba = shape.colors!;

  function addVertex(i: number, x: number, y: number): number {
    const index = vertices.length / 3;
    // The three world copies share the colors of the original vertices.
    const color = (i % count) * 4;
    vertices.push(x, y, 1);
    colors.push(rgba[color], rgba[color + 1], rgba[color + 2], rgba[color + 3]);

    return index;
  }

  for (let copy = -1; copy <= 1; copy++) {
    for (let i = 0; i < count; i++) {
      addVertex(i, points[i * 3] + copy * MAP_WIDTH, points[i * 3 + 1]);
    }
  }

  // Use the nearest copy of each endpoint, independently for every triangle.
  // This keeps both edges of a date-line crossing visible without connecting unrelated strips.
  const near = (i: number, ref: number) => i + Math.round((vertices[ref * 3] - vertices[i * 3]) / MAP_WIDTH) * count;
  const limit = count * 3;

  for (let k = 0; k < shape.indices.length; k += 3) {
    const center = shape.indices[k] + count;
    const left = near(shape.indices[k + 1], center);
    const right = near(shape.indices[k + 2], center);
    const polar = Math.abs(vertices[left * 3] - vertices[right * 3]) > MAP_WIDTH / 2;
    for (let copy = 0; copy < 3; copy++) {
      const a = shape.indices[k] + copy * count;
      const b = left + (copy - 1) * count;
      const c = right + (copy - 1) * count;
      if (polar) {
        // A triangle enclosing a pole fills the space from each edge to the map boundary.
        const pole = (Math.sign(vertices[a * 3 + 1]) * MAP_WIDTH) / 4;
        for (let j = 0; j < 3; j++) {
          const first = shape.indices[k + j] + copy * count;
          const last = near(shape.indices[k + ((j + 1) % 3)], first);
          if (last < 0 || last >= limit) {
            continue;
          }
          const top = addVertex(first, vertices[first * 3], pole);
          const end = addVertex(last, vertices[last * 3], pole);
          indices.push(first, last, top, top, last, end);
        }
      } else if (b >= 0 && b < limit && c >= 0 && c < limit) {
        indices.push(a, b, c);
      }
    }
  }

  return { vertices: new Float32Array(vertices), colors: new Float32Array(colors), indices: new Uint32Array(indices), version: 0 };
}
