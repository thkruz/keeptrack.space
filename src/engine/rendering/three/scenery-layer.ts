import { errorManagerInstance } from '@app/engine/utils/errorManager';
import { uniform } from 'three/tsl';
import * as THREE from 'three/webgpu';
import { prepare } from './line-batches';
import type { ModelHost } from './model-layer';
import { EngineTextures } from './model-textures';
import { getSceneryLookLoader } from './scenery';
import { SCENERY_LOOKS, type SceneryBlend, type SceneryLook, type SceneryLookMaker } from './scenery-looks';
import { SceneryParams, type Vec2 } from './scenery-params';
import { SCENERY_VERTEX_FLOATS, type SceneryPart, type SceneryShape } from './scenery-types';
import type { PaneRect, ThreeView } from './three-host';

const NO_MATRIX = new THREE.Matrix4();

/** The factors of the engine's `gl.blendFunc` for the same part */
const BLEND_FACTORS: Record<Exclude<SceneryBlend, 'solid'>, [THREE.BlendingSrcFactor, THREE.BlendingDstFactor]> = {
  mixed: [THREE.SrcAlphaFactor, THREE.OneMinusSrcAlphaFactor],
  covered: [THREE.OneFactor, THREE.OneMinusSrcAlphaFactor],
  sky: [THREE.OneMinusSrcColorFactor, THREE.OneMinusSrcColorFactor],
  added: [THREE.SrcAlphaFactor, THREE.OneFactor],
  veil: [THREE.OneFactor, THREE.SrcAlphaFactor],
  glow: [THREE.OneFactor, THREE.OneMinusSrcColorFactor],
  tint: [THREE.DstColorFactor, THREE.SrcColorFactor],
};

interface SceneryHost extends ModelHost {
  readonly canvasRect: Pick<PaneRect, 'width' | 'height'>;
}

/** The canvas and the engine's scenery picture need shaders of their own: another format and sample count. */
type Place = 'canvas' | 'target';

interface Entry {
  mesh: THREE.Mesh;
  params: SceneryParams;
  ready: Set<Place>;
  hasFailed: boolean;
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

  private readonly looks_ = new Map<string, SceneryLookMaker>(Object.entries(SCENERY_LOOKS));
  private readonly textures_: EngineTextures;
  private readonly entries_ = new WeakMap<object, Entry>();
  private readonly shapes_ = new WeakMap<SceneryShape, THREE.BufferGeometry>();
  private readonly pictureSize_ = uniform(new THREE.Vector2(1, 1));
  private readonly loading_ = new Set<string>();
  private view_: ThreeView | null = null;
  /** One at a time. On WebGL2 three.js would otherwise change the state of the context between our draws. */
  private isCompiling_ = false;

  constructor(private readonly host_: SceneryHost) {
    this.textures_ = new EngineTextures(host_.isWebGpu);
    this.scene.matrixAutoUpdate = false;
    this.scene.matrixWorldAutoUpdate = false;
  }

  begin(view: ThreeView): void {
    this.scene.clear();
    this.view_ = view;
    const { width, height } = view.target ?? view.pane ?? this.host_.canvasRect;

    this.pictureSize_.value.set(width, height);
  }

  /** False when the caller must draw the part itself. */
  add(part: SceneryPart): boolean {
    const view = this.view_;

    if (!view) {
      return false;
    }
    let entry = this.entries_.get(part.owner);

    if (!entry && !this.looks_.has(part.kind)) {
      this.flush();
      this.loadLook_(part.kind);

      return false;
    }
    if (!entry) {
      entry = this.create_(part);
      this.entries_.set(part.owner, entry);
    }
    const place: Place = view.target ? 'target' : 'canvas';

    if (!entry.hasFailed) {
      this.update_(entry, part);
    }
    if (entry.hasFailed || !entry.ready.has(place)) {
      this.flush();
      this.warmUp_(entry, place, view);

      return false;
    }
    entry.params.sendCopies(part);
    entry.mesh.renderOrder = this.scene.children.length;
    this.scene.add(entry.mesh);

    return true;
  }

