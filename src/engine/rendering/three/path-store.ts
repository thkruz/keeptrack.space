import * as THREE from 'three/webgpu';
import type { LinePath } from '../line-manager/line';

/** Points in one row of the texture. The usual orbit has 256 points, so it fills one row. */
export const ROW_POINTS = 256;
/** Every WebGPU and WebGL2 device has this many. */
const MAX_LAYERS = 256;
const FIRST_LAYERS = 32;
const FIRST_ROWS_PER_LAYER = 8;
/** Frames without a draw until the rows of a path are free for others */
const FRAMES_TO_KEEP = 300;
const FRAMES_BETWEEN_SWEEPS = 60;

export interface PathEntry {
  /** Rows of the texture. A path longer than a row goes on in the next one, which repeats the last point. */
  rows: number[];
  pointCount: number;
  points: Float32Array;
  version: number;
  lastFrame: number;
}

/** Points in a path piece that starts at row `index` of the path */
export const pointsInRow = (pointCount: number, index: number): number => Math.min(pointCount - index * (ROW_POINTS - 1), ROW_POINTS);

/**
 * Keeps the points of all long lines in one texture, so that thousands of orbits need one draw. Only the layers of the
 * texture that changed are uploaded.
 */
export class PathStore {
  texture: THREE.DataArrayTexture;
  rowsPerLayer = FIRST_ROWS_PER_LAYER;
  private layers_ = FIRST_LAYERS;
  private data_: Float32Array;
  private readonly entries_ = new Map<LinePath, PathEntry>();
  private readonly freeRows_: number[] = [];
  private nextRow_ = 0;
  private frame_ = 1;
  /** The whole texture still has to be uploaded, so single layers must not be named. */
  private isNew_ = true;

  constructor() {
    this.allocate_();
  }

  get rowCount(): number {
    return this.rowsPerLayer * this.layers_;
  }

  entryOf(path: LinePath): PathEntry {
    let entry = this.entries_.get(path);

    if (!entry) {
      entry = { rows: [], pointCount: 0, points: path.points, version: path.version - 1, lastFrame: 0 };
      this.entries_.set(path, entry);
    }
    if (entry.points !== path.points || entry.version !== path.version) {
      this.write_(entry, path);
    }
    entry.lastFrame = this.frame_;

    return entry;
  }

  /** Call after a render. `wasDrawn` tells if the texture was part of it, and so was uploaded. */
  endFrame(wasDrawn: boolean): void {
    if (wasDrawn) {
      this.isNew_ = false;
    }
    if (++this.frame_ % FRAMES_BETWEEN_SWEEPS !== 0) {
      return;
    }
    for (const [path, entry] of this.entries_) {
      if (this.frame_ - entry.lastFrame > FRAMES_TO_KEEP) {
        this.freeRows_.push(...entry.rows);
        this.entries_.delete(path);
      }
    }
  }

  private write_(entry: PathEntry, path: LinePath): void {
    const { points } = path;
    const pointCount = points.length / 4;
    const rowsNeeded = Math.max(1, Math.ceil((pointCount - 1) / (ROW_POINTS - 1)));

    while (entry.rows.length > rowsNeeded) {
      this.freeRows_.push(entry.rows.pop()!);
    }
    while (entry.rows.length < rowsNeeded) {
      entry.rows.push(this.takeRow_());
    }
    entry.points = points;
    entry.version = path.version;
    entry.pointCount = pointCount;

    entry.rows.forEach((row, index) => {
      const first = index * (ROW_POINTS - 1) * 4;

      this.data_.set(points.subarray(first, first + pointsInRow(pointCount, index) * 4), row * ROW_POINTS * 4);
      if (!this.isNew_) {
        this.texture.addLayerUpdate(Math.floor(row / this.rowsPerLayer));
      }
    });
    this.texture.needsUpdate = true;
  }

  private takeRow_(): number {
    const free = this.freeRows_.pop();

    if (free !== undefined) {
      return free;
    }
    if (this.nextRow_ === this.rowCount) {
      this.grow_();
    }

    return this.nextRow_++;
  }

  /** Rows keep their place in the array, so entries stay valid. */
  private grow_(): void {
    const { texture, data_: data } = this;

    if (this.layers_ < MAX_LAYERS) {
      this.layers_ *= 2;
    } else {
      this.rowsPerLayer *= 2;
    }
    this.allocate_();
    this.data_.set(data);
    texture.dispose();
  }

  private allocate_(): void {
    this.data_ = new Float32Array(this.rowCount * ROW_POINTS * 4);
    this.texture = new THREE.DataArrayTexture(this.data_, ROW_POINTS, this.rowsPerLayer, this.layers_);
    this.texture.format = THREE.RGBAFormat;
    this.texture.type = THREE.FloatType;
    this.texture.needsUpdate = true;
    this.isNew_ = true;
  }
}
