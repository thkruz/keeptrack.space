import { settingsManager } from '@app/engine/core/engine-settings';
import { EciArr3 } from '@app/engine/core/interfaces';
import { t7e } from '@app/engine/locales/keys';
import { sunTeme } from '@app/engine/math/sun-teme';
import { MissileObject } from '@app/engine/objects/MissileObject';
import type { OemObject } from '@app/engine/objects/oem-object';
import type { GraphicsDevice } from '@app/engine/rendering/graphics-device';
import { StaticImages } from '@app/engine/rendering/three/static-images';
import { BaseObject, DEG2RAD, Degrees, Kilometers, PayloadStatus, Radians, Satellite, SpaceObjectType, Sun, TemeVec3, Vec3, Vector3D } from '@ootk/src/main';
import { mat3, mat4, vec3 } from 'gl-matrix';
import type { Texture } from 'three/webgpu';
import type { Mesh } from 'webgl-obj-loader';
import { FeatureProviders } from '../core/feature-providers';
import { Scene } from '../core/scene';
import { ServiceLocator } from '../core/service-locator';
import { EventBus } from '../events/event-bus';
import { EventBusEvent } from '../events/event-bus-events';
import { errorManagerInstance } from '../utils/errorManager';
import { modelAwareStandoffKm } from '../utils/transforms';
import { BufferAttribute } from './buffer-attribute';
import type { SunOccluder } from './draw-manager/sun';
import { Material } from './material';
import { computeDecalBasis, type DecalBasis } from './mesh/decal-math';
import { applyEarthPointingAttitude, type OwnWorldOrbiter } from './mesh/earth-pointing-attitude';
import { computeEarthshine, type EarthshineResult } from './mesh/earthshine';
import { GLBLoader } from './mesh/loaders/glb-loader';
import { OBJLoader } from './mesh/loaders/webgl-obj-loader';
import { meshAssetUrls } from './mesh/mesh-assets';
import type { MeshBounds } from './mesh/mesh-bounds';
import { hasModelGeometry, type MeshVertexLayout } from './mesh/mesh-layout';
import { MeshRegistry } from './mesh/mesh-registry';
import { type MeshPass, MeshRenderer } from './mesh/mesh-renderer';
import { isModelHit } from './mesh/model-hit';
import type { PbrGpu } from './mesh/pbr-material';
import type { ThreeView } from './three/three-host';

export interface Geometry {
  /** All values of all vertices in one array, as the model's `layout` describes. */
  vertices?: Float32Array;
  positions: Float32Array;
  normals: Float32Array;
  uvs?: Float32Array;
  indices: Uint16Array | Uint32Array;
  boundingBox?: { min: Vec3; max: Vec3 };
  boundingSphere?: { center: Vec3; radius: number };
  attributes: Record<string, BufferAttribute>;
}

export interface MeshInstance {
  mesh: Mesh;
  modelMatrix: mat4;
  normalMatrix: mat3;
  worldPosition: Vec3;
  rotation: Vec3;
  scale: Vec3;
  visible: boolean;
  castShadow: boolean;
  receiveShadow: boolean;
}

export interface MeshFileOptions {
  obj: string;
  mtl?: string;
  gltf?: string;
  glb?: string;
}
export type MeshModel = {
  id: number;
  name: string;
  mesh?: Mesh;
  geometry?: Geometry;
  material?: Material;
  pbr?: PbrGpu;
  layout?: MeshVertexLayout;
  /** Model-space bounds (km) computed once at load; drives the flag decal size and centre. */
  bounds?: MeshBounds;
};

export interface MeshObject {
  rotation: Vec3<Degrees>;
  id: number;
  position: TemeVec3<Kilometers>;
  sccNum: string;
  inSun: number;
  model: MeshModel;
  isRotationStable: boolean;
  /**
   * Flag decal for this object, resolved once when `id` changes: the atlas rect as
   * (u0, v0, width, height) and whether the object has a flag at all.
   */
  flag?: { objectId: number; enabled: boolean; cell: Float32Array };
}

