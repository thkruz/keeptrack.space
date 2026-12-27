import { float, vec4 } from 'three/tsl';
import * as THREE from 'three/webgpu';
import type { PreparePass, ThreeEffect } from '../effect';

/**
 * Depth pictures of one mesh, for the shadows it casts on itself: one toward the light, and an atlas of tiles from many
 * directions all around for ambient light. The atlas fills over a few frames.
 */

/** Right-handed axes of a view. z points from the mesh toward where it is seen from. */
export interface ShadowViewAxes {
  x: readonly number[];
  y: readonly number[];
  z: readonly number[];
}

export interface ModelShadowInput {
  /** Interleaved vertex values. A new array means a new mesh. */
  vertices: Float32Array;
  /** Floats per vertex, and the float at which the position starts */
  stride: number;
  offset: number;
  indices: Uint16Array | Uint32Array;
  /** Sphere around the mesh, in the units of the positions. A radius of 0 or less draws nothing. */
  center: ArrayLike<number>;
  radius: number;
  /** Toward the light, or null when the mesh is not lit */
  light: ShadowViewAxes | null;
  /** Directions of the ambient atlas, placed in rows of `columns` from the top left */
  directions: readonly ShadowViewAxes[];
  columns: number;
  directionsPerFrame: number;
  /** Texels across the light picture and across one tile. 1 when there are no shadows. */
  lightSize: number;
  tileSize: number;
  /** The light picture is drawn again when the light has turned further than this (cosine) */
  movedCos: number;
}

/**
 * A depth picture holds 0.5 - 0.5 * dot(p, z), where p is the position relative to the center divided by the radius.
 * Nearer to the viewer is smaller. 1 is nothing. A view's y axis is up in its picture.
 */
