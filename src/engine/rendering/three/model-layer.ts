import { settingsManager } from '@app/engine/core/engine-settings';
import { errorManagerInstance } from '@app/engine/utils/errorManager';
import { mat3, mat4, vec3 } from 'gl-matrix';
import * as THREE from 'three/webgpu';
import { GLB_VERTEX_FLOATS, GLB_VERTEX_LAYOUT, hasModelGeometry } from '../mesh/mesh-layout';
import { AMBIENT_DIRECTIONS, AMBIENT_GRID, ambientDirection, axesAround, DIRECTIONS_PER_FRAME, SHADOW_SIZES, SUN_MOVED_COS } from '../mesh/mesh-shadow';
import { cellsPerUv, featureSize, mapFlags } from '../mesh/pbr-bindings';
import { SurfaceClass } from '../mesh/surface-class';
import type { MeshModel } from '../mesh-manager';
import type { DepthNodes } from './depth-nodes';
import type { EffectLayer } from './effect-layer';
import { registerThreeEffect } from './effects';
import type { ModelShadowInput, ModelShadows } from './fx/model-shadows/model-shadows';
import { prepare } from './line-batches';
import { EARTH_LIGHT_SCALE, type ModelMaterialData, ModelMaterials } from './model-materials';
import type { ModelFrame, ModelPass } from './model-types';
import type { ThreeView } from './three-host';

const SHADOW_EFFECT = 'model-shadows';
const SHADOW_STAGE = 'mesh';

registerThreeEffect<ModelShadowInput>(SHADOW_EFFECT, async () => (await import('./fx/model-shadows/model-shadows')).createModelShadows);

/** The parts of the host that this layer needs. */
export interface ModelHost {
  readonly isWebGpu: boolean;
  readonly depth: DepthNodes;
  render(scene: THREE.Scene, view: ThreeView): void;
  /** Prepares the shaders of an object without stopping the frame. */
  compile(object: THREE.Object3D, view: ThreeView): Promise<void>;
}

interface ShadowedModelHost extends ModelHost {
  /** Draws the shadow pictures */
  readonly effects: Pick<EffectLayer, 'run' | 'get' | 'remove' | 'hasFailed'>;
}

/** Read by the shaders, out of what a vertex may hold */
const ATTRIBUTES = ['position', 'normal', 'diffuse', 'uv', 'ambient', 'specular'];

/** Stands in for a map that a material does not have, and for the flags. It is never seen. */
const NO_TEXTURE = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1);

// With "nearest", three.js builds a shader that never smooths the real picture that comes later.
NO_TEXTURE.minFilter = THREE.LinearFilter;
NO_TEXTURE.magFilter = THREE.LinearFilter;
NO_TEXTURE.needsUpdate = true;

/**
 * Stands in for a map that a part of a model does not have. three.js builds a shader for each way of reading a texture,
 * so this one is read as the maps are: a model then needs one shader, not one for each set of maps its parts have.
 */
const NO_MAP = NO_TEXTURE.clone();

NO_MAP.minFilter = THREE.LinearMipmapLinearFilter;
NO_MAP.wrapS = THREE.RepeatWrapping;
NO_MAP.wrapT = THREE.RepeatWrapping;
NO_MAP.needsUpdate = true;

const AMBIENT_VIEWS = Array.from({ length: AMBIENT_DIRECTIONS }, (_, i) => axesAround(ambientDirection(i)));
const NO_CENTER = [0, 0, 0];

/** The parts of a model. A model without PBR materials is one part. */
const groupsOf = ({ pbr, geometry }: MeshModel) => pbr?.groups ?? [{ start: 0, count: geometry!.indices.length, material: null }];

/**
 * An invisible model with the kinds of parts that models have. three.js forgets a shader when nothing uses it any more,
 * so this one is never freed: the models after it find their shaders ready.
 */
const STAND_IN = {
  name: 'stand-in',
  layout: GLB_VERTEX_LAYOUT,
  geometry: { vertices: new Float32Array(3 * GLB_VERTEX_FLOATS), indices: new Uint32Array(6) },
  pbr: {
    groups: [false, true].map((doubleSided, i) => ({
      start: 3 * i,
      count: 3,
      material: { maps: [-1, -1, -1, -1], metallic: 0, roughness: 1, normalScale: 1, occlusionStrength: 1, doubleSided },
    })),
    textures: [],
  },
} as unknown as MeshModel;

type Mesh = THREE.Mesh<THREE.BufferGeometry, THREE.NodeMaterial[]>;