/** Within this distance the Sun is in the same direction as from Earth, to about 0.4 degrees; farther out each craft gets its own light. */
const EARTH_LIGHT_RADIUS_KM = 1_000_000;

export class MeshManager {
  calculateNadirYaw_: () => Radians;
  currentMeshObject: MeshObject = {
    id: -1,
    position: { x: 0, y: 0, z: 0 } as TemeVec3<Kilometers>,
    sccNum: '',
    inSun: 0,
    model: null as unknown as MeshModel,
    isRotationStable: false,
    rotation: { x: 0, y: 0, z: 0 } as Vec3<Degrees>,
    flag: { objectId: -2, enabled: false, cell: new Float32Array(4) },
  };

  /** Model-space decal basis, rewritten each frame the flag is drawn (no allocation). */
  readonly decalBasis: DecalBasis = { dir: vec3.create(), u: vec3.create(), v: vec3.create() };
  /** Model used when no app provider is registered (the generic satellite, as the resolver's own default). */
  private static readonly DEFAULT_MODEL_ = 'sat2';
  /** Same axis swap Camera.calculatePMatrix appends to the projection: (x, y, z) -> (x, z, -y). */
  private static readonly ECI_TO_GL_VIEW_ = mat4.fromValues(1, 0, 0, 0, 0, 0, -1, 0, 0, 1, 0, 0, 0, 0, 0, 1);
  /** ECI_TO_GL_VIEW_ * camMatrix * mvMatrix_ for the frame being drawn. */
  private readonly decalModelView_ = mat4.create();
  private flagAtlasTexture_: Texture | null = null;
  private flagAtlasState_: 'idle' | 'loading' | 'ready' | 'failed' = 'idle';

  mvMatrix_: mat4;
  nMatrix_: mat3;
  /**
   * Unit ECI light direction for the current mesh when it is a non-catalog
   * body (deep-space probe). Earth's lightDirection points from Earth to the
   * sun, which is the wrong direction at a probe billions of km away; null
   * means "use earth.lightDirection" (the satellite path).
   */
  lightDirection: vec3 | null = null;
  /** Earthshine for the current mesh; strength 0 for anything not orbiting Earth. */
  earthshine: EarthshineResult = computeEarthshine([0, 0, 0], [0, 0, 0], 0);
  private meshRegistry_: MeshRegistry;
  private meshRenderer_: MeshRenderer;
  private graphics_: GraphicsDevice;
  isReady = false;

  /** True when the selected model's geometry is ready and the camera is close enough to draw it. */
  get isDrawable(): boolean {
    return this.isReady && !!this.meshRenderer_?.isDrawable;
  }

  /** Prepares the shaders of the models before one is needed, so that the picture does not stop when the first one appears. */
  prepareAhead(view: ThreeView, pass: MeshPass): void {
    if (this.isReady) {
      this.meshRenderer_?.prepareAhead(view, pass);
    }
  }

  /** The object whose model is on the line of sight from `eye` through `point` (positions in the drawn world), or -1. */
  getIdAt(eye: vec3, point: vec3): number {
    const { id, model } = this.currentMeshObject;

    return this.isDrawable && isModelHit(model, this.mvMatrix_, eye, point) ? id : -1;
  }

  drawWithThree(view: ThreeView, pass: MeshPass = 'canvas'): boolean {
    return this.isReady && Boolean(this.meshRenderer_?.drawWithThree(view, pass));
  }

  /** Append the geometry that masks the Sun, returning false if it is unavailable. */
  addOccluder(occluders: SunOccluder[]): boolean {
    return !this.isReady || !this.meshRenderer_ || this.meshRenderer_.addOccluder(occluders);
  }

