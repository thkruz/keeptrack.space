import { BufferAttribute } from '@app/engine/rendering/buffer-attribute';
import { SphereGeometry } from '@app/engine/rendering/sphere-geometry';
import { mat4, vec3 } from 'gl-matrix';
import { vi } from 'vitest';

const makeGl = () =>
  ({
    createBuffer: vi.fn(() => ({}) as WebGLBuffer),
    bindBuffer: vi.fn(),
    bufferData: vi.fn(),
    ARRAY_BUFFER: 0x8892,
    ELEMENT_ARRAY_BUFFER: 0x8893,
    STATIC_DRAW: 0x88e4,
    UNSIGNED_SHORT: 0x1403,
    UNSIGNED_INT: 0x1405,
  }) as unknown as WebGL2RenderingContext;

type Params = ConstructorParameters<typeof SphereGeometry>[1];

const build = (params: Params) => {
  const spy = vi.spyOn(SphereGeometry.prototype, 'setCombinedBuffer');
  const geometry = new SphereGeometry(makeGl(), params);
  const combined = [...(spy.mock.calls.at(-1)![1] as number[])];

  spy.mockRestore();

  return { geometry, combined };
};

const NUM_BUCKETS = 16;
const maxOf = (values: number[]) => values.reduce((m, v) => (v > m ? v : m), 0);

/** Independent back-to-front bucket sort of the faces: farthest bucket first, original order inside a bucket. */
const expectedSort = (combined: number[], stride: number, index: number[], cam: vec3, model?: mat4): number[] => {
  const centers: vec3[] = [];

  for (let i = 0; i < index.length; i += 3) {
    const sum = [0, 0, 0];

    for (let k = 0; k < 3; k++) {
      for (let c = 0; c < 3; c++) {
        sum[c] += Math.fround(combined[index[i + k] * stride + c]);
      }
    }
    const center = vec3.fromValues(sum[0] / 3, sum[1] / 3, sum[2] / 3);

    if (model) {
      vec3.transformMat4(center, center, model);
    }
    centers.push(center);
  }
  const dists = centers.map((c) => vec3.squaredDistance(c, cam));
  const min = Math.min(...dists);
  const max = Math.max(...dists);
  const size = (max - min) / NUM_BUCKETS;
  const faces = dists.map((d, f) => ({ f, bucket: Math.min(NUM_BUCKETS - 1, Math.floor((d - min) / size)) }));
  const out: number[] = [];

  for (let bucket = NUM_BUCKETS - 1; bucket >= 0; bucket--) {
    for (const { f, bucket: b } of faces) {
      if (b === bucket) {
        out.push(index[f * 3], index[f * 3 + 1], index[f * 3 + 2]);
      }
    }
  }

  return out;
};

describe('SphereGeometry attribute layout', () => {
  it('declares position, normal and uv over a 32-byte interleaved stride', () => {
    const { geometry } = build({ radius: 1, widthSegments: 3, heightSegments: 2 });

    expect(geometry.type).toBe('SphereGeometry');
    expect(Object.keys(geometry.attributes)).toEqual(['position', 'normal', 'uv']);
    const { position, normal, uv } = geometry.attributes;

    expect([position.location, position.vertices, position.stride, position.offset]).toEqual([0, 3, 32, 0]);
    expect([normal.location, normal.vertices, normal.stride, normal.offset]).toEqual([1, 3, 32, 12]);
    expect([uv.location, uv.vertices, uv.stride, uv.offset]).toEqual([2, 2, 32, 24]);
  });

  it('adds caller attributes next to the three built-in ones', () => {
    const extra = new BufferAttribute({ location: 3, vertices: 1, offset: 4, stride: 8 });
    const { geometry } = build({ radius: 1, widthSegments: 3, heightSegments: 2, attributes: { extra } });

    expect(Object.keys(geometry.attributes)).toEqual(['position', 'normal', 'uv', 'extra']);
    expect(geometry.attributes.extra).toBe(extra);
  });
});

describe('SphereGeometry latitude sweep limits', () => {
  it('keeps every row of a sweep that ends exactly at thetaStart + thetaLength', () => {
    // theta(hs) = 2 + 0.5 hs - pi/2 = 0.43, 0.93, 1.43 (sweep 2 .. 3 from the south pole); none is past the end, so three rows of 3 vertices remain.
    // (Before the F1 fix the sweep was 2 .. 4 and the last row was dropped.)
    const { combined } = build({ radius: 1, widthSegments: 2, heightSegments: 2, thetaStart: 2, thetaLength: 1 });

    expect(combined.length).toBe(3 * 3 * 8);
  });

  it('keeps a row whose angle equals thetaStart + thetaLength', () => {
    // thetaStart = pi/2, thetaLength = 0.5, one segment: theta = 0 and exactly pi/2 + 0.5, both within the sweep.
    const { combined } = build({ radius: 1, widthSegments: 2, heightSegments: 1, thetaStart: Math.PI / 2, thetaLength: 0.5 });

    expect(combined.length).toBe(2 * 3 * 8);
  });
});

