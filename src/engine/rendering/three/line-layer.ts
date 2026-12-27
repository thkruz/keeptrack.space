import type { mat4 } from 'gl-matrix';
import type * as THREE from 'three/webgpu';
import type { LineOptions, LinePath } from '../line-manager/line';
import type { DepthNodes } from './depth-nodes';
import type { DrawOrder } from './draw-order';
import { PathBatch, VertexBatch } from './line-batches';
import { LineMaterials } from './line-materials';
import type { LineView, PathOptions } from './line-types';
import { PathStore, pointsInRow } from './path-store';

type Kind = 'path' | 'segments' | 'triangles';
type Batch = PathBatch | VertexBatch;

/**
 * Orbits and all other lines. Callers ask for each line every frame, in drawing order; nothing is drawn until the host
 * renders the scene. Neighbors in the order that are drawn the same way share one draw.
 *
 * - `path()` is for long lines that keep their points.
 * - `segments()` and `triangles()` are for a few points that may change every frame.
 */
export class LineLayer {
  private readonly store_ = new PathStore();
  private readonly materials_: LineMaterials;
  private readonly batches_: Record<Kind, Batch[]> = { path: [], segments: [], triangles: [] };
  private readonly used_: Record<Kind, number> = { path: 0, segments: 0, triangles: 0 };
  private open_: { batch: Batch; kind: Kind; isOnTop: boolean; order: number } | null = null;
  private view_: LineView = { mode: 'globe', gmst: 0, flatMapCenterX: 0, sensorEcef: [0, 0, 0], ecefToEnu: [1, 0, 0, 0, 1, 0, 0, 0, 1] };
  private cos_ = 1;
  private sin_ = 0;
  private isJ2000_ = false;

  constructor(
    depth: DepthNodes,
    private readonly scene_: THREE.Scene,
    private readonly order_: DrawOrder
  ) {
    this.materials_ = new LineMaterials(depth, this.store_);
  }

  get mode(): LineView['mode'] {
    return this.view_.mode;
  }

  /** Call before the lines of a view. All lines until the next render use this view. */
  setView(view: LineView): void {
    const { uniforms } = this.materials_;

    this.view_ = view;
    this.cos_ = Math.cos(view.gmst);
    this.sin_ = Math.sin(view.gmst);
    this.isJ2000_ = false;
    uniforms.earthTurn.value.set(this.cos_, this.sin_);
    uniforms.flatMapCenterX.value = view.flatMapCenterX;
    uniforms.sensorEcef.value.fromArray(view.sensorEcef as number[]);
    uniforms.ecefToEnu.value.fromArray(view.ecefToEnu as number[]);
  }

  /** The next lines are given in the J2000 ecliptic frame; null goes back to the frame of the scene. */
  setJ2000(toScene: mat4 | null): void {
    this.isJ2000_ = toScene !== null;
    if (toScene) {
      this.materials_.uniforms.j2000.value.fromArray(toScene as unknown as number[]);
    }
  }

  path(path: LinePath, { color, offset, isEarthFixed = false, isOnTop = false, head = null, headOffset = offset }: PathOptions): void {
    if (path.points.length < 8) {
      return;
    }
    const { rows, pointCount } = this.store_.entryOf(path);
    const batch = this.batchFor_('path', isOnTop) as PathBatch;
    const headPosition = head && [head[0] + headOffset[0], head[1] + headOffset[1], head[2] + headOffset[2]];

    rows.forEach((row, index) => {
      batch.add({ row, pointCount: pointsInRow(pointCount, index), isEarthFixed, isJ2000: this.isJ2000_, color, offset, head: index === 0 ? headPosition : null });
    });
  }

  /** Two points per segment: x, y, z, alpha each. The points are copied. */
  segments(points: ArrayLike<number>, options: LineOptions): void {
    this.vertices_('segments', points, options);
  }

  /** Three points per triangle: x, y, z, alpha each. The points are copied. */
  triangles(points: ArrayLike<number>, options: LineOptions): void {
    this.vertices_('triangles', points, options);
  }

  /** Call before the scene is rendered. */
  finish(): void {
    this.materials_.syncStore();
    for (const kind of Object.keys(this.batches_) as Kind[]) {
      this.batches_[kind].forEach((batch, i) => {
        if (i < this.used_[kind]) {
          batch.end();
        } else {
          batch.object.visible = false;
        }
      });
    }
  }

  /** Call after the scene was rendered. */
  reset(): void {
    this.store_.endFrame(this.used_.path > 0);
    this.used_.path = this.used_.segments = this.used_.triangles = 0;
    this.open_ = null;
  }

  /** Asks for one invisible line of every kind in the current view, so that the first real one does not wait for its shader. */
  requestOneOfEach(): void {
    const points = new Float32Array(12);
    const options = { color: [0, 0, 0, 0], offset: [0, 0, 0] };

    this.path({ points, version: 0 }, options);
    this.path({ points, version: 0 }, { ...options, isOnTop: true });
    this.segments(points.subarray(0, 8), options);
    this.triangles(points, options);
  }

  private vertices_(kind: 'segments' | 'triangles', points: ArrayLike<number>, { color, offset, isEarthFixed = false, isOnTop = false }: LineOptions): void {
    if (points.length === 0) {
      return;
    }
    const batch = this.batchFor_(kind, isOnTop) as VertexBatch;
    const { mode } = this.view_;
    const matrix = this.isJ2000_ ? this.materials_.uniforms.j2000.value.elements : null;
    // Points in space are inertial, points on the map are Earth-fixed. The polar view takes them as they are.
    const turn = mode === 'globe' && isEarthFixed ? this.sin_ : mode === 'flat' && !isEarthFixed ? -this.sin_ : 0;
    const isTurned = turn !== 0;

    batch.reserve(points.length / 4);
    for (let i = 0; i < points.length; i += 4) {
      let x = points[i];
      let y = points[i + 1];
      let z = points[i + 2];

      if (matrix) {
        [x, y, z] = [
          matrix[0] * x + matrix[4] * y + matrix[8] * z + matrix[12],
          matrix[1] * x + matrix[5] * y + matrix[9] * z + matrix[13],
          matrix[2] * x + matrix[6] * y + matrix[10] * z + matrix[14],
        ];
      }
      if (mode !== 'globe') {
        x += offset[0];
        y += offset[1];
        z += offset[2];
      }
      if (isTurned) {
        [x, y] = [x * this.cos_ - y * turn, x * turn + y * this.cos_];
      }
      if (mode === 'globe') {
        x += offset[0];
        y += offset[1];
        z += offset[2];
      }
      batch.add(x, y, z, color, Math.abs(points[i + 3]));
    }
  }

  private batchFor_(kind: Kind, isOnTop: boolean): Batch {
    const open = this.open_;

    if (open && open.kind === kind && open.isOnTop === isOnTop && this.order_.isLast(open.order)) {
      return open.batch;
    }
    const pool = this.batches_[kind];
    const index = this.used_[kind]++;

    if (index === pool.length) {
      pool.push(kind === 'path' ? new PathBatch() : new VertexBatch(kind));
      this.scene_.add(pool[index].object);
    }
    const batch = pool[index];
    const order = this.order_.next();

    batch.begin();
    batch.object.material = this.materials_.get(kind === 'path' ? 'path' : 'vertices', this.view_.mode, isOnTop);
    batch.object.renderOrder = order;
    this.open_ = { batch, kind, isOnTop, order };

    return batch;
  }
}