  init(graphics: GraphicsDevice): void {
    try {
      if (settingsManager.disableUI || settingsManager.isDrawLess || settingsManager.noMeshManager) {
        return;
      }
      this.graphics_ = graphics;
      this.meshRegistry_ = new MeshRegistry();
      this.meshRenderer_ = new MeshRenderer(this, graphics);
      this.meshRegistry_.registerLoader(new OBJLoader(), ['.obj']);
      this.meshRegistry_.registerLoader(new GLBLoader(`${settingsManager.installDirectory}js/glbDecodeWorker.js`, (layers) => this.meshRenderer_.setSurfaceDetail(layers)), [
        '.glb',
      ]);

      settingsManager.selectedColor = [0.0, 0.0, 0.0, 0.0];

      // Changes Loading Screen Text
      EventBus.getInstance().emit(EventBusEvent.loadingStatus, 'models');

      this.isReady = true;
    } catch {
      errorManagerInstance.warn(t7e('errorMsgs.Rendering.meshesLoadFailed'));
    }
  }

  /**
   * Kick off a fire-and-forget mesh load. Callers gate this on
   * meshRegistry_.isLoadingOrFailed() so it dispatches exactly once per mesh:
   * not again while the load is in flight, and never again after it fails. That
   * single attempt's rejection MUST still be handled here, otherwise a failed
   * fetch (offline, 404, transient mobile blip) becomes an unhandled promise
   * rejection. Because the dispatch happens once, this also logs once.
   */
  private loadMesh_(meshName: string): void {
    this.meshRegistry_.load(meshName, meshAssetUrls(meshName, settingsManager.installDirectory), this.graphics_).catch(() => {
      errorManagerInstance.debug(`Failed to load mesh model: ${meshName}`);
    });
  }

  setCurrentModel(model: MeshModel) {
    if (this.currentMeshObject.model?.name !== model.name) {
      this.currentMeshObject.rotation = {
        x: 0 as Degrees,
        y: 0 as Degrees,
        z: 0 as Degrees,
      };
    }
    this.currentMeshObject.model = model;
  }

  /**
   * Update mesh for a non-catalog body (e.g., deep-space satellite) using position and model name.
   */
  updateForBody(position: EciArr3, modelName: string): void {
    if (!this.isReady) {
      return;
    }
    this.currentMeshObject.id = 0;
    this.setFlag_(null, -1);
    this.currentMeshObject.inSun = 1;
    this.earthshine = computeEarthshine([0, 0, 0], [0, 0, 0], 0);
    this.currentMeshObject.isRotationStable = false;

    // Light the mesh from the sun as seen from the BODY, not from Earth.
    const sunEci = Scene.getInstance().sun.eci;

    this.lightDirection = vec3.normalize(vec3.create(), [sunEci.x - position[0], sunEci.y - position[1], sunEci.z - position[2]]);

    const resolvedMesh = this.meshRegistry_.get(modelName) ?? { id: -1, name: modelName };

    this.setCurrentModel(resolvedMesh);

    if (!hasModelGeometry(this.currentMeshObject.model) && this.currentMeshObject.model?.name && !this.meshRegistry_.isLoadingOrFailed(modelName)) {
      this.loadMesh_(modelName);
    }

    // Shifted-world location (exactly [0,0,0] when the frame shift centers on this body)
    const worldShift = Scene.getInstance().worldShift;

    this.mvMatrix_ = mat4.create();
    mat4.translate(this.mvMatrix_, this.mvMatrix_, [position[0] + worldShift[0], position[1] + worldShift[1], position[2] + worldShift[2]]);

    // Apply manual rotation
    mat4.rotateX(this.mvMatrix_, this.mvMatrix_, settingsManager.meshRotation.x * DEG2RAD);
    mat4.rotateY(this.mvMatrix_, this.mvMatrix_, settingsManager.meshRotation.y * DEG2RAD);
    mat4.rotateZ(this.mvMatrix_, this.mvMatrix_, settingsManager.meshRotation.z * DEG2RAD);

    this.nMatrix_ = mat3.create();
    mat3.normalFromMat4(this.nMatrix_, this.mvMatrix_);
  }

