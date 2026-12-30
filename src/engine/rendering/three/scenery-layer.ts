import { errorManagerInstance } from '@app/engine/utils/errorManager';
import { clamp, float, mix, uniform, vec4 } from 'three/tsl';
import * as THREE from 'three/webgpu';
import { CloudPattern } from './cloud-pattern';
import type { EffectLayer } from './effect-layer';
import { prepare } from './line-batches';
import type { ModelHost } from './model-layer';
import { getSceneryLookLoader } from './scenery';
import { SCENERY_LOOKS, SCENERY_TOOLS, type SceneryBlend, type SceneryLook, type SceneryLookMaker } from './scenery-looks';
import { carry, SceneryParams, type Vec2 } from './scenery-params';
import { SCENERY_VERTEX_FLOATS, type SceneryCanvas, type SceneryPart, type SceneryShape } from './scenery-types';
import type { PaneRect, ThreeHost, ThreeView } from './three-host';

const NO_MATRIX = new THREE.Matrix4();

/** Blend factors for each scenery part */
const BLEND_FACTORS: Record<SceneryBlend, [THREE.BlendingSrcFactor, THREE.BlendingDstFactor]> = {
  solid: [THREE.OneFactor, THREE.ZeroFactor],
  mixed: [THREE.SrcAlphaFactor, THREE.OneMinusSrcAlphaFactor],
  covered: [THREE.OneFactor, THREE.OneMinusSrcAlphaFactor],
  sky: [THREE.OneMinusSrcColorFactor, THREE.OneMinusSrcColorFactor],
  added: [THREE.SrcAlphaFactor, THREE.OneFactor],
  veil: [THREE.OneFactor, THREE.SrcAlphaFactor],
  glow: [THREE.OneFactor, THREE.OneMinusSrcColorFactor],
  alpha: [THREE.ZeroFactor, THREE.OneFactor],
  tint: [THREE.DstColorFactor, THREE.SrcColorFactor],
};

interface SceneryHost extends ModelHost, Pick<ThreeHost, 'readScenery' | 'nativeGpu' | 'measurePass' | 'use'> {
  readonly renderer: THREE.WebGPURenderer;
  readonly canvasRect: Pick<PaneRect, 'width' | 'height'>;
  readonly effects?: Pick<EffectLayer, 'get'>;
}

/** The canvas and the engine's scenery picture need shaders of their own: another format and sample count. */
type Place = 'canvas' | 'target' | 'painting';

/** A shader with its numbers and pictures */
interface Program {
  material: THREE.Material;
  look: SceneryLook;
  params: SceneryParams;
  ready: Set<Place>;
  hasFailed: boolean;
  isShared: boolean;
}

interface Entry {
  mesh: THREE.Mesh;
  shape: SceneryShape | null;
  program: Program;
}

/**
 * Draws the sky, planets, moons, rings and air behind the dots. Between {@link begin} and {@link finish}, parts are
 * collected in drawing order and drawn together, with the engine's own textures.
 *
 * A part whose shader is not ready is left to the engine: {@link add} then draws what was collected so far, so that the
 * engine's own drawing comes at the right moment.
 */
export class SceneryLayer {
  readonly scene = new THREE.Scene();
  /** Holds the one part that fills a picture */
  private readonly painting_ = new THREE.Scene();

  private readonly looks_ = new Map<string, SceneryLookMaker>(Object.entries(SCENERY_LOOKS));
  private readonly entries_ = new WeakMap<object, Entry>();
  private readonly families_ = new WeakMap<object, Program>();
  private readonly indices_ = new WeakMap<SceneryShape['indices'], THREE.BufferAttribute>();
  private readonly shapes_ = new WeakMap<SceneryShape, { geometry: THREE.BufferGeometry; users: number }>();
  private readonly pictureSize_ = uniform(new THREE.Vector2(1, 1));
  private readonly cloudPattern_ = new CloudPattern();
  private readonly loading_ = new Set<string>();
  private readonly failedLooks_ = new Set<string>();
  private view_: ThreeView | null = null;
  /** One at a time. On WebGL2 three.js would otherwise change the state of the context between our draws. */
  private isCompiling_ = false;
  /** What to free when the shader that is being prepared is ready */
  private readonly releases_: (() => void)[] = [];

  constructor(private readonly host_: SceneryHost) {
    for (const scene of [this.scene, this.painting_]) {
      scene.matrixAutoUpdate = false;
      scene.matrixWorldAutoUpdate = false;
    }
  }

