import * as THREE from 'three/webgpu';
import { ROW_POINTS } from './path-store';

const FIRST_VERTICES = 1024;
const FIRST_PIECES = 64;

/** Marks the first `count` numbers for upload. */
const upload = (attribute: THREE.BufferAttribute, count: number): void => {
  attribute.clearUpdateRanges();
  attribute.addUpdateRange(0, count);
  attribute.needsUpdate = true;
};

export const prepare = <T extends THREE.Object3D>(object: T): T => {
  object.frustumCulled = false;
  object.matrixAutoUpdate = false;
  object.matrixWorldAutoUpdate = false;

  return object;
};

/** Attributes that are filled again every frame and grow when needed. */
export class DynamicAttributes {
  geometry: THREE.BufferGeometry;
  attributes: THREE.BufferAttribute[] = [];

  constructor(
    private readonly names_: string[],
    private capacity_: number,
    private readonly create_: (capacity: number) => { geometry: THREE.BufferGeometry; attributes: THREE.BufferAttribute[] }
  ) {
    this.allocate_();
  }

  /** Returns true when there is a new geometry. */
  reserve(count: number): boolean {
    if (count <= this.capacity_) {
      return false;
    }
    const { geometry, attributes } = this;

    this.capacity_ = Math.max(count, this.capacity_ * 2);
    this.allocate_();
    attributes.forEach((old, i) => this.attributes[i].array.set(old.array));
    geometry.dispose();

    return true;
  }

  end(count: number): void {
    for (const attribute of this.attributes) {
      upload(attribute, count * 4);
    }
  }

  private allocate_(): void {
    const { geometry, attributes } = this.create_(this.capacity_);

    this.names_.forEach((name, i) => geometry.setAttribute(name, attributes[i]));
    this.geometry = geometry;
    this.attributes = attributes;
  }
}

/** Short lines or triangles, placed on the CPU and drawn with one call. */
export class VertexBatch {
  readonly object: THREE.LineSegments | THREE.Mesh;
  private readonly data_ = new DynamicAttributes(['position', 'color'], FIRST_VERTICES, (capacity) => ({
    geometry: new THREE.BufferGeometry(),
    attributes: [new THREE.BufferAttribute(new Float32Array(capacity * 4), 4), new THREE.BufferAttribute(new Float32Array(capacity * 4), 4)],
  }));
  private count_ = 0;

  constructor(kind: 'segments' | 'triangles') {
    this.object = prepare(kind === 'segments' ? new THREE.LineSegments(this.data_.geometry) : new THREE.Mesh(this.data_.geometry));
  }

  begin(): void {
    this.count_ = 0;
  }

  reserve(more: number): void {
    if (this.data_.reserve(this.count_ + more)) {
      this.object.geometry = this.data_.geometry;
    }
  }

  add(x: number, y: number, z: number, color: ArrayLike<number>, alpha: number): void {
    const [position, colors] = this.data_.attributes;
    const o = this.count_++ * 4;

    position.array[o] = x;
    position.array[o + 1] = y;
    position.array[o + 2] = z;
    position.array[o + 3] = 1;
    colors.array[o] = color[0];
    colors.array[o + 1] = color[1];
    colors.array[o + 2] = color[2];
    colors.array[o + 3] = color[3] * alpha;
  }

  end(): void {
    this.data_.end(this.count_);
    this.object.geometry.setDrawRange(0, this.count_);
    this.object.visible = this.count_ > 0;
  }
}

/** One piece of a long line: a row of the path texture and how to place it. */
export interface PathPiece {
  row: number;
  pointCount: number;
  isEarthFixed: boolean;
  isJ2000: boolean;
  color: ArrayLike<number>;
  offset: ArrayLike<number>;
  /** Position of the first point, or null to take it from the texture */
  head: ArrayLike<number> | null;
}

/** Pieces of long lines, drawn as instances of one line strip. */
export class PathBatch {
  readonly object: THREE.Line;
  private readonly data_ = new DynamicAttributes(['piece', 'pieceColor', 'pieceOffset', 'pieceHead'], FIRST_PIECES, (capacity) => {
    const geometry = new THREE.InstancedBufferGeometry();

    // The points come from the texture. three.js only takes the number of points from here.
    geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(ROW_POINTS * 3), 3));

    return { geometry, attributes: Array.from({ length: 4 }, () => new THREE.InstancedBufferAttribute(new Float32Array(capacity * 4), 4)) };
  });
  private count_ = 0;

  constructor() {
    this.object = prepare(new THREE.Line(this.data_.geometry));
  }

  begin(): void {
    this.count_ = 0;
  }

  add({ row, pointCount, isEarthFixed, isJ2000, color, offset, head }: PathPiece): void {
    if (this.data_.reserve(this.count_ + 1)) {
      this.object.geometry = this.data_.geometry;
    }
    const [piece, colors, offsets, heads] = this.data_.attributes;
    const o = this.count_++ * 4;

    piece.array[o] = row;
    piece.array[o + 1] = pointCount;
    piece.array[o + 2] = isEarthFixed ? 1 : 0;
    piece.array[o + 3] = isJ2000 ? 1 : 0;
    for (let i = 0; i < 4; i++) {
      colors.array[o + i] = color[i];
    }
    for (let i = 0; i < 3; i++) {
      offsets.array[o + i] = offset[i];
      heads.array[o + i] = head ? head[i] : 0;
    }
    heads.array[o + 3] = head ? 1 : 0;
  }

  end(): void {
    this.data_.end(this.count_);
    (this.object.geometry as THREE.InstancedBufferGeometry).instanceCount = this.count_;
    this.object.visible = this.count_ > 0;
  }
}
