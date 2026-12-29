/* eslint-disable camelcase */
import { CameraType } from '@app/engine/camera/camera-type';
import { Scene } from '@app/engine/core/scene';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { BaseObject, Degrees, ellipsoidRadiusAlong, Kilometers } from '@ootk/src/main';
import { vec3 } from 'gl-matrix';
import type { SurfaceLayer } from '../three/surface-layer';
import { flatMapReferenceX, writeFlatMapVertices } from './flat-map-vertices';
import { SurfaceMesh } from './surface-mesh';

export interface FrustumSettings {
  /** Horizontal half-angle in degrees */
  horizontalFov: Degrees;
  /** Vertical half-angle in degrees */
  verticalFov: Degrees;
  /** Near-plane distance from satellite in km */
  nearDistance: Kilometers;
  /** Far-plane distance from satellite in km */
  farDistance: Kilometers;
  /** RGBA color, default [0.8, 0.2, 1.0, 0.15] */
  color?: [number, number, number, number];
  /** Roll angle in degrees about the boresight axis, default 0 */
  rollAngle?: Degrees;
  /** When set, the frustum points toward this target satellite */
  targetObj?: BaseObject;
  /** Free-direction mode: azimuth offset from nadir in degrees */
  azimuthOffset?: Degrees;
  /** Free-direction mode: elevation offset from nadir in degrees */
  elevationOffset?: Degrees;
}

export class FrustumMesh extends SurfaceMesh {
  horizontalFov: number;
  verticalFov: number;
  nearDistance: Kilometers;
  farDistance: Kilometers;
  color: [number, number, number, number] = [0.8, 0.2, 1.0, 0.15];
  rollAngle: number = 0;
  azimuthOffset: number = 0;
  elevationOffset: number = 0;
  pos: vec3 = vec3.create();
  obj: BaseObject;
  targetObj: BaseObject | null = null;
  private flatVertices_: Float32Array | null = null;

  constructor(obj: BaseObject, settings: FrustumSettings) {
    super();
    this.obj = obj;
    this.horizontalFov = settings.horizontalFov;
    this.verticalFov = settings.verticalFov;
    this.nearDistance = settings.nearDistance;
    this.farDistance = settings.farDistance;
    this.color = settings.color || this.color;
    this.rollAngle = settings.rollAngle || 0;
    this.targetObj = settings.targetObj ?? null;
    this.azimuthOffset = settings.azimuthOffset || 0;
    this.elevationOffset = settings.elevationOffset || 0;

    this.updatePosition_();
  }

