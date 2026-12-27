import type { LinePath } from '@app/engine/rendering/line-manager/line';
import { PathStore, pointsInRow, ROW_POINTS } from '@app/engine/rendering/three/path-store';

const pathOf = (count: number, firstX = 0): LinePath => {
  const points = new Float32Array(count * 4);

  for (let i = 0; i < count; i++) {
    points[i * 4] = firstX + i;
  }

  return { points, version: 0 };
};

describe('PathStore', () => {
  const xAt = (store: PathStore, row: number, index: number) => (store.texture.image.data as Float32Array)[(row * ROW_POINTS + index) * 4];

  it('repeats the last point of a row at the start of the next, so that a long path has no gap', () => {
    const store = new PathStore();
    const { rows, pointCount } = store.entryOf(pathOf(600));

    expect(rows).toHaveLength(3);
    expect(xAt(store, rows[0], ROW_POINTS - 1)).toBe(255);
    expect(xAt(store, rows[1], 0)).toBe(255);
    expect(xAt(store, rows[2], pointsInRow(pointCount, 2) - 1)).toBe(599);
  });

  it('uses one row for the usual 256 points', () => {
    expect(new PathStore().entryOf(pathOf(256)).rows).toHaveLength(1);
  });

  it('uploads only the layers that changed, and nothing for an unchanged path', () => {
    const store = new PathStore();
    const paths = Array.from({ length: 20 }, (_, i) => pathOf(4, i * 100));

    paths.forEach((path) => store.entryOf(path));
    expect([...store.texture.layerUpdates]).toEqual([]); // the first upload is the whole texture
    store.endFrame(true);

    const { version } = store.texture;

    paths.forEach((path) => store.entryOf(path));
    expect(store.texture.version).toBe(version);

    paths[19].points[0] = 7;
    paths[19].version++;
    const [row] = store.entryOf(paths[19]).rows;

    expect([...store.texture.layerUpdates]).toEqual([Math.floor(row / store.rowsPerLayer)]);
    expect(xAt(store, row, 0)).toBe(7);
  });

  it('keeps all points when the texture grows', () => {
    const store = new PathStore();
    const before = store.rowCount;
    const paths = Array.from({ length: before * 3 }, (_, i) => pathOf(3, i * 10));
    const rows = paths.map((path) => store.entryOf(path).rows[0]);

    expect(store.rowCount).toBeGreaterThanOrEqual(before * 3);
    expect(new Set(rows).size).toBe(paths.length);
    rows.forEach((row, i) => expect(xAt(store, row, 0)).toBe(i * 10));
  });

  it('gives the rows of a path to others after 300 frames without a draw', () => {
    const store = new PathStore();
    const kept = pathOf(4);
    const [oldRow] = store.entryOf(pathOf(4)).rows;

    for (let i = 0; i < 400; i++) {
      store.entryOf(kept);
      store.endFrame(true);
    }

    expect(store.entryOf(pathOf(4)).rows).toEqual([oldRow]);
  });
});
