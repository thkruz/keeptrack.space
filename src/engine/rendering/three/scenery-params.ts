import { attribute, positionGeometry, uniform, uniformTexture, vec4 } from 'three/tsl';
import * as THREE from 'three/webgpu';
import type { EngineTextures } from './model-textures';
import type { SceneryPart, SceneryValue } from './scenery-types';

export type Float = THREE.Node<'float'>;
export type Vec2 = THREE.Node<'vec2'>;
export type Vec3 = THREE.Node<'vec3'>;
export type Vec4 = THREE.Node<'vec4'>;

/** The parts of a texture node that the scenery shaders use. */
export interface PictureNode {
  value: THREE.Texture;
  sample(uv: Vec2): PictureNode & Vec4;
  bias(amount: number): PictureNode & Vec4;
  grad(dx: Vec2, dy: Vec2): PictureNode & Vec4;
  depth(layer: THREE.Node<'int'>): PictureNode & Vec4;
  level(level: number): PictureNode & Vec4;
  load(texel: THREE.Node<'ivec2'>): PictureNode & Vec4;
  size(level: THREE.Node<'int'>): THREE.Node<'ivec2'>;
}

/** What the shaders of all parts share */
export interface SceneryFrame {
  isWebGpu: boolean;
  /** Width and height, in pixels, of the pane or picture being drawn */
  pictureSize: Vec2;
}

type Settable = { value: number | THREE.Vector2 | THREE.Vector3 | THREE.Vector4 | THREE.Matrix3 | THREE.Matrix4 };

const white = (isLayers: boolean): THREE.Texture => {
  const pixel = new Uint8Array([255, 255, 255, 255]);
  const picture = isLayers ? new THREE.DataArrayTexture(pixel, 1, 1, 1) : new THREE.DataTexture(pixel, 1, 1);

  picture.needsUpdate = true;

  return picture;
};
const WHITE = white(false);
const WHITE_LAYERS = white(true);

const holderFor = (value: SceneryValue): Settable['value'] => {
  if (typeof value === 'number') {
    return value;
  }
  switch (value.length) {
    case 2:
      return new THREE.Vector2();
    case 3:
      return new THREE.Vector3();
    case 4:
      return new THREE.Vector4();
    case 9:
      return new THREE.Matrix3();
    case 16:
      return new THREE.Matrix4();
    default:
      throw new Error(`A scenery value of ${value.length} numbers has no shader type`);
  }
};

/** The numbers and pictures of one part, as nodes for its shader. */
export class SceneryParams {
  private readonly values_ = new Map<string, Settable>();
  private readonly pictures_ = new Map<string, PictureNode>();
  private copies_: { geometry: THREE.InstancedBufferGeometry; numbers: THREE.InstancedInterleavedBuffer; version: number | null } | null = null;

  constructor(
    private readonly part_: SceneryPart,
    private readonly textures_: EngineTextures,
    private readonly frame_: SceneryFrame
  ) {
    for (const [name, value] of Object.entries(part_.values)) {
      this.values_.set(name, uniform(holderFor(value) as never) as unknown as Settable);
    }
    for (const [name, { isLayers }] of Object.entries(part_.pictures ?? {})) {
      this.pictures_.set(name, uniformTexture(isLayers ? WHITE_LAYERS : WHITE) as unknown as PictureNode);
    }
    this.update(part_);
  }

  update({ values, pictures }: SceneryPart): void {
    for (const [name, value] of Object.entries(values)) {
      const node = this.values_.get(name)!;

      if (typeof value === 'number') {
        node.value = value;
      } else {
        (node.value as THREE.Vector3).fromArray(value as number[]);
      }
    }
    for (const [name, { source, isLayers }] of Object.entries(pictures ?? {})) {
      const none = isLayers ? WHITE_LAYERS : WHITE;

      this.pictures_.get(name)!.value = source ? this.textures_.get(source, isLayers ? 'layers' : 'image') : none;
    }
  }

