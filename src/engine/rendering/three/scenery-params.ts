import { attribute, cameraProjectionMatrix, floor, positionGeometry, positionView, uniform, uniformTexture, varying, vec2, vec4 } from 'three/tsl';
import * as THREE from 'three/webgpu';
import type { CloudPattern } from './cloud-pattern';
import type { ThreeEffect } from './fx/effect';
import type { SceneryPart, SceneryPicture, SceneryValue } from './scenery-types';

export type Float = THREE.Node<'float'>;
export type Vec2 = THREE.Node<'vec2'>;
export type Vec3 = THREE.Node<'vec3'>;
export type Vec4 = THREE.Node<'vec4'>;

/** The parts of a texture node that the scenery shaders use. */
export interface PictureNode {
  value: THREE.Texture;
  sample(uv: Vec2): PictureNode & Vec4;
  bias(amount: number | THREE.Node<'float'>): PictureNode & Vec4;
  grad(dx: Vec2, dy: Vec2): PictureNode & Vec4;
  depth(layer: THREE.Node<'int'>): PictureNode & Vec4;
  level(level: number | Float): PictureNode & Vec4;
  load(texel: THREE.Node<'ivec2'>): PictureNode & Vec4;
  size(level: THREE.Node<'int'>): THREE.Node<'ivec2'>;
}

/** What the shaders of all parts share */
export interface SceneryFrame {
  isWebGpu: boolean;
  /** Many meshes use these nodes, each with the numbers and pictures of its own part (see {@link carry}). */
  isShared?: boolean;
  /** Width and height, in pixels, of the pane or picture being drawn */
  pictureSize: Vec2;
  /** The effect that has the same owner as the part */
  effect?: ThreeEffect<unknown> | null;
  cloudPattern?: CloudPattern;
}

const PART = 'sceneryPart';

/** Gives a mesh the part whose numbers it shows. Only for meshes that share their shader. */
export const carry = (mesh: THREE.Mesh, part: SceneryPart): void => {
  mesh.userData[PART] = part;
};

type Settable = { value: number | THREE.Vector2 | THREE.Vector3 | THREE.Vector4 | THREE.Matrix3 | THREE.Matrix4 };

const white = (isLayers: boolean): THREE.Texture => {
  const pixel = new Uint8Array([255, 255, 255, 255]);
  const picture = isLayers ? new THREE.DataArrayTexture(pixel, 1, 1, 1) : new THREE.DataTexture(pixel, 1, 1);

  // three.js builds a shader without a sampler for a "nearest" picture. The real picture would then never be smoothed.
  picture.minFilter = THREE.LinearFilter;
  picture.magFilter = THREE.LinearFilter;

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
  // Only canvases supplied as pixels need a local texture. Native pictures belong to their producer.
  private readonly ownedCanvases_ = new Map<PictureNode, THREE.Texture>();
  private copies_: { geometry: THREE.InstancedBufferGeometry; numbers: THREE.InstancedInterleavedBuffer; version: number | null } | null = null;

  constructor(
    private readonly part_: SceneryPart,
    private readonly frame_: SceneryFrame
  ) {
    for (const [name, value] of Object.entries(part_.values)) {
      this.values_.set(name, uniform(holderFor(value) as never) as unknown as Settable);
    }
    for (const [name, { isLayers }] of Object.entries(part_.pictures ?? {})) {
      this.pictures_.set(name, uniformTexture(isLayers ? WHITE_LAYERS : WHITE) as unknown as PictureNode);
    }
    this.update(part_);
    if (frame_.isShared) {
      this.readFromMesh_();
    }
  }

  /** three.js asks every node for its value again before each mesh. */
  private readFromMesh_(): void {
    type PerObject = { onObjectUpdate(read: (frame: { object: THREE.Object3D }) => void): void };

    for (const [name, node] of this.values_) {
      (node as unknown as PerObject).onObjectUpdate(({ object }) => this.setValue_(node, (object.userData[PART] as SceneryPart).values[name]));
    }
    for (const [name, node] of this.pictures_) {
      (node as unknown as PerObject).onObjectUpdate(({ object }) => this.setPicture_(node, (object.userData[PART] as SceneryPart).pictures![name]));
    }
  }

  private setValue_(node: Settable, value: SceneryValue): void {
    if (typeof value === 'number') {
      node.value = value;
    } else {
      (node.value as THREE.Vector3).fromArray(value as number[]);
    }
  }

  dispose(): void {
    for (const texture of this.ownedCanvases_.values()) {
      texture.dispose();
    }
    this.ownedCanvases_.clear();
  }

  private setPicture_(node: PictureNode, { source, isLayers, canvas, native, premultiplyAlpha }: SceneryPicture): void {
    const owned = this.ownedCanvases_.get(node);
    if (owned) {
      if (owned.image === canvas && !native) {
        return;
      }
      owned.dispose();
      this.ownedCanvases_.delete(node);
    }
    if (native) {
      node.value = native;
      return;
    }
    if (canvas) {
      const texture = new THREE.CanvasTexture(canvas);
      // Atlas rows start at the top. Glyph UVs already account for that convention.
      texture.flipY = false;
      texture.premultiplyAlpha = premultiplyAlpha ?? false;
      this.ownedCanvases_.set(node, texture);
      node.value = texture;
      return;
    }
    const none = isLayers ? WHITE_LAYERS : WHITE;

    node.value = source ?? none;
  }

  update({ values, pictures }: SceneryPart): void {
    for (const [name, value] of Object.entries(values)) {
      this.setValue_(this.values_.get(name)!, value);
    }
    for (const [name, picture] of Object.entries(pictures ?? {})) {
      this.setPicture_(this.pictures_.get(name)!, picture);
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

  /** The effect with the same owner, whose pictures this look shows. Run it before the part is added. */
  effect<Effect extends ThreeEffect<never>>(): Effect {
    if (!this.frame_.effect) {
      throw new Error(`No effect is ready for the scenery "${this.part_.kind}"`);
    }

    return this.frame_.effect as unknown as Effect;
  }

  /** Noise of the changing clouds. For looks whose part has the values of `cloudEvolutionValues`. */
  get cloudPattern(): Pick<CloudPattern, 'periods' | 'detail'> {
    if (!this.frame_.cloudPattern) {
      throw new Error(`No cloud pattern is ready for the scenery "${this.part_.kind}"`);
    }

    return this.frame_.cloudPattern;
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

  /** Middle of the pixel that is being drawn, from the bottom left of the view. Same as `gl_FragCoord` in a view that fills the canvas. */
  pixel(): Vec2 {
    const clip = varying(cameraProjectionMatrix.mul(positionView)) as unknown as Vec4;
    const ndc = clip.xy.div(clip.w);
    const up = this.frame_.isWebGpu ? ndc.y.negate() : ndc.y;

    // Rounding keeps texels and patterns exact.
    return floor(vec2(ndc.x, up).mul(0.5).add(0.5).mul(this.pictureSize)).add(0.5) as unknown as Vec2;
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
