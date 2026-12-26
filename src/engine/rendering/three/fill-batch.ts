import * as THREE from 'three/webgpu';
import type { Rgba } from './surface-types';

const FIRST_VERTICES = 512;
const FIRST_INDICES = 1536;

/** Collects shapes that change every frame and draws them with one call. */
export class FillBatch {
  mesh: THREE.Mesh;
  private position_: THREE.BufferAttribute;
  private color_: THREE.BufferAttribute;
  private index_: THREE.BufferAttribute;
  private vertexCount_ = 0;
  private indexCount_ = 0;

  constructor(
    private readonly scene_: THREE.Scene,
    private material_: THREE.Material
  ) {
    this.allocate_(FIRST_VERTICES, FIRST_INDICES);
  }

  begin(material: THREE.Material, renderOrder: number): void {
    this.material_ = material;
    this.mesh.material = material;
    this.mesh.renderOrder = renderOrder;
    this.vertexCount_ = 0;
    this.indexCount_ = 0;
  }

  add(vertices: Float32Array, indices: ArrayLike<number>, color: Rgba): void {
    const count = vertices.length / 3;
    const first = this.vertexCount_;

    this.reserve_(first + count, this.indexCount_ + indices.length);
    this.position_.array.set(vertices, first * 3);

    const colors = this.color_.array;

    for (let i = first * 4, end = (first + count) * 4; i < end; i += 4) {
      colors[i] = color[0];
      colors[i + 1] = color[1];
      colors[i + 2] = color[2];
      colors[i + 3] = color[3];
    }
    const target = this.index_.array;

    for (let i = 0; i < indices.length; i++) {
      target[this.indexCount_ + i] = indices[i] + first;
    }
    this.vertexCount_ += count;
    this.indexCount_ += indices.length;
  }

  /** Marks the used part of the buffers for upload. */
  end(): void {
    const used: [THREE.BufferAttribute, number][] = [
      [this.position_, this.vertexCount_ * 3],
      [this.color_, this.vertexCount_ * 4],
      [this.index_, this.indexCount_],
    ];

    for (const [attribute, count] of used) {
      attribute.clearUpdateRanges();
      attribute.addUpdateRange(0, count);
      attribute.needsUpdate = true;
    }
    this.mesh.geometry.setDrawRange(0, this.indexCount_);
    this.mesh.visible = this.indexCount_ > 0;
  }

  private reserve_(vertices: number, indices: number): void {
    const maxVertices = this.position_.count;
    const maxIndices = this.index_.count;

    if (vertices <= maxVertices && indices <= maxIndices) {
      return;
    }
    const old = { mesh: this.mesh, position: this.position_, color: this.color_, index: this.index_ };

    this.allocate_(Math.max(vertices, maxVertices * 2), Math.max(indices, maxIndices * 2));
    this.position_.array.set(old.position.array);
    this.color_.array.set(old.color.array);
    this.index_.array.set(old.index.array);
    this.mesh.renderOrder = old.mesh.renderOrder;
    this.scene_.remove(old.mesh);
    old.mesh.geometry.dispose();
  }

  private allocate_(vertices: number, indices: number): void {
    const geometry = new THREE.BufferGeometry();

    this.position_ = new THREE.BufferAttribute(new Float32Array(vertices * 3), 3);
    this.color_ = new THREE.BufferAttribute(new Float32Array(vertices * 4), 4);
    this.index_ = new THREE.BufferAttribute(new Uint32Array(indices), 1);
    geometry.setAttribute('position', this.position_);
    geometry.setAttribute('color', this.color_);
    geometry.setIndex(this.index_);
    this.mesh = new THREE.Mesh(geometry, this.material_);
    this.mesh.frustumCulled = false;
    this.mesh.matrixAutoUpdate = false;
    this.scene_.add(this.mesh);
  }
}
