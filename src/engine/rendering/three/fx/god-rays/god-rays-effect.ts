import { attribute, cameraProjectionMatrix, modelNormalMatrix, modelViewMatrix, texture, uniform, uv, varying, vec4 } from 'three/tsl';
import * as THREE from 'three/webgpu';
import type { PreparePass, ThreeEffect } from '../effect';
import { sunDiscColor } from './sun-disc';

/** Triangles of a ball or a body. `vertices` holds `stride` numbers per vertex and starts each with the position. */
export interface GodRaysShape {
  vertices: Float32Array;
  stride: number;
  indices: Uint16Array | Uint32Array;
}

/** The Sun as it is seen in this frame. Its shape has position, normal and uv: 8 numbers per vertex. */
export interface GodRaysSun {
  shape: GodRaysShape;
  /** Place and attitude, column-major */
  matrix: ArrayLike<number>;
  /** Scale of the shape */
  size: number;
  picture: THREE.Texture;
  lightDirection: ArrayLike<number>;
  textureBlend: number;
  time: number;
  isTexture: boolean;
}

/** Something that hides the Sun. It is drawn black. */
export interface GodRaysOccluder {
  shape: GodRaysShape;
  /** Place, attitude and scale, column-major */
  matrix: ArrayLike<number>;
}

export interface GodRaysInput {
  width: number;
  height: number;
  /** Camera, with OpenGL clip space (z from -1 to 1) */
  projection: ArrayLike<number>;
  view: ArrayLike<number>;
  sun: GodRaysSun;
  occluders: readonly GodRaysOccluder[];
  /** Depth that the app writes for a clip position. Read once, when the shaders are built. */
  depthNode(clip: THREE.Node<'vec4'>): THREE.Node<'float'>;
}

const SUN_STRIDE = 8;

/**
 * Draws the Sun and what stands in front of it into a picture of its own. `godRaysColor` in composite.ts turns that
 * picture into the Sun with its rays.
 */
export class GodRaysEffect implements ThreeEffect<GodRaysInput> {
  readonly target = new THREE.RenderTarget(1, 1, { depthBuffer: true });

  private readonly scene_ = new THREE.Scene();
  private readonly camera_ = new THREE.Camera();
  private readonly geometries_ = new Map<Float32Array, THREE.BufferGeometry>();
  private readonly occluders_: THREE.Mesh[] = [];
  private sun_: THREE.Mesh | null = null;
  private sunMaterial_: THREE.NodeMaterial | null = null;
  private blackMaterial_: THREE.NodeMaterial | null = null;
  private input_: GodRaysInput | null = null;

  private readonly size_ = uniform(1);
  private readonly light_ = uniform(new THREE.Vector3());
  private readonly textureBlend_ = uniform(0);
  private readonly time_ = uniform(0);
  private readonly isTexture_ = uniform(0);
  private picture_: THREE.TextureNode | null = null;

  constructor() {
    const { texture: color } = this.target;

    color.minFilter = THREE.NearestFilter;
    color.magFilter = THREE.NearestFilter;
    color.generateMipmaps = false;
    this.scene_.matrixAutoUpdate = false;
    this.camera_.matrixAutoUpdate = false;
    // three.js calls this on a camera whose depth range it changes; setProjection_ already does that.
    Object.assign(this.camera_, { updateProjectionMatrix: () => undefined });
  }

  update(input: GodRaysInput): void {
    this.input_ = input;
    this.target.setSize(input.width, input.height);
    this.build_(input);

    const { sun } = input;

    this.size_.value = sun.size;
    this.light_.value.fromArray(sun.lightDirection as number[]);
    this.textureBlend_.value = sun.textureBlend;
    this.time_.value = sun.time;
    this.isTexture_.value = sun.isTexture ? 1 : 0;
    this.picture_!.value = sun.picture;
    this.place_(this.sun_!, sun.shape, sun.matrix);
    input.occluders.forEach((occluder, i) => this.place_(this.occluder_(i), occluder.shape, occluder.matrix));
    this.occluders_.forEach((mesh, i) => {
      mesh.visible = i < input.occluders.length;
    });
    this.forget_(input);
  }

  async prepare(pass: PreparePass): Promise<void> {
    await pass(this.sun_!, this.camera_, this.target);
    // A shape for the black shader, also when nothing stands in front of the Sun yet
    const probe = new THREE.Mesh(this.sun_!.geometry, this.blackMaterial_!);

    await pass(probe, this.camera_, this.target);
  }