  update(selectedDate: Date, sat: Satellite | OemObject | MissileObject) {
    if (!sat.isSatellite() && !sat.isMissile()) {
      return;
    }

    this.lightDirection = null;

    this.updateModel_(selectedDate, sat);

    if (this.currentMeshObject.flag?.objectId !== this.currentMeshObject.id) {
      this.setFlag_(sat, this.currentMeshObject.id);
    }

    this.loadCurrentMeshIfNeeded_();

    this.fitCameraToModel_(sat);

    // Use the RENDERED dot position (ground rotation applied) so the mesh sits on
    // the dot. For a low-altitude missile the shader rotates the dot by
    // (currentGmst - cruncherGmst) and the world shift is built from that same
    // rendered value; a raw-positionData mesh would drift off the dot during boost.
    // No-op above the ground-rotation radius, so satellites are unaffected.
    const dotsManagerInstance = ServiceLocator.getDotsManager();
    const renderedPos = dotsManagerInstance.getRenderedPositionArray(Number(sat.id));
    const position = {
      x: renderedPos[0],
      y: renderedPos[1],
      z: renderedPos[2],
    };
    if (Math.hypot(...renderedPos) > EARTH_LIGHT_RADIUS_KM) {
      const { x, y, z } = Scene.getInstance().sun.eci;

      this.lightDirection = vec3.normalize(vec3.create(), [x - renderedPos[0], y - renderedPos[1], z - renderedPos[2]]);
    }
    this.earthshine = computeEarthshine(renderedPos, ServiceLocator.getScene().earth.lightDirection, settingsManager.meshEarthshineStrength);
    // Presentation models need soft fill on the night side. Ordinary satellite lighting stays physical.
    if (FeatureProviders.meshModel?.hasModelOverride?.(sat)) {
      const eye = ServiceLocator.getMainCamera().getCamPos();
      const len = Math.hypot(eye[0], eye[1], eye[2]);

      if (len > 0) {
        this.earthshine = { direction: [eye[0] / len, eye[1] / len, eye[2] / len], strength: 0.82, color: [1, 0.96, 0.91] };
      }
    }
    // Move the mesh to its shifted-world location. When the frame shift is the
    // classic satellite-centered one this is exactly [0,0,0]; when a 2D main
    // camera resolves the shift to zero (multi-view), the mesh must sit at its
    // true ECI position or it renders at the Earth's center in other panes.
    const worldShift = Scene.getInstance().worldShift;

    this.mvMatrix_ = mat4.create();
    mat4.translate(this.mvMatrix_, this.mvMatrix_, [position.x + worldShift[0], position.y + worldShift[1], position.z + worldShift[2]]);

    this.orientMesh_(sat, renderedPos);

    // Assign the normal matrix the opposite of the this.mvMatrix_
    this.nMatrix_ = mat3.create();
    mat3.normalFromMat4(this.nMatrix_, this.mvMatrix_);
  }

  private loadCurrentMeshIfNeeded_(): void {
    const meshName = this.currentMeshObject.model?.name;

    if (!hasModelGeometry(this.currentMeshObject.model) && meshName && !this.meshRegistry_.isLoadingOrFailed(meshName)) {
      this.loadMesh_(meshName);
    }
  }