  /** Frees the shader and vertices of a part that will not come back. */
  remove(owner: object): void {
    const entry = this.entries_.get(owner);

    if (entry) {
      this.scene.remove(entry.mesh);
      entry.mesh.geometry.dispose();
      (entry.mesh.material as THREE.Material).dispose();
      this.entries_.delete(owner);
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
      (error: unknown) => errorManagerInstance.debug(`Could not load the three.js code of the scenery "${kind}": ${error}`)
    );
  }

  private warmUp_(entry: Entry, place: Place, view: ThreeView): void {
    if (this.isCompiling_ || entry.hasFailed) {
      return;
    }
    this.isCompiling_ = true;
    this.host_
      .compile(entry.mesh, view)
      .then(
        () => {
          entry.ready.add(place);
        },
        (error: unknown) => {
          entry.hasFailed = true;
          errorManagerInstance.debug(`three.js could not prepare the shader of a part of the scenery: ${error}`);
        }
      )
      .finally(() => {
        this.isCompiling_ = false;
      });
  }

  private create_(part: SceneryPart): Entry {
    const params = new SceneryParams(part, this.textures_, { isWebGpu: this.host_.isWebGpu, pictureSize: this.pictureSize_ as unknown as Vec2 });
    const look = this.looks_.get(part.kind)!(params, part.options ?? {});
    const geometry = part.shape ? this.geometryOf_(part.shape) : look.geometry;
    const mesh = prepare(new THREE.Mesh(geometry, this.materialOf_(look)));

    return { mesh, params, ready: new Set(), hasFailed: false };
  }

  private materialOf_({ blend, color, clip, depth, isAlphaKept = false, isDepthTested = true, isDepthWritten = false }: SceneryLook): THREE.NodeMaterial {
    const material = new THREE.NodeMaterial();

    // Also for solid parts: three.js then keeps the order in which the parts were added.
    material.transparent = true;
    material.side = THREE.DoubleSide;
    material.forceSinglePass = true;
    material.depthTest = isDepthTested;
    material.depthWrite = isDepthWritten;
    material.depthFunc = THREE.LessEqualDepth;
    if (blend === 'solid') {
      material.blending = THREE.NoBlending;
    } else {
      material.blending = THREE.CustomBlending;
      [material.blendSrc, material.blendDst] = BLEND_FACTORS[blend];
      if (isAlphaKept) {
        material.blendSrcAlpha = THREE.ZeroFactor;
        material.blendDstAlpha = THREE.OneFactor;
      }
    }
    if (clip) {
      material.vertexNode = clip;
    }
    material.fragmentNode = color;
    material.depthNode = depth ?? this.host_.depth.logDepth({ clip });

    return material;
  }

  private geometryOf_(shape: SceneryShape): THREE.BufferGeometry {
    let geometry = this.shapes_.get(shape);

    if (!geometry) {
      const vertices = new THREE.InterleavedBuffer(shape.vertices, SCENERY_VERTEX_FLOATS);

      geometry = new THREE.BufferGeometry();
      geometry.setAttribute('position', new THREE.InterleavedBufferAttribute(vertices, 3, 0));
      geometry.setAttribute('normal', new THREE.InterleavedBufferAttribute(vertices, 3, 3));
      geometry.setAttribute('uv', new THREE.InterleavedBufferAttribute(vertices, 2, 6));
      geometry.setIndex(new THREE.BufferAttribute(shape.indices, 1));
      this.shapes_.set(shape, geometry);
    }

    return geometry;
  }

  private update_({ mesh, params }: Entry, part: SceneryPart): void {
    const { elements } = mesh.matrixWorld;

    mesh.matrixWorld.fromArray((part.matrix ?? NO_MATRIX.elements) as number[]);
    for (let axis = 0; axis < 3; axis++) {
      elements[12 + axis] += part.offset?.[axis] ?? 0;
    }
    params.update(part);
  }
}