  measurePass<T>(draw: () => T, onTime: (ms: number) => void): T {
    return this.host_.measurePass(draw, onTime);
  }

  /** Eager uploads let the caller close decoded bitmaps immediately. Scope memory checks to one batch. */
  uploadTextures(work: (upload: (texture: THREE.Texture) => void) => void, outOfMemory?: () => void): void {
    const { renderer, nativeGpu } = this.host_;
    const device = nativeGpu?.device;

    if (device && outOfMemory) {
      device.pushErrorScope('out-of-memory');
    }
    try {
      const max = Math.max(1, renderer.getMaxAnisotropy());

      work((texture) => {
        texture.anisotropy = Math.min(texture.anisotropy, max);
        try {
          renderer.initTexture(texture);
        } catch (error) {
          texture.dispose();
          throw error;
        }
      });
    } finally {
      if (outOfMemory && device) {
        void device.popErrorScope().then((error) => {
          if (error) {
            outOfMemory();
          }
        });
      }
    }
    if (outOfMemory && !device) {
      const gl = renderer.getContext() as WebGL2RenderingContext;

      if (gl.getError() === gl.OUT_OF_MEMORY) {
        outOfMemory();
      }
    }
  }

  /** Snapshot the viewport before the active pass resolves. */
  readPixels(viewport: Int32Array, hdr: boolean): Promise<Float32Array> {
    const [x, y, width, height] = viewport;
    return this.host_.readScenery({ x, y, width, height }, hdr);
  }

  /** The outer pass remains active while a weather effect renders offscreen. */
  get activeView(): ThreeView | null {
    return this.view_;
  }

  begin(view: ThreeView): void {
    this.scene.clear();
    this.view_ = view;
    const { width, height } = view.nativeTarget ?? view.pane ?? this.host_.canvasRect;

    this.pictureSize_.value.set(width, height);
  }

  /**
   * Gets a part ready without drawing it. True when {@link add} will take it in this frame. For parts that only make
   * sense together.
   */
  prepare(part: SceneryPart): boolean {
    const view = this.view_;
    const entry = view && this.entryOf_(part);

    if (!entry || entry.program.hasFailed) {
      return false;
    }
    const place: Place = view.nativeTarget ? 'target' : 'canvas';

    this.update_(entry, part);
    if (!entry.program.ready.has(place)) {
      this.warmUp_(entry, place, view);

      return false;
    }

    return true;
  }

  /** Whether a part will never be drawn, so there is no point in waiting for it */
  hasFailed({ kind, owner }: Pick<SceneryPart, 'kind' | 'owner'>): boolean {
    return this.failedLooks_.has(kind) || (this.entries_.get(owner)?.program.hasFailed ?? false);
  }

  /** The user asked for it again: a kind whose code could not be loaded (a lost connection, say) may load once more. */
  retry(kind: string): void {
    if (this.failedLooks_.delete(kind)) {
      this.loading_.delete(kind);
    }
  }

  /** False when the caller must draw the part itself. */
  add(part: SceneryPart): boolean {
    const view = this.view_;

    if (!view) {
      return false;
    }
    const entry = this.entryOf_(part);

    if (!entry) {
      this.flush();

      return false;
    }
    const place: Place = view.nativeTarget ? 'target' : 'canvas';

    const { program } = entry;

    if (!program.hasFailed) {
      this.update_(entry, part);
    }
    if (program.hasFailed || !program.ready.has(place)) {
      this.flush();
      this.warmUp_(entry, place, view);

      return false;
    }
    program.params.sendCopies(part);
    entry.mesh.renderOrder = this.scene.children.length;
    this.scene.add(entry.mesh);

    return true;
  }

  /**
   * Fills a picture with a look that has `isPainted`, at once. Parts that wait keep waiting.
   *
   * Retry on a later frame while the shader is loading.
   */
  paint(canvas: SceneryCanvas, part: SceneryPart): boolean {
    const outer = this.view_;

    if (!outer) {
      return false;
    }
    const entry = this.entryOf_(part);

    if (!entry || entry.program.hasFailed) {
      return false;
    }
    const view: ThreeView = { ...outer, pane: null, nativeTarget: canvas };

    this.update_(entry, part);
    if (!entry.program.ready.has('painting')) {
      this.warmUp_(entry, 'painting', view);

      return false;
    }
    const size = this.pictureSize_.value;
    const { x, y } = size;

    size.set(canvas.width, canvas.height);
    this.painting_.add(entry.mesh);
    try {
      this.host_.render(this.painting_, view);
    } finally {
      this.painting_.clear();
      size.set(x, y);
    }

    return true;
  }