  /**
   * Hands over the numbers of the copies. Only for a part that is drawn next: numbers that wait for a later draw would
   * be lost when the next ones replace them.
   */
  sendCopies({ copies }: SceneryPart): void {
    if (!copies || !this.copies_) {
      return;
    }
    const { geometry, numbers } = this.copies_;
    const version = copies.version ?? 0;
    const changed = version === this.copies_.version ? Math.min(copies.moving ?? 0, copies.count) : copies.count;

    geometry.instanceCount = copies.count;
    this.copies_.version = version;
    if (changed > 0) {
      numbers.clearUpdateRanges();
      numbers.addUpdateRange(0, changed * copies.floats);
      numbers.needsUpdate = true;
    }
  }

  get pictureSize(): Vec2 {
    return this.frame_.pictureSize;
  }

  /** One triangle over the whole view, for looks that paint every pixel. `ndc` runs from -1 to 1, up and to the right. */
  fullView(): { geometry: THREE.BufferGeometry; clip: Vec4; ndc: Vec2 } {
    const geometry = new THREE.BufferGeometry();
    const ndc = positionGeometry.xy as unknown as Vec2;

    geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));

    return { geometry, clip: this.onScreen(vec4(ndc, 0, 1) as unknown as Vec4), ndc };
  }

  /** A square for each copy of the part. `fields`: how many numbers each attribute takes. `corner` runs from -1 to 1. */
  squares(fields: Record<string, number>): { geometry: THREE.BufferGeometry; corner: Vec2 } {
    const { copies } = this.part_;

    if (!copies) {
      throw new Error('The scenery part has no copies');
    }
    const geometry = new THREE.InstancedBufferGeometry();
    const numbers = new THREE.InstancedInterleavedBuffer(copies.data, copies.floats);
    let offset = 0;

    this.setSquare_(geometry);
    for (const [name, size] of Object.entries(fields)) {
      geometry.setAttribute(name, new THREE.InterleavedBufferAttribute(numbers, size, offset));
      offset += size;
    }
    geometry.instanceCount = copies.count;
    this.copies_ = { geometry, numbers, version: null };

    return { geometry, corner: positionGeometry.xy as unknown as Vec2 };
  }

  /** One square. `corner` runs from -1 to 1. */
  square(): { geometry: THREE.BufferGeometry; corner: Vec2 } {
    const geometry = new THREE.BufferGeometry();

    this.setSquare_(geometry);

    return { geometry, corner: positionGeometry.xy as unknown as Vec2 };
  }

  private setSquare_(geometry: THREE.BufferGeometry): void {
    geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, -1, 1, 0, 1, 1, 0]), 3));
    geometry.setIndex([0, 1, 2, 2, 1, 3]);
  }

  /** A number of the copy that is being drawn. Only in the code of the vertices. */
  copy<T extends 'float' | 'vec2' | 'vec3' | 'vec4'>(name: string, type: T): THREE.Node<T> {
    return attribute(name, type) as unknown as THREE.Node<T>;
  }

  /** Clip position as on WebGL, for looks that do not use the camera of three.js. Nothing is cut off near or far. */
  onScreen(clip: Vec4): Vec4 {
    // Our WebGPU pictures have their bottom row first.
    return vec4(clip.x, this.frame_.isWebGpu ? clip.y.negate() : clip.y, clip.w.mul(0.5), clip.w) as unknown as Vec4;
  }

  float(name: string): Float {
    return this.node_<Float>(name);
  }

  vec2(name: string): Vec2 {
    return this.node_<Vec2>(name);
  }

  vec3(name: string): Vec3 {
    return this.node_<Vec3>(name);
  }

  vec4(name: string): Vec4 {
    return this.node_<Vec4>(name);
  }

  mat4(name: string): THREE.Node<'mat4'> {
    return this.node_<THREE.Node<'mat4'>>(name);
  }

  mat3(name: string): THREE.Node<'mat3'> {
    return this.node_<THREE.Node<'mat3'>>(name);
  }

  picture(name: string): PictureNode {
    const node = this.pictures_.get(name);

    if (!node) {
      throw new Error(`The scenery part has no picture named ${name}`);
    }

    return node;
  }

  private node_<T>(name: string): T {
    const node = this.values_.get(name);

    if (!node) {
      throw new Error(`The scenery part has no value named ${name}`);
    }

    return node as unknown as T;
  }
}