describe('SphereGeometry index width', () => {
  const indexBytes = (geometry: SphereGeometry) => (geometry as unknown as { indices_: Uint16Array | Uint32Array }).indices_.BYTES_PER_ELEMENT;

  it('uses 16-bit indices up to 65,535 vertices and 32-bit above', () => {
    // 256 x 256 vertices: highest index 65,535 fits 16 bits.
    expect(indexBytes(build({ radius: 1, widthSegments: 255, heightSegments: 255 }).geometry)).toBe(2);
    // 257 x 256 vertices: highest index 65,791 does not.
    expect(indexBytes(build({ radius: 1, widthSegments: 256, heightSegments: 255 }).geometry)).toBe(4);
  });

  it('keeps indices above 65,535 intact when sorting a large sphere', () => {
    const { geometry } = build({ radius: 1, widthSegments: 256, heightSegments: 256 });
    const maxIndex = 257 * 257 - 1;

    expect(maxOf(geometry.getSortedIndices())).toBe(maxIndex);
    geometry.sortFacesByDistance(vec3.fromValues(5, 0, 0));
    expect(geometry.getSortedIndices().length).toBe(256 * 256 * 6);
    expect(maxOf(geometry.getSortedIndices())).toBe(maxIndex);
    expect(geometry.indexLength).toBe(256 * 256 * 6);
  });
});

describe('SphereGeometry.sortFacesByDistance', () => {
  const W = 6;
  const H = 4;

  it.each([
    ['textured', false, 8],
    ['skipTexture', true, 6],
  ])('orders faces far to near in distance buckets (%s)', (_name, isSkipTexture, stride) => {
    const { geometry, combined } = build({ radius: 1, widthSegments: W, heightSegments: H, isSkipTexture });
    const original = [...geometry.getSortedIndices()];
    const cam = vec3.fromValues(7, 3, -2);

    geometry.sortFacesByDistance(cam);
    const sorted = geometry.getSortedIndices();

    expect(sorted).toEqual(expectedSort(combined, stride, original, cam));
    expect([...sorted].sort((p, q) => p - q)).toEqual([...original].sort((p, q) => p - q));
    // The first face is on the far side (x < 0 side of a camera at x = 7), the last on the near side.
    const meanX = (face: number) => (combined[sorted[face * 3] * stride] + combined[sorted[face * 3 + 1] * stride] + combined[sorted[face * 3 + 2] * stride]) / 3;

    expect(meanX(0)).toBeLessThan(0);
    expect(meanX(sorted.length / 3 - 1)).toBeGreaterThan(0);
  });

  it('pushes the new order to the GPU index buffer', () => {
    const { geometry } = build({ radius: 1, widthSegments: W, heightSegments: H });
    const setIndex = vi.spyOn(geometry, 'setIndex');

    geometry.sortFacesByDistance(vec3.fromValues(4, 4, 4));

    expect(setIndex).toHaveBeenCalledTimes(1);
    expect(setIndex.mock.calls[0][1]).toEqual(geometry.getSortedIndices());
    expect(geometry.indexLength).toBe(W * H * 6);
  });

  it('applies the model matrix to the face centres', () => {
    const { geometry, combined } = build({ radius: 1, widthSegments: W, heightSegments: H });
    const original = [...geometry.getSortedIndices()];
    const model = mat4.create();

    mat4.translate(model, model, [100, 0, 0]);
    mat4.scale(model, model, [3, 3, 3]);
    const cam = vec3.fromValues(0, 0, 0);

    geometry.sortFacesByDistance(cam, model as unknown as Float32Array);
    const sorted = geometry.getSortedIndices();

    expect(sorted).toEqual(expectedSort(combined, 8, original, cam, model));
    // Unmoved, the faces would be sorted differently for a camera at the origin.
    expect(sorted).not.toEqual(expectedSort(combined, 8, original, cam));
  });

  it('keeps the original order when every face is at the same distance', () => {
    // A 1e-9 sphere seen from 1,000 units: squared distances differ by about 2e-6, below the 1e-4 tolerance.
    const { geometry } = build({ radius: 1e-9, widthSegments: W, heightSegments: H });
    const original = [...geometry.getSortedIndices()];
    const setIndex = vi.spyOn(geometry, 'setIndex');

    geometry.sortFacesByDistance(vec3.fromValues(1000, 0, 0));

    expect(geometry.getSortedIndices()).toEqual(original);
    expect(setIndex).toHaveBeenCalledTimes(1);
    expect(setIndex.mock.calls[0][1]).toEqual(original);
  });

  it('resetSorting restores the original order and re-uploads it', () => {
    const { geometry } = build({ radius: 1, widthSegments: W, heightSegments: H });
    const original = [...geometry.getSortedIndices()];

    geometry.sortFacesByDistance(vec3.fromValues(7, 3, -2));
    expect(geometry.getSortedIndices()).not.toEqual(original);

    const setIndex = vi.spyOn(geometry, 'setIndex');

    geometry.resetSorting();

    expect(geometry.getSortedIndices()).toEqual(original);
    expect(setIndex).toHaveBeenCalledTimes(1);
    expect(setIndex.mock.calls[0][1]).toEqual(original);
  });
});