  private entryOf_(part: SceneryPart): Entry | null {
    let entry = this.entries_.get(part.owner);

    if (!entry && !this.looks_.has(part.kind)) {
      this.loadLook_(part.kind);

      return null;
    }
    if (!entry) {
      entry = this.create_(part);
      this.entries_.set(part.owner, entry);
    }

    return entry;
  }

  /** Frees what a part that will not come back used: its vertices, and its shader unless a family shares that. */
  remove(owner: object): void {
    const entry = this.entries_.get(owner);

    if (entry) {
      this.scene.remove(entry.mesh);
      this.entries_.delete(owner);
      this.free_(() => {
        this.releaseGeometry_(entry);
        if (!entry.program.isShared) {
          entry.program.params.dispose();
          entry.program.look.dispose?.();
          entry.program.material.dispose();
        }
      });
    }
  }

  private releaseGeometry_({ mesh, shape }: Entry): void {
    const shared = shape && this.shapes_.get(shape);

    if (shared && --shared.users > 0) {
      return;
    }
    if (shape) {
      this.shapes_.delete(shape);
    }
    // Other shapes can use the same indices.
    mesh.geometry.setIndex(null);
    mesh.geometry.dispose();
  }

  /** Frees the shader of a family. Remove its parts first. */
  removeFamily(family: object): void {
    const program = this.families_.get(family);

    this.families_.delete(family);
    this.free_(() => {
      program?.params.dispose();
      program?.look.dispose?.();
      program?.material.dispose();
    });
  }

  /**
   * Waits while a shader is being prepared. three.js would wait forever for a shader that is deleted before it is
   * ready (WebGL2), and no other part would get one.
   */
  private free_(release: () => void): void {
    if (this.isCompiling_) {
      this.releases_.push(release);
    } else {
      release();
    }
  }

  /** Draws the collected parts. Call it before the engine draws something that belongs on top of them. */
  flush(): void {
    if (!this.view_ || this.scene.children.length === 0) {
      return;
    }
    try {
      this.host_.render(this.scene, this.view_);
    } finally {
      this.scene.clear();
    }
  }

  finish(): void {
    try {
      this.flush();
    } finally {
      this.view_ = null;
    }
  }

  private loadLook_(kind: string): void {
    if (this.loading_.has(kind)) {
      return;
    }
    const load = getSceneryLookLoader(kind);

    if (!load) {
      throw new Error(`Unknown kind of scenery: ${kind}`);
    }
    // A kind that fails to load stays in the set, so the engine keeps drawing it.
    this.loading_.add(kind);
    load().then(
      (maker) => this.looks_.set(kind, maker),
      (error: unknown) => {
        this.failedLooks_.add(kind);
        errorManagerInstance.debug(`Could not load the three.js code of the scenery "${kind}": ${error}`);
      }
    );
  }

  private warmUp_({ mesh, program }: Entry, place: Place, view: ThreeView): void {
    if (this.isCompiling_ || program.hasFailed) {
      return;
    }
    this.isCompiling_ = true;
    this.host_
      .compile(mesh, view)
      .then(
        () => {
          program.ready.add(place);
        },
        (error: unknown) => {
          program.hasFailed = true;
          errorManagerInstance.debug(`three.js could not prepare the shader of a part of the scenery: ${error}`);
        }
      )
      .finally(() => {
        this.isCompiling_ = false;
        this.releases_.splice(0).forEach((release) => release());
      });
  }

  private create_(part: SceneryPart): Entry {
    const program = this.programOf_(part);
    const geometry = part.shape ? this.geometryOf_(part.shape) : program.look.geometry;

    return { mesh: prepare(new THREE.Mesh(geometry, program.material)), shape: part.shape, program };
  }

  private programOf_(part: SceneryPart): Program {
    const shared = part.family && this.families_.get(part.family);

    if (shared) {
      return shared;
    }
    const isShared = part.family !== undefined;
    const params = new SceneryParams(part, {
      isWebGpu: this.host_.isWebGpu,
      isShared,
      pictureSize: this.pictureSize_ as unknown as Vec2,
      effect: this.host_.effects?.get(part.effectOwner ?? part.owner),
      cloudPattern: this.cloudPattern_,
    });
    const look = this.looks_.get(part.kind)!(params, part.options ?? {}, SCENERY_TOOLS);
    const program: Program = { material: this.materialOf_(look), look, params, ready: new Set(), hasFailed: false, isShared };

    if (part.family) {
      this.families_.set(part.family, program);
    }

    return program;
  }

