/* eslint-disable camelcase */
import { CameraType } from '@app/engine/camera/camera-type';
import { Scene } from '@app/engine/core/scene';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { liftToEllipsoid } from '@ootk/src/main';
import { mat4 } from 'gl-matrix';
import type { SurfaceLayer } from '../three/surface-layer';
import type { SurfaceShape } from '../three/surface-types';
import { projectSwath } from './flat-map-swath';
import { MAP_WIDTH } from './flat-map-vertices';
import { SurfaceMesh } from './surface-mesh';

/** Which strip a draw range belongs to: the nadir swath or the field of regard. */
export type SwathStripKind = 'nadir' | 'regard';

/** One triangle strip inside a {@link SwathMesh} vertex buffer. */
export interface SwathDrawRange {
  /** First vertex of the strip. */
  first: number;
  /** Vertex count (2 per sample: left, right). */
  count: number;
  kind: SwathStripKind;
  /** False for samples whose sub-point is below the minimum Sun elevation. */
  lit: boolean;
}

/** RGBA colours used by the swath layer. */
export interface SwathColors {
  nadir: [number, number, number, number];
  regard: [number, number, number, number];
  fan: [number, number, number, number];
}

/** Alpha multiplier for strips whose sub-point is in darkness. */
export const SWATH_UNLIT_ALPHA_SCALE = 0.4;

const WHITE = [1, 1, 1, 1];
const liftIn_ = { x: 0, y: 0, z: 0 };
const liftOut_ = { x: 0, y: 0, z: 0 };

/**
 * Raises a WGS84 surface point `liftKm` above the ellipsoid along its geodetic normal, writing into
 * `out` at `o`. The geometry is computed on the ellipsoid (true widths) and the globe is drawn on
 * the same ellipsoid, so the point keeps its geodetic latitude/longitude and sits on the right
 * texture pixel. (The old version kept the geocentric direction and rescaled to the 6371 km
 * sphere, which moved points up to 0.19 deg equatorward against the texture.)
 */
export const liftSurfacePoint = (x: number, y: number, z: number, liftKm: number, out: Float32Array | Float64Array, o: number): void => {
  liftIn_.x = x;
  liftIn_.y = y;
  liftIn_.z = z;
  liftToEllipsoid(liftIn_, liftKm, liftOut_);

  out[o] = liftOut_.x;
  out[o + 1] = liftOut_.y;
  out[o + 2] = liftOut_.z;
};

/**
 * Static ground-swath ribbon: Earth-fixed (ECEF) triangle strips, built on demand by
 * {@link SwathMeshFactory} and rotated to the inertial render frame by the current GMST.
 * The Three.js layer reuses the indexed geometry until the path or colors change.
 * Flat views reuse a separately projected ribbon.
 */
export class SwathMesh extends SurfaceMesh {
  /** Uint16 index space caps a mesh at 65k vertices; the plan keeps each well under it. */
  static readonly MAX_VERTICES = 32000;

  /** Draw ranges, in draw order (field of regard before nadir so nadir sits on top). */
  ranges: SwathDrawRange[] = [];
  /** Vertices currently held in the active ribbon. */
  vertexCount = 0;
  colors: SwathColors;

  private capacity_ = 0;
  private flatShape_: SurfaceShape | null = null;
  private shape_: SurfaceShape | null = null;
  private owner_: SurfaceLayer | null = null;
  /** The two colors that `shape_` was built with */
  private shapeColors_: number[] = [];
  private readonly matrix_ = mat4.create();

  constructor(colors: SwathColors) {
    super();
    this.colors = colors;
  }

  initGeometry_(): void {
    this.vertices_ = new Float32Array(0);
    this.indices_ = new Uint16Array(0);
  }

  /** Ribbon vertices (ECEF km, 3 per vertex). */
  get vertices(): Float32Array {
    return this.vertices_;
  }

  /**
   * Replace the ribbon. `vertices` holds `vertexCount` ECEF positions; the mesh keeps its own
   * copy and only reallocates its vertex array when the new geometry outgrows it.
   */
  setGeometry(vertices: Float32Array, vertexCount: number, ranges: SwathDrawRange[]): void {
    if (vertexCount > SwathMesh.MAX_VERTICES) {
      throw new Error(`SwathMesh holds at most ${SwathMesh.MAX_VERTICES} vertices`);
    }
    const floats = vertexCount * 3;
    const isGrown = floats > this.capacity_;

    if (isGrown) {
      this.vertices_ = new Float32Array(floats);
      this.capacity_ = floats;
    }
    this.vertices_.set(vertices.subarray(0, floats));
    this.vertexCount = vertexCount;
    this.ranges = ranges;

    this.releaseShape_();
  }

  clearGeometry(): void {
    this.vertexCount = 0;
    this.ranges = [];
    this.releaseShape_();
  }

  private releaseShape_(): void {
    if (this.shape_) {
      this.owner_?.release(this.shape_);
      if (this.flatShape_) {
        this.owner_?.release(this.flatShape_);
        this.flatShape_ = null;
      }
      this.owner_ = null;
      this.shape_ = null;
    }
  }

  /** The strips as triangles, with the color of each strip on its vertices. Strips share no vertices. */
  private toShape_(surfaces: SurfaceLayer): SurfaceShape {
    const wanted = [...this.colors.nadir, ...this.colors.regard];

    if (this.owner_ === surfaces && this.shape_ && wanted.every((value, i) => value === this.shapeColors_[i])) {
      return this.shape_;
    }
    this.releaseShape_();

    const colors = new Float32Array(this.vertexCount * 4);
    const indices: number[] = [];

    for (const { first, count, kind, lit } of this.ranges) {
      const [r, g, b, a] = this.colors[kind];

      for (let i = first; i < first + count; i++) {
        colors.set([r, g, b, lit ? a : a * SWATH_UNLIT_ALPHA_SCALE], i * 4);
      }
      for (let i = first; i < first + count - 2; i++) {
        indices.push(i, i + 1, i + 2);
      }
    }
    this.owner_ = surfaces;
    this.shapeColors_ = wanted;
    this.shape_ = { vertices: this.vertices_.subarray(0, this.vertexCount * 3), indices: new Uint16Array(indices), colors, version: 0 };

    return this.shape_;
  }

  draw(surfaces: SurfaceLayer): void {
    if (!this.isLoaded_ || this.vertexCount === 0) {
      return;
    }
    const camera = ServiceLocator.getMainCamera();
    const shape = this.toShape_(surfaces);
    if (camera.cameraType === CameraType.FLAT_MAP) {
      this.flatShape_ ??= projectSwath(shape);
      const offset = Math.round(camera.flatMapPanX / MAP_WIDTH) * MAP_WIDTH;
      surfaces.surface(this.flatShape_, { color: WHITE, shift: [offset, 0, 0] });
      return;
    }
    const gmst = ServiceLocator.getTimeManager().gmst;
    const worldShift = Scene.getInstance().worldShift;

    surfaces.surface(shape, { color: WHITE, matrix: mat4.fromZRotation(this.matrix_, gmst), shift: worldShift, isPulled: true });
  }
}