  editSettings(settings: FrustumSettings) {
    this.horizontalFov = settings.horizontalFov;
    this.verticalFov = settings.verticalFov;
    this.nearDistance = settings.nearDistance;
    this.farDistance = settings.farDistance;
    this.color = settings.color || this.color;
    this.rollAngle = settings.rollAngle || 0;
    this.targetObj = settings.targetObj ?? this.targetObj;
    this.azimuthOffset = settings.azimuthOffset || 0;
    this.elevationOffset = settings.elevationOffset || 0;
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
    } else if (this.azimuthOffset !== 0 || this.elevationOffset !== 0) {
      this.updateFreeDirection_();
    } else {
      this.updateEarthCenter_();
    }
  }

  private updateEarthCenter_() {
    const worldShift = Scene.getInstance().worldShift;

    const px = this.pos[0];
    const py = this.pos[1];
    const pz = this.pos[2];

    const satDistance = Math.sqrt(px * px + py * py + pz * pz);

    // Boresight = from satellite toward Earth center (nadir)
    const dx = -px / satDistance;
    const dy = -py / satDistance;
    const dz = -pz / satDistance;

    const ox = px + worldShift[0];
    const oy = py + worldShift[1];
    const oz = pz + worldShift[2];

    // Clamp far distance so the far plane stays above the Earth's surface,
    // matching the cone mesh's base altitude (ellipsoid radius + buffer).
    // Without this, the far plane can extend inside the Earth, and depth
    // testing causes asymmetric occlusion that shifts with camera angle.
    const maxFarDist = satDistance - ellipsoidRadiusAlong({ x: dx, y: dy, z: dz }) - 15;
    const effectiveNear = Math.min(this.nearDistance, Math.max(maxFarDist, 0));
    const effectiveFar = Math.min(this.farDistance, Math.max(maxFarDist, 0));

    this.computeFrustumCorners_(dx, dy, dz, ox, oy, oz, effectiveNear, effectiveFar);
  }

  private updateSatToSat_(): boolean {
    const worldShift = Scene.getInstance().worldShift;
    const dotsManager = ServiceLocator.getDotsManager();
    const positionData = dotsManager?.positionData;
    const tIdx = Number(this.targetObj!.id) * 3;

    if (!positionData || tIdx + 2 >= positionData.length) {
      return false;
    }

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

    const ox = px + worldShift[0];
    const oy = py + worldShift[1];
    const oz = pz + worldShift[2];

    this.computeFrustumCorners_(dx, dy, dz, ox, oy, oz, this.nearDistance, this.farDistance);

    return true;
  }

  private updateFreeDirection_() {
    const worldShift = Scene.getInstance().worldShift;

    const px = this.pos[0];
    const py = this.pos[1];
    const pz = this.pos[2];

    const satDistance = Math.sqrt(px * px + py * py + pz * pz);

    // Nadir direction (toward Earth)
    const nadirX = -px / satDistance;
    const nadirY = -py / satDistance;
    const nadirZ = -pz / satDistance;

    // Build local frame from nadir using orthonormal basis
    let refX = 0;
    let refY = 1;
    let refZ = 0;

    if (Math.abs(nadirY) > 0.9) {
      refX = 1;
      refY = 0;
      refZ = 0;
    }

    // eastward = normalize(cross(nadir, ref))
    let ex = nadirY * refZ - nadirZ * refY;
    let ey = nadirZ * refX - nadirX * refZ;
    let ez = nadirX * refY - nadirY * refX;
    const eLen = Math.sqrt(ex * ex + ey * ey + ez * ez);

    ex /= eLen;
    ey /= eLen;
    ez /= eLen;

    // northward = cross(eastward, nadir)
    const nx = ey * nadirZ - ez * nadirY;
    const ny = ez * nadirX - ex * nadirZ;
    const nz = ex * nadirY - ey * nadirX;

    // Apply azimuth and elevation offsets
    const azRad = (this.azimuthOffset * Math.PI) / 180;
    const elRad = (this.elevationOffset * Math.PI) / 180;

    // Azimuth selects a horizontal direction in the north/east plane
    const cosAz = Math.cos(azRad);
    const sinAz = Math.sin(azRad);
    const hx = cosAz * nx + sinAz * ex;
    const hy = cosAz * ny + sinAz * ey;
    const hz = cosAz * nz + sinAz * ez;

    // Elevation tilts from nadir toward the horizontal direction
    const cosEl = Math.cos(elRad);
    const sinEl = Math.sin(elRad);
    const bx = cosEl * nadirX + sinEl * hx;
    const by = cosEl * nadirY + sinEl * hy;
    const bz = cosEl * nadirZ + sinEl * hz;

    const ox = px + worldShift[0];
    const oy = py + worldShift[1];
    const oz = pz + worldShift[2];

    this.computeFrustumCorners_(bx, by, bz, ox, oy, oz, this.nearDistance, this.farDistance);
  }

  private computeFrustumCorners_(dx: number, dy: number, dz: number, originX: number, originY: number, originZ: number, nearDist: number, farDist: number) {
    // Build orthonormal basis perpendicular to the boresight direction.
    // Use the satellite velocity vector so that 0° roll aligns the frustum's
    // "up" with the velocity direction (direction of travel).
    let refX = 0;
    let refY = 1;
    let refZ = 0;
    let hasVelocityRef = false;

    const velocityData = ServiceLocator.getDotsManager()?.velocityData;
    const vIdx = Number(this.obj.id) * 3;

    if (velocityData && vIdx + 2 < velocityData.length) {
      const vx = velocityData[vIdx];
      const vy = velocityData[vIdx + 1];
      const vz = velocityData[vIdx + 2];

      // Use -velocity as reference so cross-product math yields up = velocity projection.
      // Verify the cross product has sufficient magnitude (fails when velocity is
      // parallel to boresight or zero).
      const nvx = -vx;
      const nvy = -vy;
      const nvz = -vz;
      const cx = dy * nvz - dz * nvy;
      const cy = dz * nvx - dx * nvz;
      const cz = dx * nvy - dy * nvx;

      if (cx * cx + cy * cy + cz * cz > 1e-12) {
        refX = nvx;
        refY = nvy;
        refZ = nvz;
        hasVelocityRef = true;
      }
    }

    if (!hasVelocityRef) {
      // Fallback: arbitrary reference when velocity is unavailable or degenerate
      refX = 0;
      refY = 1;
      refZ = 0;
      if (Math.abs(dy) > 0.9) {
        refX = 1;
        refY = 0;
        refZ = 0;
      }
    }

    // right = normalize(cross(d, ref))
    let rx = dy * refZ - dz * refY;
    let ry = dz * refX - dx * refZ;
    let rz = dx * refY - dy * refX;
    const rLen = Math.sqrt(rx * rx + ry * ry + rz * rz);

    rx /= rLen;
    ry /= rLen;
    rz /= rLen;

    // up = cross(d, right)
    let ux = dy * rz - dz * ry;
    let uy = dz * rx - dx * rz;
    let uz = dx * ry - dy * rx;

    // Apply roll rotation about boresight
    if (this.rollAngle !== 0) {
      const rollRad = (this.rollAngle * Math.PI) / 180;
      const cosR = Math.cos(rollRad);
      const sinR = Math.sin(rollRad);

      const newRx = cosR * rx + sinR * ux;
      const newRy = cosR * ry + sinR * uy;
      const newRz = cosR * rz + sinR * uz;

      ux = -sinR * rx + cosR * ux;
      uy = -sinR * ry + cosR * uy;
      uz = -sinR * rz + cosR * uz;

      rx = newRx;
      ry = newRy;
      rz = newRz;
    }

    // Compute half-extents
    const hFovRad = (this.horizontalFov * Math.PI) / 180;
    const vFovRad = (this.verticalFov * Math.PI) / 180;
    const nearHalfW = nearDist * Math.tan(hFovRad);
    const nearHalfH = nearDist * Math.tan(vFovRad);
    const farHalfW = farDist * Math.tan(hFovRad);
    const farHalfH = farDist * Math.tan(vFovRad);

    // Compute plane centers along boresight
    const ncX = originX + dx * nearDist;
    const ncY = originY + dy * nearDist;
    const ncZ = originZ + dz * nearDist;

    const fcX = originX + dx * farDist;
    const fcY = originY + dy * farDist;
    const fcZ = originZ + dz * farDist;

    // Near plane: TL=0, TR=1, BR=2, BL=3
    this.setVertex_(0, ncX - nearHalfW * rx + nearHalfH * ux, ncY - nearHalfW * ry + nearHalfH * uy, ncZ - nearHalfW * rz + nearHalfH * uz);
    this.setVertex_(1, ncX + nearHalfW * rx + nearHalfH * ux, ncY + nearHalfW * ry + nearHalfH * uy, ncZ + nearHalfW * rz + nearHalfH * uz);
    this.setVertex_(2, ncX + nearHalfW * rx - nearHalfH * ux, ncY + nearHalfW * ry - nearHalfH * uy, ncZ + nearHalfW * rz - nearHalfH * uz);
    this.setVertex_(3, ncX - nearHalfW * rx - nearHalfH * ux, ncY - nearHalfW * ry - nearHalfH * uy, ncZ - nearHalfW * rz - nearHalfH * uz);

    // Far plane: TL=4, TR=5, BR=6, BL=7
    this.setVertex_(4, fcX - farHalfW * rx + farHalfH * ux, fcY - farHalfW * ry + farHalfH * uy, fcZ - farHalfW * rz + farHalfH * uz);
    this.setVertex_(5, fcX + farHalfW * rx + farHalfH * ux, fcY + farHalfW * ry + farHalfH * uy, fcZ + farHalfW * rz + farHalfH * uz);
    this.setVertex_(6, fcX + farHalfW * rx - farHalfH * ux, fcY + farHalfW * ry - farHalfH * uy, fcZ + farHalfW * rz - farHalfH * uz);
    this.setVertex_(7, fcX - farHalfW * rx - farHalfH * ux, fcY - farHalfW * ry - farHalfH * uy, fcZ - farHalfW * rz - farHalfH * uz);
  }

  private setVertex_(index: number, x: number, y: number, z: number) {
    const i = index * 3;

    this.vertices_[i] = x;
    this.vertices_[i + 1] = y;
    this.vertices_[i + 2] = z;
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
    // 8 vertices x 3 components
    this.vertices_ = new Float32Array(8 * 3);

    // 6 faces x 2 triangles x 3 indices = 36
    this.indices_ = new Uint16Array([
      // Near face
      0, 2, 1, 0, 3, 2,
      // Far face
      4, 5, 6, 4, 6, 7,
      // Top face
      0, 1, 5, 0, 5, 4,
      // Bottom face
      3, 6, 2, 3, 7, 6,
      // Left face
      0, 4, 7, 0, 7, 3,
      // Right face
      1, 2, 6, 1, 6, 5,
    ]);
  }
}