  private orientMesh_(sat: Satellite | OemObject | MissileObject, drawPosition: EciArr3): void {
    if (sat.isMissile()) {
      // The trajectory path expects a near-origin eye for targetTo.
      const eye = drawPosition.map((coord) => coord / 1e11) as EciArr3;

      this.updateRotationAlongTrajectory_(eye, sat as MissileObject);
    } else if (this.pointAtOwnWorld_(sat as OwnWorldOrbiter)) {
      this.applyManualRotation_();

      return;
    } else if (this.isEarthPointing_(sat as Satellite | OemObject)) {
      const velocities = ServiceLocator.getDotsManager().velocityData;
      const offset = Number(sat.id) * 3;
      const velocity = (sat as Satellite).velocity;
      const v = this.orbitVelocity_;

      if (velocities && offset >= 0 && offset + 2 < velocities.length) {
        vec3.set(v, velocities[offset], velocities[offset + 1], velocities[offset + 2]);
      } else {
        vec3.set(v, 0, 0, 0);
      }
      if (!(vec3.squaredLength(v) > 1e-16) || !Number.isFinite(vec3.squaredLength(v))) {
        vec3.set(v, velocity?.x ?? 0, velocity?.y ?? 0, velocity?.z ?? 0);
      }
      applyEarthPointingAttitude(this.mvMatrix_, drawPosition, v);
      this.applyManualRotation_();

      return;
    } else {
      // If unstable then add some tumbling rotation
      const dt = ServiceLocator.getRenderer().dtAdjusted;

      this.currentMeshObject.rotation.z = ((this.currentMeshObject.rotation.z + dt * 10) % 360) as Degrees;
      this.currentMeshObject.rotation.y = (sat as Satellite).inclination;
    }

    this.applyStoredAndManualRotation_();
  }

  /** False when the craft does not say where its own world is: the Earth then counts as its world. */
  private pointAtOwnWorld_(craft: OwnWorldOrbiter): boolean {
    const own = craft.aboveOwnWorld?.();

    return own ? applyEarthPointingAttitude(this.mvMatrix_, own.position, own.velocity) : false;
  }

  private applyStoredAndManualRotation_(): void {
    if (this.currentMeshObject.rotation?.x) {
      mat4.rotateX(this.mvMatrix_, this.mvMatrix_, this.currentMeshObject.rotation.x * DEG2RAD);
    }
    if (this.currentMeshObject.rotation?.y) {
      mat4.rotateY(this.mvMatrix_, this.mvMatrix_, this.currentMeshObject.rotation.y * DEG2RAD);
    }
    if (this.currentMeshObject.rotation?.z) {
      mat4.rotateZ(this.mvMatrix_, this.mvMatrix_, this.currentMeshObject.rotation.z * DEG2RAD);
    }

    this.applyManualRotation_();
  }

  private applyManualRotation_(): void {
    mat4.rotateX(this.mvMatrix_, this.mvMatrix_, settingsManager.meshRotation.x * DEG2RAD);
    mat4.rotateY(this.mvMatrix_, this.mvMatrix_, settingsManager.meshRotation.y * DEG2RAD);
    mat4.rotateZ(this.mvMatrix_, this.mvMatrix_, settingsManager.meshRotation.z * DEG2RAD);
  }

  private framedModelKey_ = '';

  /**
   * #389: the camera's closest approach comes from catalog dimensions, which are missing or tiny for big
   * models (ISS, HST). Once the drawn model's own bounds are known, raise the per-target floor to 3x the model
   * radius and, once per selected object and model, move out to the framing distance if closer.
   */
  private fitCameraToModel_(sat: Satellite | OemObject | MissileObject): void {
    const model = this.currentMeshObject.model;
    const radiusKm = model?.bounds?.radius;

    if (!model || typeof radiusKm !== 'number' || radiusKm <= 0) {
      return;
    }

    const cam = ServiceLocator.getMainCamera?.();

    if (!cam?.state) {
      return;
    }

    const aspect = this.graphics_ ? cam.getAspectRatio(this.graphics_) : NaN;
    // Use the narrowest FOV the camera will settle on so the fit holds after the FOV lerp.
    const fovRad = Math.min(cam.fov, settingsManager.fieldOfViewSatellite ?? cam.fov);
    const standoff = modelAwareStandoffKm(null, radiusKm, { fovRad, aspect });

    if (!standoff) {
      return;
    }

    if (cam.state.minDistanceFromTarget === null || standoff.minStandoff > cam.state.minDistanceFromTarget) {
      cam.state.minDistanceFromTarget = standoff.minStandoff;
    }

    const key = `${sat.id}:${model.name}`;

    if (key !== this.framedModelKey_) {
      this.framedModelKey_ = key;
      if (cam.state.camDistBuffer < standoff.framing) {
        cam.state.camDistBuffer = standoff.framing;
      }
    }
  }

