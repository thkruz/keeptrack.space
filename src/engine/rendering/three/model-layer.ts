import { errorManagerInstance } from '@app/engine/utils/errorManager';
import { mat3, vec3 } from 'gl-matrix';
import * as THREE from 'three/webgpu';
import { GLB_VERTEX_FLOATS, GLB_VERTEX_LAYOUT } from '../mesh/mesh-layout';
import { cellsPerUv, featureSize, mapFlags } from '../mesh/pbr-bindings';
import { SurfaceClass } from '../mesh/surface-class';
import type { MeshModel } from '../mesh-manager';
import type { DepthNodes } from './depth-nodes';
import { prepare } from './line-batches';
import { EARTH_LIGHT_SCALE, type ModelMaterial, type ModelMaterialData, ModelMaterials } from './model-materials';
import { EngineTextures } from './model-textures';
import type { ModelFrame } from './model-types';
import type { ThreeView } from './three-host';

/** The parts of the host that this layer needs. */
export interface ModelHost {
  readonly isWebGpu: boolean;
  readonly depth: DepthNodes;
  render(scene: THREE.Scene, view: ThreeView): void;
  /** Prepares the shaders of an object without stopping the frame. */
  compile(object: THREE.Object3D, view: ThreeView): Promise<void>;
}

/** Read by the shader, out of all that a vertex holds */
const ATTRIBUTES = ['position', 'normal', 'diffuse', 'uv'];

/** Stands in for a map that a material does not have. It is never read. */
const NO_TEXTURE = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1);

// With "nearest", three.js builds a shader that never smooths the real picture that comes later.
NO_TEXTURE.minFilter = THREE.LinearFilter;
NO_TEXTURE.magFilter = THREE.LinearFilter;
NO_TEXTURE.needsUpdate = true;

/** OBJ models have no materials of this kind. */
const isSupported = ({ pbr, geometry }: MeshModel): boolean => Boolean(geometry?.vertices && pbr?.groups.every(({ material }) => material !== null));

/** Draws the selected satellite model. The engine's textures and shadow pictures are shared, not copied. */
export class ModelLayer {
  readonly scene = new THREE.Scene();

  private readonly textures_: EngineTextures;
  private readonly rotation_ = mat3.create();
  private readonly toView_ = mat3.create();
  private readonly scratch_ = vec3.create();
  private materials_: ModelMaterials | null = null;
  private model_: MeshModel | null = null;
  private mesh_: THREE.Mesh<THREE.BufferGeometry, ModelMaterial[]> | null = null;
  private state_: 'cold' | 'compiling' | 'ready' | 'failed' = 'cold';
  /** Settles when three.js is done with the shader it is preparing */
  private compiling_: Promise<void> = Promise.resolve();
  /** WebGL2: sides whose shader is ready. All models share these. */
  private readonly warmSides_ = new Set<THREE.Side>();

  constructor(private readonly host_: ModelHost) {
    this.textures_ = new EngineTextures(host_.isWebGpu);
    this.scene.matrixAutoUpdate = false;
    this.scene.matrixWorldAutoUpdate = false;
  }

  /** False when the caller must draw the model itself: OBJ models, and until the shaders are ready. */
  draw(frame: ModelFrame, view: ThreeView): boolean {
    const { model } = frame;

    if (this.state_ === 'failed' || this.state_ === 'compiling' || !isSupported(model)) {
      return false;
    }
    this.materials_ ??= new ModelMaterials(this.host_.depth, this.host_.isWebGpu, this.pictures_(frame));
    if (model !== this.model_) {
      this.setModel_(model);
    }
    this.update_(frame, view, this.materials_);
    if (this.state_ === 'cold') {
      this.warmUp_(view);

      return false;
    }
    this.host_.render(this.scene, view);

    return true;
  }

  /**
   * On WebGPU three.js may prepare a whole model over several frames. On WebGL2 it would then change the state of the
   * context between our draws, so there it gets one part per call, which it finishes within the frame.
   */
  private warmUp_(view: ThreeView): void {
    const mesh = this.mesh_!;
    const next = this.host_.isWebGpu ? undefined : mesh.material.find(({ side }) => !this.warmSides_.has(side));

    if (!this.host_.isWebGpu && !next) {
      this.state_ = 'ready';

      return;
    }
    const target = next ? prepare(new THREE.Mesh(mesh.geometry, next)) : mesh;

    target.matrixWorld.copy(mesh.matrixWorld);
    this.state_ = 'compiling';
    this.compiling_ = this.host_.compile(target, view).then(
      () => {
        if (this.mesh_ !== mesh) {
          return;
        }
        if (next) {
          this.warmSides_.add(next.side);
        }
        this.state_ = next ? 'cold' : 'ready';
      },
      (error: unknown) => {
        if (this.mesh_ === mesh) {
          this.state_ = 'failed';
        }
        errorManagerInstance.debug(`three.js could not prepare the satellite model shader: ${error}`);
      }
    );
  }

