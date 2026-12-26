import { positionGeometry, uniform, uniformTexture, vec4 } from 'three/tsl';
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

type Settable = { value: number | THREE.Vector2 | THREE.Vector3 | THREE.Vector4 | THREE.Matrix3 };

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
    default:
      throw new Error(`A scenery value of ${value.length} numbers has no shader type`);
  }
};

/** The numbers and pictures of one part, as nodes for its shader. */
export class SceneryParams {
  private readonly values_ = new Map<string, Settable>();
  private readonly pictures_ = new Map<string, PictureNode>();

  constructor(
    part: SceneryPart,
    private readonly textures_: EngineTextures,
    private readonly frame_: SceneryFrame
  ) {
    for (const [name, value] of Object.entries(part.values)) {
      this.values_.set(name, uniform(holderFor(value) as never) as unknown as Settable);
    }
    for (const [name, { isLayers }] of Object.entries(part.pictures ?? {})) {
      this.pictures_.set(name, uniformTexture(isLayers ? WHITE_LAYERS : WHITE) as unknown as PictureNode);
    }
    this.update(part);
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

  get pictureSize(): Vec2 {
    return this.frame_.pictureSize;
  }

  /** One triangle over the whole view, for looks that paint every pixel. `ndc` runs from -1 to 1, up and to the right. */
  fullView(): { geometry: THREE.BufferGeometry; clip: Vec4; ndc: Vec2 } {
    const geometry = new THREE.BufferGeometry();
    const ndc = positionGeometry.xy;

    geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));

    // Our WebGPU pictures have their bottom row first.
    return { geometry, clip: vec4(ndc.x, this.frame_.isWebGpu ? ndc.y.negate() : ndc.y, 0.5, 1) as unknown as Vec4, ndc };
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