  private readonly orbitVelocity_ = vec3.create();

  private isEarthPointing_(sat: Satellite | OemObject): boolean {
    // A model a plugin forced (Santa's sleigh) flies upright and nose-forward, never tumbling.
    if (FeatureProviders.meshModel?.hasModelOverride?.(sat)) {
      return true;
    }
    if (this.currentMeshObject.model?.name === 'iss' || this.currentMeshObject.isRotationStable) {
      return true;
    }
    if ('isStable' in sat) {
      return sat.isStable;
    }

    // External TLEs often omit status. Use the nominal payload pose in that case.
    return sat.type === SpaceObjectType.PAYLOAD && sat.status !== PayloadStatus.NONOPERATIONAL && sat.status !== PayloadStatus.DECAYED;
  }

  /**
   * Orient a missile mesh so its nose points along the trajectory. The direction
   * comes from the trajectory samples (not the worker velocity, which is not
   * synced to the main-thread object), so it stays correct when the sim clock is
   * scrubbed either way.
   *
   * The missile meshes (misl*.obj, rv.obj) are authored nose-up along the model
   * +Y axis. `mat4.targetTo` aligns the model's -Z with the travel direction and
   * +Y with the `up` vector, which would leave the nose (+Y) perpendicular to the
   * trajectory. So after building the look-at basis we roll the model -90deg about
   * X, mapping its +Y axis onto the basis -Z (travel) direction so the nose points
   * forward. The radial (away-from-Earth) direction is used as the roll reference.
   */
  private updateRotationAlongTrajectory_(drawPosition: EciArr3, misl: MissileObject) {
    const dir = misl.getVelocityDirection();

    if (!dir) {
      return; // No usable direction: keep the translation-only matrix (no tumble).
    }

    const dirVec = vec3.normalize(vec3.create(), vec3.fromValues(dir.x, dir.y, dir.z));
    const lookAtPos = [drawPosition[0] + dir.x, drawPosition[1] + dir.y, drawPosition[2] + dir.z] as EciArr3;

    // Roll reference: radial (zenith). If travel is (near) parallel to the radial
    // (a straight-up/down leg), fall back to world Y so the basis stays valid.
    let up = vec3.normalize(vec3.create(), drawPosition);

    if (Math.abs(vec3.dot(up, dirVec)) > 0.9999) {
      up = vec3.fromValues(0, 1, 0);
    }

    mat4.targetTo(this.mvMatrix_, drawPosition, lookAtPos, up);

    // Rotate the nose (+Y) forward onto the travel (-Z) direction.
    mat4.rotateX(this.mvMatrix_, this.mvMatrix_, -Math.PI / 2);
  }

  private updateModel_(selectedDate: Date, obj: BaseObject) {
    try {
      this.currentMeshObject.id = typeof obj?.id !== 'undefined' ? obj.id : -1;

      if (typeof this.currentMeshObject.id === 'undefined' || this.currentMeshObject.id === -1) {
        return;
      }
      if (settingsManager.modelsOnSatelliteViewOverride) {
        return;
      }

      const objWithPos = obj as unknown as { position: TemeVec3 };

      this.updatePosition(objWithPos.position);

      const pos = new Vector3D(objWithPos.position.x, objWithPos.position.y, objWithPos.position.z);

      this.currentMeshObject.inSun = Sun.lightingRatio(pos, sunTeme(selectedDate));
      this.currentMeshObject.isRotationStable = false;

      if (settingsManager.meshOverride) {
        if (FeatureProviders.meshModel?.isRegisteredModel(settingsManager.meshOverride)) {
          this.currentMeshObject.model = this.meshRegistry_.get(settingsManager.meshOverride) ?? {
            id: -1,
            name: settingsManager.meshOverride,
          };

          return;
        }

        errorManagerInstance.debug(`Mesh override not found: ${settingsManager.meshOverride}`);
        settingsManager.meshOverride = null;
      }

      const modelName = FeatureProviders.meshModel?.resolveModel(obj) ?? MeshManager.DEFAULT_MODEL_;
      const resolvedMesh = this.meshRegistry_.get(modelName) ?? {
        id: -1,
        name: modelName,
      };

      this.setCurrentModel(resolvedMesh);
    } catch {
      // Don't Let meshManager break everything
    }
  }