  private pictures_({ shadow, detail }: ModelFrame) {
    return {
      sun: this.textures_.get(shadow.sun, 'depth'),
      ambient: this.textures_.get(shadow.ambient, 'depth'),
      detail: this.textures_.get(detail, 'layers'),
    };
  }

  private setModel_(model: MeshModel): void {
    this.dispose_();
    this.model_ = model;
    this.state_ = 'cold';
    const vertices = new THREE.InterleavedBuffer(model.geometry!.vertices!, GLB_VERTEX_FLOATS);
    const geometry = new THREE.BufferGeometry();

    for (const name of ATTRIBUTES) {
      const { size, offset } = GLB_VERTEX_LAYOUT.attributeMap[name];

      geometry.setAttribute(name, new THREE.InterleavedBufferAttribute(vertices, size, offset / Float32Array.BYTES_PER_ELEMENT));
    }
    geometry.setIndex(new THREE.BufferAttribute(model.geometry!.indices!, 1));
    const materials = model.pbr!.groups.map(({ start, count }, i) => {
      geometry.addGroup(start, count, i);

      return this.createMaterial_(model, i);
    });

    this.mesh_ = prepare(new THREE.Mesh(geometry, materials));
    this.scene.add(this.mesh_);
  }

  private createMaterial_(model: MeshModel, index: number): ModelMaterial {
    const { groups, textures } = model.pbr!;
    const material = groups[index].material!;
    const feature = featureSize(model.bounds?.radius ?? 0);
    const data: ModelMaterialData = {
      factors: new THREE.Vector4(material.metallic, material.roughness, material.normalScale, material.occlusionStrength),
      maps: new THREE.Vector4(...mapFlags(material)),
      surface: new THREE.Vector4(material.surface ?? SurfaceClass.PLAIN, feature, cellsPerUv(material, feature), 0),
    };

    return this.materials_!.create(
      data,
      material.maps.map((map) => (map >= 0 ? this.textures_.get(textures[map]) : NO_TEXTURE)),
      material.doubleSided
    );
  }

  private update_(frame: ModelFrame, view: ThreeView, materials: ModelMaterials): void {
    const { shadow, earthshine } = frame;
    const u = materials.uniforms;
    const pictures = this.pictures_(frame);
    const toView = mat3.fromMat4(this.rotation_, view.view);
    const direction = (v: ArrayLike<number>) => vec3.transformMat3(this.scratch_, v as vec3, toView) as unknown as [number, number, number];

    this.mesh_!.matrixWorld.fromArray(frame.matrix as unknown as number[]);
    materials.sunPicture.value = pictures.sun;
    materials.ambientPicture.value = pictures.ambient;
    materials.detail.value = pictures.detail;
    for (const material of this.mesh_!.material) {
      (material.userData as ModelMaterialData).surface.w = frame.hasDetail ? 1 : 0;
    }

    u.normalToView.value.fromArray(mat3.multiply(this.toView_, toView, frame.normalMatrix) as unknown as number[]);
    u.viewToWorld.value.fromArray(mat3.transpose(this.toView_, toView) as unknown as number[]);
    u.sun.value.fromArray(direction(frame.sun)).normalize();
    u.inSun.value = Math.min(1, Math.max(0, frame.inSun));
    const earth = u.earth.value.fromArray(direction(earthshine.direction));

    earth.divideScalar(Math.max(earth.length(), 0.0001));
    u.earthLight.value.fromArray(earthshine.color as unknown as number[]).multiplyScalar(earthshine.strength * EARTH_LIGHT_SCALE);
    u.earthDisk.value = earthshine.disk ?? 0;
    u.earthGain.value = earthshine.gain ?? 1;

    const s = materials.shadows.uniforms;

    s.isSunOn.value = shadow.hasSun ? 1 : 0;
    s.isAmbientOn.value = shadow.hasAmbient ? 1 : 0;
    s.center.value.fromArray(shadow.center as unknown as number[]);
    s.scale.value = shadow.scale;
    s.x.value.fromArray(shadow.axes.x);
    s.y.value.fromArray(shadow.axes.y);
    s.z.value.fromArray(shadow.axes.z);
    s.earth.value.fromArray(frame.earthModel as unknown as number[]);
    s.size.value.set(shadow.sunSize, shadow.tileSize);
  }

  private dispose_(): void {
    const mesh = this.mesh_;

    if (mesh) {
      this.scene.remove(mesh);
      const free = () => {
        mesh.geometry.dispose();
        mesh.material.forEach((material) => {
          material.dispose();
        });
      };

      // On WebGL2 three.js would wait forever for a shader that is deleted before it is ready.
      if (this.state_ === 'compiling') {
        this.compiling_.then(free);
      } else {
        free();
      }
    }
    this.mesh_ = null;
    this.model_ = null;
  }
}
