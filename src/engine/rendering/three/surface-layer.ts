import type { mat4 } from 'gl-matrix';
import * as THREE from 'three/webgpu';
import type { DepthNodes } from './depth-nodes';
import { FillBatch } from './fill-batch';
import { type SurfaceData, type SurfaceKind, SurfaceMaterials } from './surface-materials';
import type { FillOptions, Rgba, SurfaceOptions, SurfaceShape } from './surface-types';

/** Frames without a draw until the graphics memory of a surface is freed. It is built again when it is drawn again. */
const FRAMES_TO_KEEP = 300;

interface SurfaceEntry {
  mesh: THREE.Mesh;
  data: SurfaceData;
  kind: SurfaceKind;
  vertices: Float32Array;
  indices: Uint16Array | Uint32Array;
  colors: Float32Array | undefined;
  image: THREE.CanvasTexture | null;
  version: number;
  lastFrame: number;
}

/**
 * See-through shapes at the end of the frame: sensor volumes, cones, swaths, zones on the ground.
 *
 * Callers ask for each shape every frame, in drawing order. Nothing is drawn until the host renders the layer, once per
 * pane, so all shapes share one three.js call. A shape that nobody asked for is hidden.
 *
 * - `fill()` is for small shapes that move every frame. Neighbors in the order are merged into one draw.
 * - `surface()` is for shapes that keep their vertices.
 */
export class SurfaceLayer {
  readonly scene = new THREE.Scene();
  private readonly materials_: SurfaceMaterials;
  private readonly entries_ = new Map<SurfaceShape, SurfaceEntry>();
  private readonly batches_: FillBatch[] = [];
  private batchCount_ = 0;
  private openMaterial_: THREE.Material | null = null;
  private order_ = 0;
  private frame_ = 1;
  private warmed_: SurfaceEntry[] = [];

  constructor(depth: DepthNodes) {
    this.materials_ = new SurfaceMaterials(depth);
    this.scene.matrixAutoUpdate = false;
    this.scene.matrixWorldAutoUpdate = false;
  }

  get isEmpty(): boolean {
    return this.order_ === 0;
  }

  /** Each overlay needs its own shape identity so two selections can have different transforms. */
  createSelectionShape(kind: 'box' | 'ellipsoid'): SurfaceShape {
    const geometry = kind === 'box' ? new THREE.BoxGeometry(2, 2, 2) : new THREE.SphereGeometry(1, 24, 12);
    return { vertices: geometry.getAttribute('position').array as Float32Array, indices: geometry.getIndex()!.array as Uint16Array, version: 0 };
  }

  /** The arrays are copied, so the caller may change them right after. */
  fill(vertices: Float32Array, indices: ArrayLike<number>, color: Rgba, { isOnTop = false, isPulled = false, isGround = false }: FillOptions = {}): void {
    if (vertices.length === 0 || indices.length === 0) {
      return;
    }
    const material = this.materials_.get('fill', isOnTop, isPulled, undefined, isGround);

    if (this.openMaterial_ !== material) {
      this.openBatch_(material);
    }
    this.batches_[this.batchCount_ - 1].add(vertices, indices, color);
  }

  surface(shape: SurfaceShape, options: SurfaceOptions): void {
    if (shape.vertices.length === 0 || shape.indices.length === 0) {
      return;
    }
    const kind = SurfaceLayer.kindOf_(shape, options);
    const entry = this.entryOf_(shape, kind, options);
    const { mesh, data } = entry;

    this.openMaterial_ = null;
    entry.lastFrame = this.frame_;
    mesh.visible = true;
    mesh.renderOrder = ++this.order_;
    data.color.fromArray(options.color as number[]);
    if (options.coverage) {
      const { sensorLatLon, azLimits, elLimits, rngLimits } = options.coverage;

      data.coverageA.set(sensorLatLon[0], sensorLatLon[1], azLimits[0], azLimits[1]);
      data.coverageB.set(elLimits[0], elLimits[1], rngLimits[0], rngLimits[1]);
    }
    SurfaceLayer.place_(mesh, options.matrix, options.shift);
  }

  /** Frees a shape that will not be drawn again. Without this it goes away by itself after some seconds. */
  release(shape: SurfaceShape): void {
    const entry = this.entries_.get(shape);

    if (entry) {
      this.remove_(shape, entry);
    }
  }

  /** Call before the scene is rendered. */
  finish(): void {
    for (let i = 0; i < this.batches_.length; i++) {
      if (i < this.batchCount_) {
        this.batches_[i].end();
      } else {
        this.batches_[i].mesh.visible = false;
      }
    }
    for (const [shape, entry] of this.entries_) {
      if (entry.lastFrame !== this.frame_) {
        entry.mesh.visible = false;
        if (this.frame_ - entry.lastFrame > FRAMES_TO_KEEP && !this.warmed_.includes(entry)) {
          this.remove_(shape, entry);
        }
      }
    }
  }