  private materialOf_({
    blend,
    boost,
    color,
    clip,
    depth,
    depthPull,
    isAlphaKept = false,
    isDepthTested = true,
    isDepthWritten = false,
    isPainted = false,
  }: SceneryLook): THREE.NodeMaterial {
    const material = new THREE.NodeMaterial();

    // Also for solid parts: three.js then keeps the order in which the parts were added.
    material.transparent = true;
    material.side = THREE.DoubleSide;
    material.forceSinglePass = true;
    material.depthTest = isDepthTested;
    material.depthWrite = isDepthWritten;
    material.depthFunc = THREE.LessEqualDepth;
    if (blend === 'solid' && !isAlphaKept) {
      material.blending = THREE.NoBlending;
    } else {
      material.blending = THREE.CustomBlending;
      [material.blendSrc, material.blendDst] = BLEND_FACTORS[blend];
      if (isAlphaKept) {
        material.blendSrcAlpha = THREE.ZeroFactor;
        material.blendDstAlpha = THREE.OneFactor;
      } else if (blend === 'alpha') {
        material.blendSrcAlpha = THREE.OneFactor;
        material.blendDstAlpha = THREE.ZeroFactor;
      }
    }
    if (clip) {
      material.vertexNode = clip;
    }
    if (blend === 'sky') {
      // Both Milky Way sources arrive at 20% intensity. Lift faint dust while
      // keeping RGB below 0.5, where the sky blend x * (1 - x) peaks.
      const light = color.rgb.mul(16);
      const boosted = light.div(light.mul(2).add(1));
      // The blend brightens midtones, so a boost of 0.45 gives roughly half the visible lift.
      material.fragmentNode = vec4(mix(color.rgb, boosted, clamp(boost ?? float(0.45), 0, 1)), color.a);
    } else {
      material.fragmentNode = color;
    }
    if (isPainted) {
      material.depthTest = false;

      return material; // WebGPU refuses a shader with a depth when the picture has none
    }
    const usual = depth ?? this.host_.depth.logDepth({ clip });

    material.depthNode = depthPull ? usual.sub(depthPull) : usual;

    return material;
  }

  private geometryOf_(shape: SceneryShape): THREE.BufferGeometry {
    let shared = this.shapes_.get(shape);

    if (!shared) {
      const vertices = new THREE.InterleavedBuffer(shape.vertices, SCENERY_VERTEX_FLOATS);

      const geometry = new THREE.BufferGeometry();

      geometry.setAttribute('position', new THREE.InterleavedBufferAttribute(vertices, 3, 0));
      geometry.setAttribute('normal', new THREE.InterleavedBufferAttribute(vertices, 3, 3));
      geometry.setAttribute('uv', new THREE.InterleavedBufferAttribute(vertices, 2, 6));
      geometry.setIndex(this.indicesOf_(shape.indices));
      shared = { geometry, users: 0 };
      this.shapes_.set(shape, shared);
    }
    shared.users++;

    return shared.geometry;
  }

  private indicesOf_(numbers: SceneryShape['indices']): THREE.BufferAttribute {
    let indices = this.indices_.get(numbers);

    if (!indices) {
      indices = new THREE.BufferAttribute(numbers, 1);
      this.indices_.set(numbers, indices);
    }

    return indices;
  }

  private update_({ mesh, program }: Entry, part: SceneryPart): void {
    const { elements } = mesh.matrixWorld;

    if (part.values.cloudHoles0 && this.cloudPattern_.isStale(part.values)) {
      this.host_.use('Cloud pattern', () => this.cloudPattern_.draw(this.host_.renderer, part.values));
    }
    mesh.matrixWorld.fromArray((part.matrix ?? NO_MATRIX.elements) as number[]);
    for (let axis = 0; axis < 3; axis++) {
      elements[12 + axis] += part.offset?.[axis] ?? 0;
    }
    if (program.isShared) {
      // The numbers are read when the mesh is drawn, so they must not change before that.
      carry(mesh, part);
    } else {
      program.params.update(part);
    }
  }
}
