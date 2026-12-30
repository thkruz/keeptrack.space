import { float, ivec2, positionGeometry, uniform, varying, vec2, vec4 } from 'three/tsl';
import * as THREE from 'three/webgpu';
import type { PreparePass } from './effect';

export type Float = THREE.Node<'float'>;
export type Int = THREE.Node<'int'>;
export type Vec2 = THREE.Node<'vec2'>;
export type Vec3 = THREE.Node<'vec3'>;
export type Vec4 = THREE.Node<'vec4'>;
export type Texel = THREE.Node<'ivec2'>;

/** A picture that an effect reads */
export interface PictureInput {
  texture: THREE.Texture;
  width: number;
  height: number;
  /** Its first row is the bottom of the view. Pictures that three.js drew have the top first. */
  isBottomFirst?: boolean;
}

interface TextureReader {
  value: THREE.Texture;
  sample(uv: Vec2): { level(level: number): Vec4 };
  load(texel: Texel): Vec4;
}

/** Reads rows as they are stored. three.js flips them for WebGL with a branch at every read, which is slow in a loop. */
class StoredRows extends THREE.TextureNode {
  setupUV(_builder: unknown, uvNode: THREE.Node): THREE.Node {
    return uvNode;
  }
}

/** A picture in a shader. Another one can take its place at any time; `uv` and texels always count from the top left. */
export class Picture {
  readonly size = uniform(new THREE.Vector2(1, 1)) as unknown as Vec2 & { value: THREE.Vector2 };
  private isBottomFirst_ = false;
  /** The row to read is x * row + y, or x * v + z. WebGL also stores what three.js drew from the bottom up. */
  private readonly rows_ = uniform(new THREE.Vector3(1, 0, 0)).onObjectUpdate(({ renderer }) => {
    const isWebGpu = (renderer?.backend as { isWebGPUBackend?: boolean } | undefined)?.isWebGPUBackend === true;
    const height = this.size.value.y;

    if (this.isBottomFirst_ || !isWebGpu) {
      this.rows_.value.set(-1, height - 1, 1);
    } else {
      this.rows_.value.set(1, 0, 0);
    }
  }) as unknown as THREE.UniformNode<'vec3', THREE.Vector3>;
  private readonly node_: TextureReader;

  constructor(first: THREE.Texture) {
    const node = new StoredRows(first);

    // During shader warmup several pictures can share a placeholder. They need
    // independent bindings when the first frame supplies their real textures.
    node.mergeable = false;
    this.node_ = node as unknown as TextureReader;
  }

  show({ texture, width, height, isBottomFirst = false }: PictureInput): void {
    this.node_.value = texture;
    this.size.value.set(width, height);
    this.isBottomFirst_ = isBottomFirst;
  }

  sample(uv: Vec2): Vec4 {
    return this.node_.sample(vec2(uv.x, uv.y.mul(this.rows_.x).add(this.rows_.z)) as unknown as Vec2).level(0);
  }

  load(texel: Texel): Vec4 {
    return this.node_.load(ivec2(texel.x, texel.y.mul(this.rows_.x.toInt()).add(this.rows_.y.toInt())) as unknown as Texel);
  }
}

/** One triangle that covers the whole picture */
const triangle = (): THREE.BufferGeometry => {
  const geometry = new THREE.BufferGeometry();

  geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));

  return geometry;
};

/** Place in the picture that a pass draws, from (0, 0) at the top left to (1, 1) */
export const passUv = (): Vec2 => {
  const corner = positionGeometry.xy as unknown as Vec2;

  return varying(vec2(corner.x.mul(0.5).add(0.5), float(0.5).sub(corner.y.mul(0.5)))) as unknown as Vec2;
};

/** Fills a whole picture with one shader. */
export class FullPass {
  private readonly geometry_ = triangle();
  private readonly material_ = new THREE.NodeMaterial();
  private readonly mesh_: THREE.Mesh;
  private readonly camera_ = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);

  /** @param isAdded adds to what the picture holds, instead of replacing it */
  constructor(
    color: Vec4,
    private readonly isAdded_ = false
  ) {
    this.material_.vertexNode = vec4(positionGeometry.xy as unknown as Vec2, 0, 1);
    this.material_.fragmentNode = color;
    this.material_.depthTest = false;
    this.material_.depthWrite = false;
    this.material_.blending = isAdded_ ? THREE.CustomBlending : THREE.NoBlending;
    this.material_.blendSrc = THREE.OneFactor;
    this.material_.blendDst = THREE.OneFactor;
    this.mesh_ = new THREE.Mesh(this.geometry_, this.material_);
    this.mesh_.frustumCulled = false;
  }

  prepare(pass: PreparePass, target: THREE.RenderTarget): Promise<void> {
    return pass(this.mesh_, this.camera_, target);
  }

  /** @param target null draws into the canvas */
  draw(renderer: THREE.WebGPURenderer, target: THREE.RenderTarget | null): void {
    const { autoClear } = renderer;

    renderer.autoClear = autoClear && !this.isAdded_;
    renderer.setRenderTarget(target);
    try {
      renderer.render(this.mesh_, this.camera_);
    } finally {
      renderer.autoClear = autoClear;
    }
  }

  dispose(): void {
    this.geometry_.dispose();
    this.material_.dispose();
  }
}

/** A picture for bright color, smoothed and without depth. It takes almost no memory until it gets its real size. */
export const lightTarget = (): THREE.RenderTarget => new THREE.RenderTarget(1, 1, { type: THREE.HalfFloatType, depthBuffer: false, generateMipmaps: false });

export const pictureOf = ({ texture, width, height }: THREE.RenderTarget): PictureInput => ({ texture, width, height });
