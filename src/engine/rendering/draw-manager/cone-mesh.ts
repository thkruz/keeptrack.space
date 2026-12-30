/* eslint-disable camelcase */
import { CameraType } from '@app/engine/camera/camera-type';
import { settingsManager } from '@app/engine/core/engine-settings';
import { Scene } from '@app/engine/core/scene';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { BaseObject, Degrees, ellipsoidRadiusAlong, RADIUS_OF_EARTH } from '@ootk/src/main';
import { vec3 } from 'gl-matrix';
import type { SurfaceLayer } from '../three/surface-layer';
import { flatMapReferenceX, writeFlatMapVertices } from './flat-map-vertices';
import { SurfaceMesh } from './surface-mesh';
export interface ConeSettings {
  /** The field of view of the cone in degrees, default is 3 */
  fieldOfView: Degrees;
  /** The color of the cone, default is [0.2, 1.0, 1.0, 1.0] */
  color?: [number, number, number, number];
  /** When set, the cone points toward this target satellite instead of Earth center */
  targetObj?: BaseObject;
}

export class ConeMesh extends SurfaceMesh {
  private static readonly N_PHI_ = 100;

  /** The angle of the cone mesh. Tied to the object's FOV */
  fieldOfView: number;
  color: [number, number, number, number] = [0.2, 1.0, 1.0, 1.0];
  pos: vec3 = vec3.create();
  obj: BaseObject;
  targetObj: BaseObject | null = null;
  private flatVertices_: Float32Array | null = null;

  constructor(obj: BaseObject, settings: ConeSettings) {
    super();
    this.obj = obj;
    this.fieldOfView = settings.fieldOfView;
    this.color = settings.color || this.color;
    this.targetObj = settings.targetObj ?? null;

    this.updatePosition_();
  }

  editSettings(settings: ConeSettings) {
    this.fieldOfView = settings.fieldOfView;
    this.color = settings.color || this.color;
    this.targetObj = settings.targetObj ?? this.targetObj;
  }

  private updatePosition_(): boolean {
    const dotsManager = ServiceLocator.getDotsManager();
    const positionData = dotsManager?.positionData;
    const idx = Number(this.obj.id) * 3;

    // positionData is nulled during catalog swap; resume on next cruncher message
    if (!positionData || idx + 2 >= positionData.length) {
      return false;
    }

    // Not a 32-bit vec3: the world shift is in full precision, and the difference shows far from Earth.
    this.pos = dotsManager.getPositionArray(Number(this.obj.id));

    return true;
  }

  /**
   * Computes cone vertex positions directly in world-shifted coordinates using
   * float64 JS math before batching the triangles. This avoids the accumulated float32
   * precision loss that occurs when using a translate*rotate*scale mvMatrix chain —
   * which caused visible jitter in FIXED_TO_SAT mode, especially for distant satellites
   * where the scale factor (coneHeight) is very large.
   */
  update() {
    if (!this.isLoaded_) {
      return;
    }

    if (!this.updatePosition_()) {
      return;
    }

    if (this.targetObj) {
      if (!this.updateSatToSat_()) {
        return;
      }
    } else {
      this.updateEarthCenter_();
    }
  }

  /**
   * Distance from Earth's center to the cone base along a unit direction: the WGS84 surface radius in
   * that direction plus `coneDistanceFromEarth`.
   */
  private static baseDistanceAlong_(dx: number, dy: number, dz: number): number {
    return ellipsoidRadiusAlong({ x: dx, y: dy, z: dz }) + settingsManager.coneDistanceFromEarth;
  }

  private updateEarthCenter_() {
    const worldShift = Scene.getInstance().worldShift;
    const isFlatMap = ServiceLocator.getMainCamera().cameraType === CameraType.FLAT_MAP;

    // All intermediate math uses float64 (regular JS numbers)
    const px = this.pos[0];
    const py = this.pos[1];
    const pz = this.pos[2];

    const satDistance = Math.sqrt(px * px + py * py + pz * pz);

    // Normalized satellite direction
    const dx = px / satDistance;
    const dy = py / satDistance;
    const dz = pz / satDistance;

    // Apex = satellite position + worldShift (float64 subtraction of large values)
    this.vertices_[0] = px + worldShift[0];
    this.vertices_[1] = py + worldShift[1];
    this.vertices_[2] = pz + worldShift[2];

    if (isFlatMap) {
      // Place base vertices on a spherical cap on the Earth's surface.
      // The angular radius rho is set directly so the footprint scales
      // linearly with satDistance * tan(FOV), avoiding arctan compression
      // that makes GEO cones appear too small for larger FOV angles.
      const fovRad = (this.fieldOfView * Math.PI) / 180;
      const maxAngle = (80 * Math.PI) / 180;
      const rho = Math.min((satDistance * Math.tan(fovRad)) / RADIUS_OF_EARTH, maxAngle);

      const cosRho = Math.cos(rho);
      const sinRho = Math.sin(rho);
      const baseCX = dx * RADIUS_OF_EARTH * cosRho + worldShift[0];
      const baseCY = dy * RADIUS_OF_EARTH * cosRho + worldShift[1];
      const baseCZ = dz * RADIUS_OF_EARTH * cosRho + worldShift[2];
      const baseRadius = RADIUS_OF_EARTH * sinRho;

      this.computeBaseCircle_(dx, dy, dz, baseCX, baseCY, baseCZ, baseRadius);
    } else {
      const offsetDistance = ConeMesh.baseDistanceAlong_(dx, dy, dz);
      const coneHeight = satDistance - offsetDistance;
      const baseCX = dx * offsetDistance + worldShift[0];
      const baseCY = dy * offsetDistance + worldShift[1];
      const baseCZ = dz * offsetDistance + worldShift[2];
      const baseRadius = coneHeight * Math.tan((this.fieldOfView * Math.PI) / 180);

      this.computeBaseCircle_(dx, dy, dz, baseCX, baseCY, baseCZ, baseRadius);
    }
  }