  render(renderer: THREE.WebGPURenderer): void {
    const input = this.input_;

    if (!input) {
      return;
    }
    this.camera_.matrixWorldInverse.fromArray(input.view as number[]);
    this.camera_.matrixWorld.copy(this.camera_.matrixWorldInverse).invert();
    this.setProjection_(input.projection, renderer.coordinateSystem === THREE.WebGPUCoordinateSystem);

    const clearColor = renderer.getClearColor(new THREE.Color() as never).clone();
    const clearAlpha = renderer.getClearAlpha();

    renderer.setRenderTarget(this.target);
    renderer.setClearColor(0x000000, 1);
    renderer.render(this.scene_, this.camera_);
    renderer.setClearColor(clearColor, clearAlpha);
    renderer.setRenderTarget(null);
  }

  dispose(): void {
    this.target.dispose();
    this.sunMaterial_?.dispose();
    this.blackMaterial_?.dispose();
    this.geometries_.forEach((geometry) => geometry.dispose());
    this.geometries_.clear();
  }

  private setProjection_(projection: ArrayLike<number>, isZeroToOne: boolean): void {
    const { elements } = this.camera_.projectionMatrix.fromArray(projection as number[]);

    if (isZeroToOne) {
      for (let column = 0; column < 16; column += 4) {
        elements[column + 2] = (elements[column + 2] + elements[column + 3]) * 0.5;
      }
    }
    this.camera_.projectionMatrixInverse.copy(this.camera_.projectionMatrix).invert();
  }

  private build_(input: GodRaysInput): void {
    if (this.sun_) {
      return;
    }
    const sunClip = cameraProjectionMatrix.mul(modelViewMatrix).mul(vec4(attribute('position', 'vec3').mul(this.size_), 1)) as unknown as THREE.Node<'vec4'>;
    const clip = cameraProjectionMatrix.mul(modelViewMatrix).mul(vec4(attribute('position', 'vec3'), 1)) as unknown as THREE.Node<'vec4'>;
    const sunMaterial = new THREE.NodeMaterial();

    this.picture_ = texture(input.sun.picture);
    sunMaterial.side = THREE.DoubleSide;
    sunMaterial.forceSinglePass = true;
    sunMaterial.vertexNode = sunClip;
    sunMaterial.depthNode = input.depthNode(sunClip);
    sunMaterial.fragmentNode = sunDiscColor({
      picture: this.picture_.sample(uv()).rgb,
      uv: uv(),
      normal: varying(modelNormalMatrix.mul(attribute('normal', 'vec3'))),
      lightDirection: this.light_,
      textureBlend: this.textureBlend_,
      time: this.time_,
      isTexture: this.isTexture_,
    });

    const black = new THREE.NodeMaterial();

    black.side = THREE.DoubleSide;
    black.forceSinglePass = true;
    black.vertexNode = clip;
    black.depthNode = input.depthNode(clip);
    black.fragmentNode = vec4(0, 0, 0, 1);

    this.sunMaterial_ = sunMaterial;
    this.blackMaterial_ = black;
    this.sun_ = this.mesh_(sunMaterial);
  }

  private mesh_(material: THREE.NodeMaterial): THREE.Mesh {
    const mesh = new THREE.Mesh(new THREE.BufferGeometry(), material);

    mesh.frustumCulled = false;
    mesh.matrixAutoUpdate = false;
    mesh.matrixWorldAutoUpdate = false;
    this.scene_.add(mesh);

    return mesh;
  }

  private occluder_(index: number): THREE.Mesh {
    this.occluders_[index] ??= this.mesh_(this.blackMaterial_!);

    return this.occluders_[index];
  }

  private place_(mesh: THREE.Mesh, shape: GodRaysShape, matrix: ArrayLike<number>): void {
    mesh.matrix.fromArray(matrix as number[]);
    mesh.matrixWorld.copy(mesh.matrix);
    mesh.geometry = this.geometry_(shape);
  }

  private geometry_({ vertices, stride, indices }: GodRaysShape): THREE.BufferGeometry {
    let geometry = this.geometries_.get(vertices);

    if (!geometry) {
      const data = new THREE.InterleavedBuffer(vertices, stride);

      geometry = new THREE.BufferGeometry();
      geometry.setAttribute('position', new THREE.InterleavedBufferAttribute(data, 3, 0));
      if (stride >= SUN_STRIDE) {
        geometry.setAttribute('normal', new THREE.InterleavedBufferAttribute(data, 3, 3));
        geometry.setAttribute('uv', new THREE.InterleavedBufferAttribute(data, 2, 6));
      }
      geometry.setIndex(new THREE.BufferAttribute(indices, 1));
      this.geometries_.set(vertices, geometry);
    }

    return geometry;
  }

  /** Frees the shapes that this frame no longer shows, such as the model of another satellite. */
  private forget_({ sun, occluders }: GodRaysInput): void {
    const used = new Set([sun.shape.vertices, ...occluders.map((occluder) => occluder.shape.vertices)]);

    for (const [vertices, geometry] of this.geometries_) {
      if (!used.has(vertices)) {
        geometry.dispose();
        this.geometries_.delete(vertices);
      }
    }
  }
}
