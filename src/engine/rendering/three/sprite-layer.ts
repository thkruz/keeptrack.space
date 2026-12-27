import * as THREE from 'three/webgpu';
import type { DepthNodes } from './depth-nodes';
import type { DrawOrder } from './draw-order';
import { DynamicAttributes, prepare } from './line-batches';
import { SpriteMaterials } from './sprite-materials';
import type { SpriteStyle, SpriteWriter } from './sprite-types';

const FIRST_SPRITES = 256;

const createQuad = (): THREE.InstancedBufferGeometry => {
  const geometry = new THREE.InstancedBufferGeometry();

  geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0, 1, 1, 0]), 3));
  geometry.setIndex([0, 1, 2, 2, 1, 3]);

  return geometry;
};

/** Sprites with the same style, drawn with one call. */
class SpriteBatch implements SpriteWriter {
  readonly object: THREE.Mesh;
  private readonly data_ = new DynamicAttributes(['spriteAnchor', 'spriteRect', 'spriteUv', 'spriteTint'], FIRST_SPRITES, (capacity) => ({
    geometry: createQuad(),
    attributes: Array.from({ length: 4 }, () => new THREE.InstancedBufferAttribute(new Float32Array(capacity * 4), 4)),
  }));
  /** The numbers of the attributes. A label has a sprite per letter, so {@link quad} has to be quick. */
  private arrays_: Float32Array[] = [];
  private capacity_ = 0;
  private count_ = 0;
  private readonly anchor_ = new Float32Array(4);
  private readonly tint_ = new Float32Array(4);

  constructor() {
    this.object = prepare(new THREE.Mesh(this.data_.geometry));
    this.useArrays_();
  }

  begin(): void {
    this.count_ = 0;
  }

  anchor(x: number, y: number, z: number, pullKm: number): void {
    SpriteBatch.write_(this.anchor_, 0, x, y, z, pullKm);
  }

  tint(r: number, g: number, b: number, a: number): void {
    SpriteBatch.write_(this.tint_, 0, r, g, b, a);
  }

  quad(x: number, y: number, width: number, height: number, u0 = 0, v0 = 0, u1 = 1, v1 = 1): void {
    if (this.count_ === this.capacity_) {
      this.data_.reserve(this.count_ + 1);
      this.object.geometry = this.data_.geometry;
      this.useArrays_();
    }
    const { arrays_: arrays, anchor_: a, tint_: t } = this;
    const o = this.count_++ * 4;

    SpriteBatch.write_(arrays[0], o, a[0], a[1], a[2], a[3]);
    SpriteBatch.write_(arrays[1], o, x, y, width, height);
    SpriteBatch.write_(arrays[2], o, u0, v0, u1, v1);
    SpriteBatch.write_(arrays[3], o, t[0], t[1], t[2], t[3]);
  }

  end(): void {
    this.data_.end(this.count_);
    (this.object.geometry as THREE.InstancedBufferGeometry).instanceCount = this.count_;
    this.object.visible = this.count_ > 0;
  }

  private useArrays_(): void {
    this.arrays_ = this.data_.attributes.map((attribute) => attribute.array as Float32Array);
    this.capacity_ = this.arrays_[0].length / 4;
  }

  private static write_(out: Float32Array, o: number, a: number, b: number, c: number, d: number): void {
    out[o] = a;
    out[o + 1] = b;
    out[o + 2] = c;
    out[o + 3] = d;
  }
}

/**
 * Labels and markers: rectangles that keep their size on the screen and stand at a point in the scene. Callers ask for
 * them every frame, in drawing order; nothing is drawn until the host renders the scene.
 */
export class SpriteLayer {
  private readonly materials_: SpriteMaterials;
  private readonly batches_: SpriteBatch[] = [];
  private used_ = 0;

  constructor(
    depth: DepthNodes,
    private readonly scene_: THREE.Scene,
    private readonly order_: DrawOrder,
    isFlipped: boolean
  ) {
    this.materials_ = new SpriteMaterials(depth, isFlipped);
  }

  /** One invisible sprite of each kind, so that their shaders are prepared. */
  requestOneOfEach(): void {
    const canvas = new OffscreenCanvas(1, 1);

    canvas.getContext('2d');
    for (const look of ['glow', 'pin', { canvas, minAlpha: 0 }] as const) {
      const sprite = this.begin({ look, depth: 'test' });

      sprite.tint(0, 0, 0, 0);
      sprite.quad(0, 0, 0, 0);
    }
  }

  /** Starts a group of sprites that are drawn together. Fill it before asking for anything else. */
  begin(style: SpriteStyle): SpriteWriter {
    const index = this.used_++;

    if (index === this.batches_.length) {
      this.batches_.push(new SpriteBatch());
      this.scene_.add(this.batches_[index].object);
    }
    const batch = this.batches_[index];

    batch.begin();
    batch.tint(1, 1, 1, 1);
    batch.object.material = this.materials_.get(style);
    batch.object.renderOrder = this.order_.next();

    return batch;
  }

  /** Call before the scene is rendered. */
  finish(): void {
    this.batches_.forEach((batch, i) => {
      if (i < this.used_) {
        batch.end();
      } else {
        batch.object.visible = false;
      }
    });
  }

  /** Call after the scene was rendered. */
  reset(): void {
    this.used_ = 0;
  }
}
