/* eslint-disable camelcase */
import { CameraType } from '@app/engine/camera/camera-type';
import { Scene } from '@app/engine/core/scene';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { crossTrackEdgesInto, lookHalfAngleForSwathWidth } from '@ootk/src/main';
import type { SurfaceLayer } from '../three/surface-layer';
import { SurfaceMesh } from './surface-mesh';
import { liftSurfacePoint } from './swath-mesh';

/** Earth's sidereal rotation rate (rad/s). */
const EARTH_ROTATION_RAD_PER_SEC_ = 7.2921159e-5;

/**
 * Instantaneous imaging fan: one triangle from the satellite to the two nadir-swath edges,
 * recomputed every frame from the dot position and velocity with no allocation (same
 * world-shifted float64 path as ConeMesh). Hidden in flat-map mode.
 */
export class SwathFanMesh extends SurfaceMesh {
  /** Catalog id of the satellite the fan follows. */
  objId: number;
  /** Nadir half-angle (rad) of a fixed-FOV sensor. */
  halfAngleRad: number;
  /** Constant ground width (km) of a width-mode swath; NaN uses {@link halfAngleRad} (see SwathParams.swathKm). */
  swathKm = Number.NaN;
  liftKm: number;
  color: [number, number, number, number];
  /** False until update() has produced a valid triangle. */
  isValid = false;

  private readonly edges_ = new Float64Array(6);

  constructor(objId: number, halfAngleRad: number, liftKm: number, color: [number, number, number, number]) {
    super();
    this.objId = objId;
    this.halfAngleRad = halfAngleRad;
    this.liftKm = liftKm;
    this.color = color;
  }

  /** The 9-float vertex array (satellite, left edge, right edge), reused every frame. */
  get vertices(): Float32Array {
    return this.vertices_;
  }

  initGeometry_(): void {
    this.vertices_ = new Float32Array(9);
    this.indices_ = new Uint16Array([0, 1, 2]);
  }

  update(): void {
    this.isValid = false;
    if (!this.isLoaded_) {
      return;
    }
    const dotsManager = ServiceLocator.getDotsManager();
    const pos = dotsManager?.positionData;
    const vel = dotsManager?.velocityData;
    const i3 = this.objId * 3;

    if (!pos || !vel || i3 + 2 >= pos.length || i3 + 2 >= vel.length) {
      return;
    }
    const rx = pos[i3];
    const ry = pos[i3 + 1];
    const rz = pos[i3 + 2];

    if (rx === 0 && ry === 0 && rz === 0) {
      return;
    }
    /*
     * The ribbon is built from Earth-fixed velocity, so use the velocity relative to the
     * rotating Earth here too: v_rel = v - w x r with w = (0, 0, omega). The ellipsoid is
     * symmetric about z, so the geometry is identical in TEME.
     */
    const vx = vel[i3] + EARTH_ROTATION_RAD_PER_SEC_ * ry;
    const vy = vel[i3 + 1] - EARTH_ROTATION_RAD_PER_SEC_ * rx;
    const vz = vel[i3 + 2];
    const edges = this.edges_;

    const half = Number.isFinite(this.swathKm) ? lookHalfAngleForSwathWidth(rx, ry, rz, this.swathKm) : this.halfAngleRad;

    if (!Number.isFinite(half) || crossTrackEdgesInto(rx, ry, rz, vx, vy, vz, half, edges) === -1) {
      return;
    }
    const shift = Scene.getInstance().worldShift;
    const v = this.vertices_;

    v[0] = rx + shift[0];
    v[1] = ry + shift[1];
    v[2] = rz + shift[2];
    liftSurfacePoint(edges[0], edges[1], edges[2], this.liftKm, edges, 0);
    liftSurfacePoint(edges[3], edges[4], edges[5], this.liftKm, edges, 3);
    v[3] = edges[0] + shift[0];
    v[4] = edges[1] + shift[1];
    v[5] = edges[2] + shift[2];
    v[6] = edges[3] + shift[0];
    v[7] = edges[4] + shift[1];
    v[8] = edges[5] + shift[2];

    this.isValid = true;
  }

  draw(surfaces: SurfaceLayer): void {
    if (!this.isLoaded_ || !this.isValid || ServiceLocator.getMainCamera().cameraType === CameraType.FLAT_MAP) {
      return;
    }
    surfaces.fill(this.vertices_, this.indices_, this.color);
  }
}
