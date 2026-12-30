/* eslint-disable camelcase */

import { CameraType } from '@app/engine/camera/camera-type';
import { FeatureProviders } from '@app/engine/core/feature-providers';
import { Scene } from '@app/engine/core/scene';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { DetailedSensor } from '@app/engine/sensors/DetailedSensor';
import { Degrees, GreenwichMeanSiderealTime, Kilometers, RADIUS_OF_EARTH, rae2eci } from '@ootk/src/main';
import { mat4, vec3 } from 'gl-matrix';
import type { SurfaceLayer } from '../three/surface-layer';
import type { FlatCoverage, SurfaceShape } from '../three/surface-types';
import { SurfaceMesh } from './surface-mesh';

interface SurfaceMeshParams {
  azStart: Degrees;
  azEnd: Degrees;
  elStart: Degrees;
  elEnd: Degrees;
  rngStart: Kilometers;
  rngEnd: Kilometers;
  azSegments: number;
  elSegments: number;
  reverse?: boolean;
}

const DEG2RAD = Math.PI / 180;
const VOLUME_ALPHA = 0.15;
/** One layer on the flat map; in 3D the front and back of the volume overlap. */
const FLAT_MAP_ALPHA = 0.28;

export class SensorFovMesh extends SurfaceMesh {
  private readonly azimuthSegments = 32;
  private readonly elevationSegments = 16;
  private readonly rangeSegments = 16;
  sensor: DetailedSensor;

  private readonly mvMatrix_ = mat4.create();
  private readonly NUM_BUCKETS = 100;
  private sortedIndices: number[] = [];
  private volumeShape_: SurfaceShape | null = null;
  private bottomShape_: SurfaceShape | null = null;
  private flatPanX_: number | undefined;
  private flatShape_: SurfaceShape | null = null;
  /**
   * A typed array that stores the indices for the bottom part of the sensor field of view mesh.
   * This is used when wanting to display on the bottom of the sensor.
   */
  protected indiciesBottom_: Uint16Array;

  constructor(sensor: DetailedSensor) {
    super();

    this.sensor = sensor;
  }

  update(gmst: GreenwichMeanSiderealTime) {
    if (!this.isLoaded_) {
      return;
    }

    mat4.fromZRotation(this.mvMatrix_, gmst);
  }

  draw(surfaces: SurfaceLayer, color: [number, number, number, number]) {
    if (!this.isLoaded_) {
      return;
    }

    const isFovDrawn = FeatureProviders.fieldOfView?.isActive() ?? false;
    const isSurvFenceDrawn = FeatureProviders.surveillanceFence?.isActive() ?? false;
    const isStfCreated = ServiceLocator.getSensorManager().stfSensors.length > 0;

    if (!isFovDrawn && !isSurvFenceDrawn && !isStfCreated) {
      return;
    }

    const isFlatMap = ServiceLocator.getMainCamera().cameraType === CameraType.FLAT_MAP;
    const isFullVolume = isFovDrawn || this.sensor.isVolumetric;

    this.drawSurface_(surfaces, color, isFlatMap, isFullVolume);
  }

  private drawSurface_(surfaces: SurfaceLayer, [r, g, b]: readonly number[], isFlatMap: boolean, isFullVolume: boolean): void {
    if (isFlatMap) {
      this.flatShape_ ??= { vertices: new Float32Array(12), indices: new Uint16Array([0, 1, 2, 2, 1, 3]), version: 0 };
      const panX = ServiceLocator.getMainCamera().flatMapPanX;

      // Each pane can have a different pan. A left edge of zero is a valid first view.
      if (panX !== this.flatPanX_) {
        this.flatPanX_ = panX;
        SensorFovMesh.writeFlatMapQuad_(this.flatShape_.vertices, panX);
        this.flatShape_.version++;
      }
      surfaces.surface(this.flatShape_, { color: [r, g, b, FLAT_MAP_ALPHA], coverage: this.getFlatCoverage_(isFullVolume) });

      return;
    }
    surfaces.surface(this.shapeOf_(isFullVolume), { color: [r, g, b, VOLUME_ALPHA], matrix: this.mvMatrix_, shift: Scene.getInstance().worldShift });
  }