/** Draws the selected satellite model. The model owns its native textures. */
export class ModelLayer {
  readonly scene = new THREE.Scene();
  /** The same parts, writing only their depth */
  private readonly depthScene_ = new THREE.Scene();

  private readonly rotation_ = mat3.create();
  private readonly toView_ = mat3.create();
  private readonly scratch_ = vec3.create();
  private materials_: ModelMaterials | null = null;
  private model_: MeshModel | null = null;
  private mesh_: Mesh | null = null;
  private depthMesh_: Mesh | null = null;
  private readonly depthMaterials_ = new Map<THREE.Side, THREE.NodeMaterial>();
  /** Passes whose shaders are ready, or cannot be, for this model */
  private readonly passes_ = new Map<ModelPass, 'ready' | 'failed'>();
  /** Settles when three.js is done with the shader it is preparing. Null while it prepares none. */
  private compiling_: Promise<void> | null = null;
  /** WebGL2: kinds of parts whose shader is ready for a pass. All models share these. */
  private readonly warm_ = new Set<string>();
  /** Passes that {@link prepareAhead} is done with */
  private readonly ahead_ = new Set<ModelPass>();

  constructor(private readonly host_: ShadowedModelHost) {
    for (const scene of [this.scene, this.depthScene_]) {
      scene.matrixAutoUpdate = false;
      scene.matrixWorldAutoUpdate = false;
    }
  }

  /**
   * Returns true only when the pass was submitted.
   * A 'depth' pass only repeats a model that was drawn before.
   */
  draw(frame: ModelFrame, view: ThreeView, pass: ModelPass = 'canvas'): boolean {
    const { model } = frame;

    if (!hasModelGeometry(model) || (model === this.model_ && this.passes_.get(pass) === 'failed')) {
      return false;
    }
    const shadows = pass === 'depth' ? (this.host_.effects.get(this) as ModelShadows | null) : this.drawShadows_(frame);

    if ((!shadows && !this.host_.effects.hasFailed(SHADOW_EFFECT, this)) || (pass === 'depth' && model !== this.model_)) {
      return false;
    }
    // A failed effect should leave the satellite visible. Depth and color textures
    // need different shader bindings, so rebuild the materials on a mode change.
    if (this.materials_ && (this.materials_.sunPicture.value === NO_TEXTURE) !== !shadows) {
      this.dispose_();
      this.materials_ = null;
      this.ahead_.clear();
    }
    this.materials_ ??= new ModelMaterials(this.host_.depth, this.host_.isWebGpu, { ...this.pictures_(frame, shadows), flag: NO_TEXTURE });
    if (model !== this.model_) {
      this.setModel_(model);
    }
    this.update_(frame, view, pass, shadows, this.materials_);
    const state = this.passes_.get(pass);

    if (state !== 'ready') {
      if (!state && this.compiling_ === null) {
        this.warmUp_(view, pass);
      }

      return false;
    }
    this.host_.render(pass === 'depth' ? this.depthScene_ : this.scene, view);

    return true;
  }

  /** Prepares the shaders of a pass while there is no model to draw. Call it for each picture; it returns at once when done. */
  prepareAhead(frame: Pick<ModelFrame, 'earthshine' | 'shadowQuality' | 'detail' | 'hasDetail'>, view: ThreeView, pass: ModelPass): void {
    if (this.ahead_.has(pass) || (this.model_ && this.model_ !== STAND_IN)) {
      return;
    }
    if (this.passes_.has(pass)) {
      this.ahead_.add(pass);

      return;
    }
    const up = [0, 0, 1];

    this.draw({ ...frame, model: STAND_IN, matrix: mat4.create(), normalMatrix: mat3.create(), sun: up, inSun: 1, earthModel: up, sunModel: up, flag: null }, view, pass);
  }

  /** The depth pictures for the shadows, up to date. Null until the effect can draw them. */
  private drawShadows_({ model, shadowQuality, sunModel }: ModelFrame): ModelShadows | null {
    const radius = model.bounds?.radius ?? 0;
    const sizes = shadowQuality === 'off' || radius <= 0 ? { sun: 1, tile: 1 } : SHADOW_SIZES[shadowQuality];
    const { stride, attributeMap } = model.layout!;
    const input: ModelShadowInput = {
      vertices: model.geometry!.vertices!,
      stride: stride / Float32Array.BYTES_PER_ELEMENT,
      offset: attributeMap.position.offset / Float32Array.BYTES_PER_ELEMENT,
      indices: model.geometry!.indices,
      center: model.bounds?.center ?? NO_CENTER,
      radius,
      light: sunModel ? axesAround(sunModel) : null,
      directions: AMBIENT_VIEWS,
      columns: AMBIENT_GRID[0],
      directionsPerFrame: DIRECTIONS_PER_FRAME,
      lightSize: sizes.sun,
      tileSize: sizes.tile,
      movedCos: SUN_MOVED_COS,
    };
    const { effects } = this.host_;
    const effect = effects.get(this) as ModelShadows | null;

    effect?.update(input);
    if ((!effect || effect.isDue) && !effects.run(SHADOW_EFFECT, this, input, SHADOW_STAGE)) {
      return null;
    }

    return effects.get(this) as ModelShadows | null;
  }