export class ModelShadows implements ThreeEffect<ModelShadowInput> {
  private readonly scene_ = new THREE.Scene();
  private readonly camera_ = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 2);
  private readonly material_ = new THREE.NodeMaterial();
  private readonly mesh_ = new THREE.Mesh(new THREE.BufferGeometry(), this.material_);
  private light_: THREE.RenderTarget | null = null;
  private ambient_: THREE.RenderTarget | null = null;
  private input_: ModelShadowInput | null = null;
  private vertices_: Float32Array | null = null;
  private isLightDrawn_ = false;
  private ambientDrawn_ = 0;
  /** Targets that were never cleared: a shader must not read them */
  private readonly fresh_ = new Set<THREE.RenderTarget>();
  /** Axes of the light picture that is there now */
  private axes_: ShadowViewAxes = { x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1] };

  constructor() {
    // Panels are often a single sheet, so both sides must block the light.
    this.material_.side = THREE.DoubleSide;
    this.material_.fragmentNode = vec4(float(0), 0, 0, 1);
    this.material_.blending = THREE.NoBlending;
    this.mesh_.frustumCulled = false;
    this.mesh_.matrixAutoUpdate = false;
    this.scene_.add(this.mesh_);
    this.camera_.matrixAutoUpdate = false;
  }

  update(input: ModelShadowInput): void {
    this.input_ = input;
    this.light_ = this.sized_(this.light_, input.lightSize, input.lightSize);
    const rows = Math.ceil(input.directions.length / input.columns) || 1;

    this.ambient_ = this.sized_(this.ambient_, input.tileSize * input.columns, input.tileSize * rows);
    if (input.vertices !== this.vertices_) {
      this.setMesh_(input);
    }
    if (!input.light) {
      this.isLightDrawn_ = false;
    }
  }

  /** False when `render` has nothing to do */
  get isDue(): boolean {
    return this.fresh_.size > 0 || this.isLightDue_ || this.isAmbientDue_;
  }

  get lightPicture(): THREE.DepthTexture {
    return this.light_!.depthTexture!;
  }

  get ambientPicture(): THREE.DepthTexture {
    return this.ambient_!.depthTexture!;
  }

  get hasLight(): boolean {
    return this.isLightDrawn_;
  }

  get hasAmbient(): boolean {
    const count = this.input_?.directions.length ?? 0;

    return count > 0 && this.ambientDrawn_ >= count;
  }

  get lightAxes(): ShadowViewAxes {
    return this.axes_;
  }

  async prepare(pass: PreparePass): Promise<void> {
    this.look_(this.axes_);
    await pass(this.mesh_, this.camera_, this.light_);
  }

  render(renderer: THREE.WebGPURenderer): void {
    const input = this.input_!;
    const isLightDue = this.isLightDue_;

    renderer.autoClear = false;
    try {
      for (const target of this.fresh_) {
        renderer.setRenderTarget(target);
        renderer.clear();
      }
      this.fresh_.clear();
      if (isLightDue) {
        this.axes_ = input.light!;
        renderer.setRenderTarget(this.light_);
        renderer.clear();
        this.draw_(renderer, this.axes_);
        this.isLightDrawn_ = true;
      }
      if (this.isAmbientDue_) {
        this.drawAmbient_(renderer, input);
      }
    } finally {
      renderer.setRenderTarget(null);
      renderer.autoClear = true;
    }
  }

  dispose(): void {
    this.light_?.dispose();
    this.ambient_?.dispose();
    this.mesh_.geometry.dispose();
    this.material_.dispose();
  }

  private get isLightDue_(): boolean {
    const input = this.input_;

    if (!input?.light || input.radius <= 0 || input.lightSize <= 1) {
      return false;
    }
    const { z } = input.light;
    const drawn = this.axes_.z;

    return !this.isLightDrawn_ || z[0] * drawn[0] + z[1] * drawn[1] + z[2] * drawn[2] <= input.movedCos;
  }

  private get isAmbientDue_(): boolean {
    const input = this.input_;

    return Boolean(input && input.radius > 0 && input.tileSize > 1 && this.ambientDrawn_ < input.directions.length);
  }

  private drawAmbient_(renderer: THREE.WebGPURenderer, { directions, columns, directionsPerFrame, tileSize }: ModelShadowInput): void {
    const target = this.ambient_!;
    const end = Math.min(directions.length, this.ambientDrawn_ + directionsPerFrame);

    target.scissorTest = false;
    target.viewport.set(0, 0, target.width, target.height);
    renderer.setRenderTarget(target);
    if (this.ambientDrawn_ === 0) {
      renderer.clear();
    }
    for (let i = this.ambientDrawn_; i < end; i++) {
      target.viewport.set((i % columns) * tileSize, Math.floor(i / columns) * tileSize, tileSize, tileSize);
      renderer.setRenderTarget(target);
      this.draw_(renderer, directions[i]);
    }
    this.ambientDrawn_ = end;
  }

  private draw_(renderer: THREE.WebGPURenderer, axes: ShadowViewAxes): void {
    this.look_(axes);
    renderer.render(this.scene_, this.camera_);
  }

  /** Looks at the sphere around the mesh from one radius away, so that depth runs over its diameter. */
  private look_({ x, y, z }: ShadowViewAxes): void {
    const { center, radius } = this.input_!;
    const r = radius > 0 ? radius : 1;
    const camera = this.camera_;

    camera.left = -r;
    camera.right = r;
    camera.top = r;
    camera.bottom = -r;
    camera.near = 0;
    camera.far = 2 * r;
    camera.updateProjectionMatrix();
    camera.matrix
      .makeBasis(new THREE.Vector3(x[0], x[1], x[2]), new THREE.Vector3(y[0], y[1], y[2]), new THREE.Vector3(z[0], z[1], z[2]))
      .setPosition(center[0] + z[0] * r, center[1] + z[1] * r, center[2] + z[2] * r);
    camera.matrixWorld.copy(camera.matrix);
    camera.matrixWorldInverse.copy(camera.matrix).invert();
    camera.matrixWorldAutoUpdate = false;
  }

  private setMesh_({ vertices, stride, offset, indices }: ModelShadowInput): void {
    const geometry = new THREE.BufferGeometry();

    geometry.setAttribute('position', new THREE.InterleavedBufferAttribute(new THREE.InterleavedBuffer(vertices, stride), 3, offset));
    geometry.setIndex(new THREE.BufferAttribute(indices, 1));
    this.mesh_.geometry.dispose();
    this.mesh_.geometry = geometry;
    this.vertices_ = vertices;
    this.isLightDrawn_ = false;
    this.ambientDrawn_ = 0;
  }

  /** The target of one picture. A new size means a new picture. */
  private sized_(target: THREE.RenderTarget | null, width: number, height: number): THREE.RenderTarget {
    if (target?.width === width && target.height === height) {
      return target;
    }
    if (target) {
      this.fresh_.delete(target);
      target.dispose();
    }
    const depthTexture = new THREE.DepthTexture(width, height, THREE.UnsignedIntType);

    depthTexture.minFilter = THREE.NearestFilter;
    depthTexture.magFilter = THREE.NearestFilter;
    this.isLightDrawn_ = false;
    this.ambientDrawn_ = 0;

    // The color picture is never read: one byte per texel is the least a target can hold.
    const next = new THREE.RenderTarget(width, height, { depthTexture, format: THREE.RedFormat, samples: 0 });

    this.fresh_.add(next);

    return next;
  }
}

export const createModelShadows = (): ModelShadows => new ModelShadows();