  private shapeOf_(isFullVolume: boolean): SurfaceShape {
    if (isFullVolume) {
      this.volumeShape_ ??= { vertices: this.vertices_, indices: new Uint16Array(this.sortedIndices), version: 0 };

      return this.volumeShape_;
    }
    this.bottomShape_ ??= { vertices: this.vertices_, indices: this.indiciesBottom_ ?? new Uint16Array(0), version: 0 };

    return this.bottomShape_;
  }

  /** The limits that decide which ground points are covered on the flat map */
  private getFlatCoverage_(isFullVolume: boolean): FlatCoverage {
    const { minAz, azRange, minEl, maxEl, minRange, maxRange } = this.getSensorFovParams_();

    return {
      sensorLatLon: [this.sensor.lat * DEG2RAD, this.sensor.lon * DEG2RAD],
      azLimits: [minAz, this.sensor.maxAz - minAz >= 360 ? 360 : azRange],
      // The bottom-only footprint (surveillance fence, STF) is the subpoint set of the minimum-elevation surface
      elLimits: [minEl, isFullVolume ? maxEl : minEl],
      rngLimits: [minRange, maxRange],
    };
  }

  /** Three map widths around the camera, so a panned view never shows an edge; the shader wraps longitude */
  private static writeFlatMapQuad_(vertices: Float32Array, camX: number): void {
    const mapW = 2 * Math.PI * RADIUS_OF_EARTH;
    const x0 = camX - 1.5 * mapW;
    const x1 = camX + 1.5 * mapW;
    const yTop = (Math.PI / 2) * RADIUS_OF_EARTH;
    const z = 0.01;

    vertices.set([x0, -yTop, z, x1, -yTop, z, x0, yTop, z, x1, yTop, z]);
  }

  protected verticesTmp_: number[] = [];
  protected indicesTmp_: number[] = [];
  protected vertexCount_ = 0;

  private createHorzGeometry({ azStart, azEnd, elStart, elEnd, rngStart, rngEnd, azSegments, elSegments, reverse = false }: SurfaceMeshParams) {
    const startIndex = this.vertexCount_;

    this.createHorzVertices_({ azSegments, azStart, azEnd, elSegments, elStart, elEnd, rngStart, rngEnd, startIndex });
    this.createHorzIndices_(azSegments, elSegments, startIndex, reverse);
  }

  /**
   * Adds a skirt joining the sensor location to a ring of already-created vertices, so a high minimum
   * elevation still reads as a cone instead of a floating ring.
   * @param ringStart Vertex index of the first ring vertex
   * @param ringLength Number of ring vertices
   * @param stride Distance in vertex indices between neighbouring ring vertices
   */
  private createBottomCone_(ringStart: number, ringLength: number, stride: number) {
    const apex = rae2eci({ az: 0 as Degrees, el: 0 as Degrees, rng: 0 as Kilometers }, this.sensor, 0);
    const apexIndex = this.vertexCount_;

    this.verticesTmp_.push(apex.x, apex.y, apex.z);
    this.vertexCount_++;

    for (let k = 0; k < ringLength - 1; k++) {
      this.indicesTmp_.push(apexIndex, ringStart + (k + 1) * stride, ringStart + k * stride);
    }
    // Close the fan between the last and first ring vertices
    this.indicesTmp_.push(apexIndex, ringStart, ringStart + (ringLength - 1) * stride);
  }

  private createHorzIndices_(azSegments: number, elSegments: number, startIndex: number, reverse: boolean) {
    for (let i = 0; i < azSegments; i++) {
      for (let j = 0; j < elSegments; j++) {
        const a = startIndex + i * (elSegments + 1) + j;
        const b = a + elSegments + 1;
        const c = a + 1;
        const d = b + 1;

        if (reverse) {
          this.indicesTmp_.push(a, c, b);
          this.indicesTmp_.push(b, c, d);
        } else {
          this.indicesTmp_.push(a, b, c);
          this.indicesTmp_.push(b, d, c);
        }
      }
    }
  }

