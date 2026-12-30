import { settingsManager } from '@app/engine/core/engine-settings';
import { ServiceLocator } from '@app/engine/core/service-locator';
import type { GraphicsDevice } from '@app/engine/rendering/graphics-device';
import { mat3, mat4, vec3 } from 'gl-matrix';
import type { SunOccluder } from '../draw-manager/sun';
import { modelOccluder } from '../draw-manager/sun-three';
import type { MeshManager } from '../mesh-manager';
import type { ModelFlag } from '../three/model-types';
import { getModelLayer } from '../three/models';
import type { ThreeView } from '../three/three-host';
import { hasModelGeometry } from './mesh-layout';
import { shadowQuality } from './mesh-shadow';
import { SurfaceDetail } from './pbr-bindings';

/** Where a draw goes: straight to the canvas, into the HDR scenery, or only its depth. */
export type MeshPass = 'canvas' | 'scenery' | 'depth';

export class MeshRenderer {
  private readonly surface_: SurfaceDetail;
  private readonly toModel_ = mat3.create();
  private readonly sunModel_ = vec3.create();
  private readonly earthModel_ = vec3.create();

  constructor(
    private readonly meshManager_: MeshManager,
    graphics: GraphicsDevice
  ) {
    this.surface_ = new SurfaceDetail(graphics);
  }

  /** Turns on procedural surface detail; until then materials are plain. */
  setSurfaceDetail(layers: Uint8Array[][]): void {
    this.surface_.setSurfaceDetail(layers);
  }

  get isDrawable(): boolean {
    return !(this.isDrawBlocked_() || this.isCameraTooFar_());
  }

  drawWithThree(view: ThreeView, pass: MeshPass = 'canvas'): boolean {
    const layer = getModelLayer();
    const { detail, hasDetail } = this.surface_;

    if (!layer || !detail || !this.isDrawable) {
      return false;
    }
    const manager = this.meshManager_;
    const { model, inSun } = manager.currentMeshObject;
    const sun = manager.lightDirection ?? ServiceLocator.getScene().earth.lightDirection;

    this.toModelSpace_(sun);
    return layer.draw(
      {
        model,
        matrix: manager.mvMatrix_,
        normalMatrix: manager.nMatrix_,
        sun,
        inSun,
        earthshine: manager.earthshine,
        earthModel: this.earthModel_,
        shadowQuality: shadowQuality(),
        sunModel: inSun > 0 ? this.sunModel_ : null,
        flag: this.flag_(view.view),
        detail,
        hasDetail,
      },
      view,
      pass
    );
  }

  prepareAhead(view: ThreeView, pass: MeshPass): void {
    const { detail, hasDetail } = this.surface_;

    if (detail && !(settingsManager.disableUI || settingsManager.isDrawLess || settingsManager.noMeshManager)) {
      const { earthshine } = this.meshManager_;

      getModelLayer()?.prepareAhead({ earthshine, shadowQuality: shadowQuality(), detail, hasDetail }, view, pass);
    }
  }

  private flag_(camMatrix: mat4): ModelFlag | null {
    const atlas = this.meshManager_.prepareFlagDecal(camMatrix);

    if (!atlas) {
      return null;
    }
    const { model, flag } = this.meshManager_.currentMeshObject;
    const bounds = model.bounds!;
    const { dir, u, v } = this.meshManager_.decalBasis;

    return {
      atlas,
      cell: flag!.cell,
      center: bounds.center,
      direction: dir,
      right: u,
      up: v,
      halfSize: bounds.radius * settingsManager.flagDecalScale,
      alpha: settingsManager.flagDecalAlpha,
    };
  }

  private toModelSpace_(sun: ArrayLike<number>): void {
    // The model matrix is a rotation and a translation, so the transpose of its 3x3 part undoes the rotation.
    mat3.transpose(this.toModel_, mat3.fromMat4(this.toModel_, this.meshManager_.mvMatrix_));
    vec3.transformMat3(this.sunModel_, sun as vec3, this.toModel_);
    vec3.normalize(this.sunModel_, this.sunModel_);
    vec3.transformMat3(this.earthModel_, this.meshManager_.earthshine.direction as vec3, this.toModel_);
  }

  private isDrawBlocked_(): boolean {
    // Meshes aren't finished loading
    if (settingsManager.disableUI || settingsManager.isDrawLess || settingsManager.noMeshManager) {
      return true;
    }
    if (!this.meshManager_.isReady) {
      return true;
    }

    const { id, model } = this.meshManager_.currentMeshObject;
    return (id ?? -1) === -1 || !hasModelGeometry(model);
  }

  private isCameraTooFar_(): boolean {
    // Don't draw meshes if the camera is too far away. camDistBuffer is the
    // satellite-snap standoff and never updates while a deep-space probe is the
    // centered body (nothing is selected), so use the camera's real distance
    // from the center body there - same 25 km reveal as any other satellite.
    const camera = ServiceLocator.getMainCamera();
    const scene = ServiceLocator.getScene();
    let distToMesh = scene.centeredProbe ? camera.calcDistanceBasedOnZoom() : camera.state.camDistBuffer;

    if (scene.centeredProbe && scene.isHeldOnPreviousBody) {
      // A flight is leaving the probe: the zoom is already that of the destination, but the probe is still the origin.
      distToMesh = Math.hypot(camera.matrixWorldInverse[12], camera.matrixWorldInverse[13], camera.matrixWorldInverse[14]) as typeof distToMesh;
    }

    return distToMesh >= settingsManager.nearZoomLevel;
  }

  addOccluder(occluders: SunOccluder[]): boolean {
    const mesh = this.meshManager_.currentMeshObject;

    if (settingsManager.disableUI || settingsManager.isDrawLess || !hasModelGeometry(mesh?.model) || (mesh.id ?? -1) === -1) {
      return true;
    }
    const occluder = modelOccluder(mesh.model, this.meshManager_.mvMatrix_);

    if (occluder) {
      occluders.push(occluder);
    }

    return Boolean(occluder);
  }
}