  /**
   * Resolve and cache the flag cell for the object now in `currentMeshObject` (override, then
   * country, then none). Runs only when the selected object changes.
   */
  private setFlag_(obj: object | null, objectId: number): void {
    const flag = this.currentMeshObject.flag ?? { objectId: -2, enabled: false, cell: new Float32Array(4) };
    const rect = obj ? (FeatureProviders.meshModel?.flagRect(obj) ?? null) : null;

    flag.objectId = objectId;
    flag.enabled = rect !== null;
    if (rect) {
      flag.cell[0] = rect[0];
      flag.cell[1] = rect[1];
      flag.cell[2] = rect[2] - rect[0];
      flag.cell[3] = rect[3] - rect[1];
    }
    this.currentMeshObject.flag = flag;
  }

  /**
   * Per-draw flag decal setup. Returns the atlas texture when the decal should be drawn this
   * frame (setting on, object has a flag, model has bounds, atlas loaded) after writing
   * {@link decalBasis}; otherwise null. The atlas loads lazily on the first frame that wants it.
   */
  prepareFlagDecal(camMatrix: mat4): Texture | null {
    const flag = this.currentMeshObject.flag;
    const bounds = this.currentMeshObject.model?.bounds;

    if (!settingsManager.isFlagDecalsFeatureEnabled || !settingsManager.isDrawFlagDecals || !flag?.enabled || !bounds || bounds.radius <= 0 || !this.mvMatrix_) {
      return null;
    }
    if (this.flagAtlasState_ !== 'ready') {
      this.loadFlagAtlas_();

      return null;
    }

    // camMatrix space is Z-up (camera looks along +Y); the projection matrix swaps it into
    // OpenGL view space. Apply the same swap so the decal's "up" is screen up.
    mat4.multiply(this.decalModelView_, camMatrix, this.mvMatrix_);
    mat4.multiply(this.decalModelView_, MeshManager.ECI_TO_GL_VIEW_, this.decalModelView_);
    computeDecalBasis(this.decalModelView_, bounds.center, this.decalBasis);

    return this.flagAtlasTexture_;
  }

  private loadFlagAtlas_(): void {
    const atlasPath = FeatureProviders.meshModel?.flagAtlasPath;

    if (this.flagAtlasState_ !== 'idle' || !this.graphics_ || !atlasPath) {
      return;
    }
    this.flagAtlasState_ = 'loading';
    StaticImages.load(this.graphics_, `${settingsManager.installDirectory}${atlasPath}`)
      .then((texture) => {
        this.flagAtlasTexture_ = texture;
        this.flagAtlasState_ = 'ready';
      })
      .catch((err: unknown) => {
        // One attempt only; the model still draws, just without a flag.
        this.flagAtlasState_ = 'failed';
        errorManagerInstance.warn(t7e('errorMsgs.Rendering.flagAtlasLoadFailed'), err);
      });
  }

  updatePosition(targetPosition: { x: Kilometers; y: Kilometers; z: Kilometers }) {
    this.currentMeshObject.position.x = targetPosition.x;
    this.currentMeshObject.position.y = targetPosition.y;
    this.currentMeshObject.position.z = targetPosition.z;
  }
}