  private createHorzVertices_({ azSegments, azStart, azEnd, elSegments, elStart, elEnd, rngStart, rngEnd, startIndex }) {
    for (let i = 0; i <= azSegments; i++) {
      let az = (azStart + (i / azSegments) * (azEnd - azStart)) as Degrees;

      for (let j = 0; j <= elSegments; j++) {
        let el = (elStart + (j / elSegments) * (elEnd - elStart)) as Degrees;
        const rng = rngStart + (j / elSegments) * (rngEnd - rngStart);

        // Handle elevations above 90 degrees
        if (el > 90) {
          el = (180 - el) as Degrees;
          az = (az + 180) as Degrees;
          if (az > 360) {
            az = (az - 360) as Degrees;
          }
        }

        const eci = rae2eci({ az, el, rng }, this.sensor, 0);

        this.verticesTmp_.push(eci.x, eci.y, eci.z);
        this.vertexCount_++;

        if (i < azSegments && j < elSegments) {
          const a = startIndex + i * (elSegments + 1) + j;
          const b = a + elSegments + 1;

          this.indicesTmp_.push(a, b, a + 1);
          this.indicesTmp_.push(b, b + 1, a + 1);
        }
      }
    }
  }

  /**
   * This creates the left and right walls of the radar dome.
   * The first vertex is at minimum range, elevation, and a fixed azimuth
   * The second is at maximum range, minimum elevation, and a fixed azimuth
   * It then continues climbing in elevation until it reaches the maximum elevation
   * The last vertex is at maximum range, maximum elevation, and a fixed azimuth
   */
  private createVertGeometry_(az: Degrees, elStart: Degrees, elEnd: Degrees, rngStart: Kilometers, rngEnd: Kilometers, elSegments: number, reverse = false) {
    const startIndex = this.vertexCount_;

    this.createVertVertices_(elSegments, elStart, elEnd, az, rngEnd, rngStart, startIndex);
    this.createVertIndices_(elSegments, startIndex, reverse);
  }

  private createVertIndices_(elSegments: number, startIndex: number, reverse: boolean) {
    for (let i = 0; i < elSegments; i++) {
      for (let j = 0; j < 1; j++) {
        const a = startIndex + i * (1 + 1) + j;
        const b = a + 1 + 1;
        const c = a + 1;
        const d = b + 1;

        if (reverse) {
          this.indicesTmp_.push(a, c, b);
          this.indicesTmp_.push(b, c, d);
        } else {
          this.indicesTmp_.push(a, b, c);
          this.indicesTmp_.push(b, d, c);
        }
      }
    }
  }

  private createVertVertices_(elSegments: number, elStart: Degrees, elEnd: Degrees, az: Degrees, rngEnd: Kilometers, rngStart: Kilometers, startIndex: number) {
    for (let i = 0; i <= elSegments; i++) {
      let el = (elStart + (i / elSegments) * (elEnd - elStart)) as Degrees;
      let localAz = az;

      // Handle elevations above 90 degrees
      if (el > 90) {
        el = (180 - el) as Degrees;
        localAz = (localAz + 180) as Degrees;
        if (localAz > 360) {
          localAz = (localAz - 360) as Degrees;
        }
      }

      for (let j = 0; j <= 1; j++) {
        const rng = j ? rngEnd : rngStart;

        const eci = rae2eci({ az: localAz, el, rng }, this.sensor, 0);

        this.verticesTmp_.push(eci.x, eci.y, eci.z);
        this.vertexCount_++;

        if (i < 1 && j < 1) {
          const a = startIndex + i * (1 + 1) + j;
          const b = a + 1 + 1;

          this.indicesTmp_.push(a, b, a + 1);
          this.indicesTmp_.push(b, b + 1, a + 1);
        }
      }
    }
  }