  private updateSatToSat_(): boolean {
    const worldShift = Scene.getInstance().worldShift;
    const dotsManager = ServiceLocator.getDotsManager();
    const positionData = dotsManager?.positionData;
    const tIdx = Number(this.targetObj!.id) * 3;

    if (!positionData || tIdx + 2 >= positionData.length) {
      return false;
    }

    // Target position from position buffer
    const [tx, ty, tz] = dotsManager.getPositionArray(Number(this.targetObj!.id));

    const px = this.pos[0];
    const py = this.pos[1];
    const pz = this.pos[2];

    // Direction from source to target
    const dirX = tx - px;
    const dirY = ty - py;
    const dirZ = tz - pz;
    const dist = Math.sqrt(dirX * dirX + dirY * dirY + dirZ * dirZ);

    if (dist < 1) {
      return false;
    }

    const dx = dirX / dist;
    const dy = dirY / dist;
    const dz = dirZ / dist;

    // Apex = source satellite position + worldShift
    this.vertices_[0] = px + worldShift[0];
    this.vertices_[1] = py + worldShift[1];
    this.vertices_[2] = pz + worldShift[2];

    // Base center = target satellite position + worldShift
    const baseCX = tx + worldShift[0];
    const baseCY = ty + worldShift[1];
    const baseCZ = tz + worldShift[2];

    // Base circle radius from FOV angle and inter-satellite distance
    const baseRadius = dist * Math.tan((this.fieldOfView * Math.PI) / 180);

    this.computeBaseCircle_(dx, dy, dz, baseCX, baseCY, baseCZ, baseRadius);

    return true;
  }

  private computeBaseCircle_(dx: number, dy: number, dz: number, baseCX: number, baseCY: number, baseCZ: number, baseRadius: number) {
    // Build orthonormal basis perpendicular to the direction
    // Pick a reference vector not parallel to d
    let refX = 0;
    let refY = 1;
    let refZ = 0;

    if (Math.abs(dy) > 0.9) {
      refX = 1;
      refY = 0;
      refZ = 0;
    }

    // u = normalize(cross(d, ref))
    let ux = dy * refZ - dz * refY;
    let uy = dz * refX - dx * refZ;
    let uz = dx * refY - dy * refX;
    const uLen = Math.sqrt(ux * ux + uy * uy + uz * uz);

    ux /= uLen;
    uy /= uLen;
    uz /= uLen;

    // v = cross(d, u)
    const vx = dy * uz - dz * uy;
    const vy = dz * ux - dx * uz;
    const vz = dx * uy - dy * ux;

    // Base circle vertices
    const nPhi = ConeMesh.N_PHI_;
    const dPhi = (2 * Math.PI) / nPhi;

    for (let i = 0; i <= nPhi; i++) {
      const phi = i * dPhi;
      const cosPhi = Math.cos(phi);
      const sinPhi = Math.sin(phi);
      const idx = (i + 1) * 3;

      this.vertices_[idx] = baseCX + baseRadius * (cosPhi * ux + sinPhi * vx);
      this.vertices_[idx + 1] = baseCY + baseRadius * (cosPhi * uy + sinPhi * vy);
      this.vertices_[idx + 2] = baseCZ + baseRadius * (cosPhi * uz + sinPhi * vz);
    }
  }

  draw(surfaces: SurfaceLayer) {
    if (!this.isLoaded_) {
      return;
    }

    const isFlatMap = ServiceLocator.getMainCamera().cameraType === CameraType.FLAT_MAP;

    surfaces.fill(isFlatMap ? this.toFlatMap_() : this.vertices_, this.indices_, this.color, { isPulled: true });
  }

  private toFlatMap_(): Float32Array {
    const gmst = ServiceLocator.getTimeManager().gmst;

    this.flatVertices_ ??= new Float32Array(this.vertices_.length);

    return writeFlatMapVertices(this.vertices_, gmst, flatMapReferenceX(this.pos[0], this.pos[1], gmst), this.flatVertices_);
  }

  initGeometry_() {
    const nPhi = ConeMesh.N_PHI_;

    // Allocate vertex array — positions are computed each frame in update()
    // 1 apex + (nPhi+1) base vertices, 3 components each
    this.vertices_ = new Float32Array((1 + nPhi + 1) * 3);

    // Indices are static: nPhi triangles from apex to base
    const indices: number[] = [];

    for (let i = 0; i < nPhi; i++) {
      indices.push(0, i + 1, i + 2);
    }

    this.indices_ = new Uint16Array(indices);
  }
}
