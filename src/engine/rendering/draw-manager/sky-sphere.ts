import type { SunShape } from './sun';

/** Interleaved positions, normals and UVs for the Three.js scenery layer.
 * Z is north and longitude zero is at the middle of the picture. */
export function skySphere(radius: number, segments: 16 | 32): SunShape {
  const row = segments + 1;
  const vertices = new Float32Array(row * row * 8);
  const indices = new Uint16Array(segments * segments * 6);
  let offset = 0;
  for (let j = 0; j <= segments; j++) {
    const latitude = Math.PI * (j / segments - 0.5);
    const ring = Math.cos(latitude);
    const z = Math.sin(latitude);
    for (let i = 0; i <= segments; i++) {
      const longitude = (2 * Math.PI * i) / segments;
      const x = ring * Math.cos(longitude);
      const y = ring * Math.sin(longitude);
      const k = j * row + i;
      vertices.set([radius * x, radius * y, radius * z, x, y, z, 0.5 + i / segments, 1 - j / segments], k * 8);
      if (i < segments && j < segments) {
        indices.set([k, k + 1, k + row, k + row, k + row + 1, k + 1], offset);
        offset += 6;
      }
    }
  }
  return { vertices, indices, stride: 8 };
}