  initGeometry_() {
    const { maxEl, minAz, maxAz, azRange, minEl, minRange, maxRange } = this.getSensorFovParams_();

    if (maxEl <= 90) {
      // 1. Bottom surface
      this.createHorzGeometry({
        azStart: minAz,
        azEnd: maxAz,
        elStart: minEl,
        elEnd: minEl,
        rngStart: minRange,
        rngEnd: maxRange,
        azSegments: this.azimuthSegments,
        elSegments: this.rangeSegments,
      });

      this.indiciesBottom_ = new Uint16Array(this.indicesTmp_);

      // Steep minimum elevations leave the bottom surface hovering, so skirt it down to the sensor
      if (minEl > 20 && azRange >= 360) {
        this.createBottomCone_(0, this.azimuthSegments + 1, this.rangeSegments + 1);
      }
    }

    // 2. Left side (if not 360 degrees)
    if (azRange < 360) {
      this.createVertGeometry_(minAz, minEl, maxEl, minRange, maxRange, this.elevationSegments, true);
    }

    // 3. Right side (if not 360 degrees)
    if (azRange < 360) {
      this.createVertGeometry_(maxAz, minEl, maxEl, minRange, maxRange, this.elevationSegments);
    }

    /*
     * Beyond 90 degrees elevation the mesh criss-crosses itself, this will
     * be fixed with an update to ootk where the elevation is ajusted to
     * a reference boresight elevation
     */
    if (maxEl <= 90) {
      // 4. Back side
      this.createHorzGeometry({
        azStart: minAz,
        azEnd: maxAz,
        elStart: minEl,
        elEnd: maxEl,
        rngStart: minRange,
        rngEnd: minRange,
        azSegments: this.azimuthSegments,
        elSegments: this.elevationSegments,
        reverse: true,
      });

      // 5. Front side
      this.createHorzGeometry({
        azStart: minAz,
        azEnd: maxAz,
        elStart: minEl,
        elEnd: maxEl,
        rngStart: maxRange,
        rngEnd: maxRange,
        azSegments: this.azimuthSegments,
        elSegments: this.elevationSegments,
      });

      // 6. Top surface
      this.createHorzGeometry({
        azStart: minAz,
        azEnd: maxAz,
        elStart: maxEl,
        elEnd: maxEl,
        rngStart: minRange,
        rngEnd: maxRange,
        azSegments: this.azimuthSegments,
        elSegments: this.rangeSegments,
      });
    }

    this.vertices_ = new Float32Array(this.verticesTmp_);
    this.indices_ = new Uint16Array(this.indicesTmp_);
  }

  sortFacesByDistance(camPos: vec3): void {
    const buckets: number[][] = new Array(this.NUM_BUCKETS).fill(null).map(() => []);
    const faceCenters: vec3[] = [];

    // Pre-compute face centers
    for (let i = 0; i < this.indices_.length; i += 3) {
      const centerX = (this.vertices_[this.indices_[i] * 3] + this.vertices_[this.indices_[i + 1] * 3] + this.vertices_[this.indices_[i + 2] * 3]) / 3;
      const centerY = (this.vertices_[this.indices_[i] * 3 + 1] + this.vertices_[this.indices_[i + 1] * 3 + 1] + this.vertices_[this.indices_[i + 2] * 3 + 1]) / 3;
      const centerZ = (this.vertices_[this.indices_[i] * 3 + 2] + this.vertices_[this.indices_[i + 1] * 3 + 2] + this.vertices_[this.indices_[i + 2] * 3 + 2]) / 3;

      faceCenters.push(vec3.fromValues(centerX, centerY, centerZ));
    }

    // Find min and max distances
    let minDist = Infinity;
    let maxDist = -Infinity;

    faceCenters.forEach((center) => {
      const dist = vec3.squaredDistance(center, camPos);

      minDist = Math.min(minDist, dist);
      maxDist = Math.max(maxDist, dist);
    });

    // Distribute faces into buckets
    const bucketSize = (maxDist - minDist) / this.NUM_BUCKETS;

    for (let i = 0; i < this.indices_.length; i += 3) {
      const dist = vec3.squaredDistance(faceCenters[i / 3], camPos);
      const bucketIndex = Math.min(Math.floor((dist - minDist) / bucketSize), this.NUM_BUCKETS - 1);

      buckets[bucketIndex].push(this.indices_[i], this.indices_[i + 1], this.indices_[i + 2]);
    }

    // Concatenate buckets from far to near
    this.sortedIndices = buckets.reduceRight((acc, bucket) => acc.concat(bucket), []);
  }

  private getSensorFovParams_() {
    const minRange = this.sensor.minRng;
    const maxRange = this.sensor.maxRng;
    const minEl = this.sensor.minEl;
    const maxEl = this.sensor.maxEl;
    let minAz = this.sensor.minAz;

    if (this.sensor.minAz > this.sensor.maxAz) {
      minAz = (this.sensor.minAz - 360) as Degrees;
    }
    const maxAz = this.sensor.maxAz;

    let azRange = maxAz - minAz;

    if (azRange < 0) {
      azRange += 360;
    }

    return { maxEl, minAz, maxAz, azRange, minEl, minRange, maxRange };
  }
}