  /**
   * On WebGPU three.js may prepare a whole model over several frames. On WebGL2 it would then change the state of the
   * context between our draws, so there it gets one part per call, which it finishes within the frame.
   */
  private warmUp_(view: ThreeView, pass: ModelPass): void {
    const mesh = pass === 'depth' ? this.depthMesh_! : this.mesh_!;
    const kind = (material: THREE.NodeMaterial) => `${pass}|${material.side}|${material.fragmentNode!.id}`;
    const next = this.host_.isWebGpu ? undefined : mesh.material.find((material) => !this.warm_.has(kind(material)));

    if (!this.host_.isWebGpu && !next) {
      this.passes_.set(pass, 'ready');

      return;
    }
    const target = next ? prepare(new THREE.Mesh(mesh.geometry, next)) : mesh;
    const activeMesh = this.mesh_;

    target.matrixWorld.copy(mesh.matrixWorld);
    this.compiling_ = this.host_.compile(target, view).then(
      () => {
        this.compiling_ = null;
        if (this.mesh_ !== activeMesh) {
          return;
        }
        if (next) {
          this.warm_.add(kind(next));
        } else {
          this.passes_.set(pass, 'ready');
        }
      },
      (error: unknown) => {
        this.compiling_ = null;
        if (this.mesh_ === activeMesh) {
          this.passes_.set(pass, 'failed');
          if (![...this.passes_.values()].includes('ready')) {
            // No remaining pass needs the shadow maps.
            this.host_.effects.remove(this);
          }
        }
        errorManagerInstance.debug(`three.js could not prepare the satellite model shader: ${error}`);
      }
    );
  }

  private pictures_({ detail }: ModelFrame, shadows: ModelShadows | null) {
    return { sun: shadows?.lightPicture ?? NO_TEXTURE, ambient: shadows?.ambientPicture ?? NO_TEXTURE, detail: detail };
  }

  private setModel_(model: MeshModel): void {
    this.dispose_();
    this.model_ = model;
    const vertices = new THREE.InterleavedBuffer(model.geometry!.vertices!, model.layout!.stride / Float32Array.BYTES_PER_ELEMENT);
    const geometry = new THREE.BufferGeometry();

    for (const name of ATTRIBUTES) {
      const { size, offset } = model.layout!.attributeMap[name];

      geometry.setAttribute(name, new THREE.InterleavedBufferAttribute(vertices, size, offset / Float32Array.BYTES_PER_ELEMENT));
    }
    geometry.setIndex(new THREE.BufferAttribute(model.geometry!.indices, 1));
    const materials = groupsOf(model).map(({ start, count }, i) => {
      geometry.addGroup(start, count, i);

      return this.createMaterial_(model, i);
    });

    this.mesh_ = prepare(new THREE.Mesh(geometry, materials as THREE.NodeMaterial[]));
    this.depthMesh_ = prepare(
      new THREE.Mesh(
        geometry,
        materials.map(({ side }) => this.depthMaterial_(side))
      )
    );
    this.scene.add(this.mesh_);
    this.depthScene_.add(this.depthMesh_);
  }

  private depthMaterial_(side: THREE.Side): THREE.NodeMaterial {
    const material = this.depthMaterials_.get(side) ?? this.materials_!.createDepth(side);

    this.depthMaterials_.set(side, material);

    return material;
  }

  private createMaterial_(model: MeshModel, index: number): THREE.NodeMaterial {
    const material = groupsOf(model)[index].material;

    if (!material) {
      // The engine's shader draws both sides of these.
      return this.materials_!.create(null, [], true);
    }
    const { textures } = model.pbr!;
    const feature = featureSize(model.bounds?.radius ?? 0);
    const data: ModelMaterialData = {
      factors: new THREE.Vector4(material.metallic, material.roughness, material.normalScale, material.occlusionStrength),
      maps: new THREE.Vector4(...mapFlags(material)),
      surface: new THREE.Vector4(material.surface ?? SurfaceClass.PLAIN, feature, cellsPerUv(material, feature), 0),
    };

    return this.materials_!.create(
      data,
      material.maps.map((map) => (map >= 0 ? textures[map] : NO_MAP)),
      material.doubleSided
    );
  }