  /** Call after the scene was rendered. The next requests start a new list. */
  reset(): void {
    this.batchCount_ = 0;
    this.openMaterial_ = null;
    this.order_ = 0;
    this.frame_++;
  }

  /**
   * Asks for one invisible shape of every kind, so that the first real one does not wait for its shader. They are kept:
   * three.js drops a shader when nothing uses it.
   */
  requestOneOfEach(): void {
    const vertices = new Float32Array([0, 0, 0, 0, 0, 0, 0, 0, 0]);
    const indices = new Uint16Array([0, 1, 2]);
    const color = [0, 0, 0, 0];
    const colors = new Float32Array(12);
    const coverage = { sensorLatLon: [0, 0], azLimits: [0, 360], elLimits: [0, 90], rngLimits: [0, 1] } as const;

    this.surface({ vertices, indices, version: 0 }, { color });
    this.surface({ vertices, indices, version: 0 }, { color, isOnTop: true });
    this.surface({ vertices, indices, colors, version: 0 }, { color });
    this.surface({ vertices, indices, colors, version: 0 }, { color, isPulled: true });
    this.surface({ vertices, indices, version: 0 }, { color, coverage });
    this.fill(vertices, indices, color);
    this.fill(vertices, indices, color, { isPulled: true });
    this.warmed_ = [...this.entries_.values()];
  }

  private static kindOf_(shape: SurfaceShape, options: SurfaceOptions): SurfaceKind {
    if (options.coverage) {
      return 'coverage';
    }
    if (shape.image) {
      return 'image';
    }

    return shape.colors ? 'vertexColors' : 'plain';
  }

  private static place_(mesh: THREE.Mesh, matrix: mat4 | undefined, shift: ArrayLike<number> | undefined): void {
    if (matrix) {
      mesh.matrixWorld.fromArray(matrix as unknown as number[]);
    } else {
      mesh.matrixWorld.identity();
    }
    if (shift) {
      const e = mesh.matrixWorld.elements;

      e[12] += shift[0];
      e[13] += shift[1];
      e[14] += shift[2];
    }
  }

  private openBatch_(material: THREE.Material): void {
    this.openMaterial_ = material;
    if (this.batchCount_ === this.batches_.length) {
      this.batches_.push(new FillBatch(this.scene, material));
    }
    this.batches_[this.batchCount_++].begin(material, ++this.order_);
  }

  private entryOf_(shape: SurfaceShape, kind: SurfaceKind, options: SurfaceOptions): SurfaceEntry {
    let entry = this.entries_.get(shape);

    if (entry && (entry.kind !== kind || entry.vertices !== shape.vertices || entry.indices !== shape.indices || entry.colors !== shape.colors)) {
      this.remove_(shape, entry);
      entry = undefined;
    }
    if (!entry) {
      entry = this.createEntry_(shape, kind, options);
      this.entries_.set(shape, entry);
      this.scene.add(entry.mesh);
    } else if (entry.version !== shape.version) {
      entry.version = shape.version;
      for (const attribute of Object.values(entry.mesh.geometry.attributes)) {
        (attribute as THREE.BufferAttribute).needsUpdate = true;
      }
      entry.mesh.geometry.index!.needsUpdate = true;
    }

    return entry;
  }

  private createEntry_(shape: SurfaceShape, kind: SurfaceKind, options: SurfaceOptions): SurfaceEntry {
    const geometry = new THREE.BufferGeometry();
    let image: THREE.CanvasTexture | null = null;

    geometry.setAttribute('position', new THREE.BufferAttribute(shape.vertices, 3));
    if (shape.colors) {
      geometry.setAttribute('color', new THREE.BufferAttribute(shape.colors, 4));
    }
    if (shape.uvs) {
      geometry.setAttribute('uv', new THREE.BufferAttribute(shape.uvs, 2));
    }
    geometry.setIndex(new THREE.BufferAttribute(shape.indices, 1));
    if (shape.image) {
      image = new THREE.CanvasTexture(shape.image);
      image.generateMipmaps = false;
      image.minFilter = THREE.LinearFilter;
    }
    const mesh = new THREE.Mesh(geometry, this.materials_.get(kind, options.isOnTop ?? false, options.isPulled ?? false, image ?? undefined, options.isGround));
    const data: SurfaceData = { color: new THREE.Vector4(), coverageA: new THREE.Vector4(), coverageB: new THREE.Vector4() };

    mesh.userData = data;
    mesh.frustumCulled = false;
    mesh.matrixAutoUpdate = false;
    mesh.matrixWorldAutoUpdate = false;

    const { vertices, indices, colors, version } = shape;

    return { mesh, data, kind, vertices, indices, colors, image, version, lastFrame: this.frame_ };
  }

  private remove_(shape: SurfaceShape, entry: SurfaceEntry): void {
    this.entries_.delete(shape);
    this.scene.remove(entry.mesh);
    entry.mesh.geometry.dispose();
    if (entry.image) {
      // Only pictures have a material of their own.
      entry.image.dispose();
      (entry.mesh.material as THREE.Material).dispose();
    }
  }
}