  private update_(frame: ModelFrame, view: ThreeView, pass: ModelPass, shadows: ModelShadows | null, materials: ModelMaterials): void {
    const { earthshine, flag, model, shadowQuality } = frame;
    const u = materials.uniforms;
    const pictures = this.pictures_(frame, shadows);
    const toView = mat3.fromMat4(this.rotation_, view.view);
    const direction = (v: ArrayLike<number>) => vec3.transformMat3(this.scratch_, v as vec3, toView) as unknown as [number, number, number];

    for (const mesh of [this.mesh_!, this.depthMesh_!]) {
      mesh.matrixWorld.fromArray(frame.matrix as unknown as number[]);
    }
    materials.sunPicture.value = pictures.sun;
    materials.ambientPicture.value = pictures.ambient;
    materials.detail.value = pictures.detail;
    for (const material of this.mesh_!.material) {
      const { surface } = material.userData as Partial<ModelMaterialData>;

      if (surface) {
        surface.w = frame.hasDetail ? 1 : 0;
      }
    }

    u.normalToView.value.fromArray(mat3.multiply(this.toView_, toView, frame.normalMatrix) as unknown as number[]);
    u.viewToWorld.value.fromArray(mat3.transpose(this.toView_, toView) as unknown as number[]);
    u.sun.value.fromArray(direction(frame.sun)).normalize();
    u.inSun.value = Math.min(1, Math.max(0, frame.inSun));
    u.lightFloor.value = Math.min(1, Math.max(0, settingsManager.meshLightFloor));
    const earth = u.earth.value.fromArray(direction(earthshine.direction));

    earth.divideScalar(Math.max(earth.length(), 0.0001));
    u.earthLight.value.fromArray(earthshine.color as unknown as number[]).multiplyScalar(earthshine.strength * EARTH_LIGHT_SCALE);
    u.earthDisk.value = earthshine.disk ?? 0;
    u.earthGain.value = earthshine.gain ?? 1;
    u.isSceneReferred.value = pass === 'scenery' ? 1 : 0;

    u.isFlagOn.value = flag ? 1 : 0;
    materials.flag.value = flag?.atlas ?? NO_TEXTURE;
    if (flag) {
      u.flagCell.value.fromArray(flag.cell as number[]);
      u.flagCenter.value.fromArray(flag.center as number[]);
      u.flagDirection.value.fromArray(flag.direction as number[]);
      u.flagRight.value.fromArray(flag.right as number[]);
      u.flagUp.value.fromArray(flag.up as number[]);
      u.flagHalfSize.value = flag.halfSize;
      u.flagAlpha.value = flag.alpha;
    }

    const s = materials.shadows.uniforms;
    s.isSunOn.value = shadows?.hasLight ? 1 : 0;
    s.isAmbientOn.value = shadows?.hasAmbient ? 1 : 0;
    if (!shadows) {
      return;
    }
    const radius = model.bounds?.radius ?? 0;
    const axes = shadows.lightAxes;
    const sizes = shadowQuality === 'off' || radius <= 0 ? { sun: 1, tile: 1 } : SHADOW_SIZES[shadowQuality];

    s.center.value.fromArray((model.bounds?.center ?? NO_CENTER) as number[]);
    s.scale.value = radius > 0 ? 1 / radius : 1;
    s.x.value.fromArray(axes.x as number[]);
    s.y.value.fromArray(axes.y as number[]);
    s.z.value.fromArray(axes.z as number[]);
    s.earth.value.fromArray(frame.earthModel as unknown as number[]);
    s.size.value.set(sizes.sun, sizes.tile);
  }

  private dispose_(): void {
    const mesh = this.mesh_;

    if (mesh) {
      this.scene.remove(mesh);
      this.depthScene_.remove(this.depthMesh_!);
    }
    if (mesh && this.model_ !== STAND_IN) {
      const free = () => {
        mesh.geometry.dispose();
        // The depth materials stay: all models share them.
        mesh.material.forEach((material) => {
          material.dispose();
        });
      };

      // On WebGL2 three.js would wait forever for a shader that is deleted before it is ready.
      if (this.compiling_ !== null) {
        this.compiling_.then(free);
      } else {
        free();
      }
    }
    this.mesh_ = null;
    this.depthMesh_ = null;
    this.model_ = null;
    this.passes_.clear();
  }
}
