import { RADIUS_OF_EARTH } from '@ootk/src/main';
import { abs, acos, atan, attribute, clamp, cos, Discard, dFdx, dFdy, Fn, float, max, min, positionGeometry, select, sin, sqrt, texture, uniform, vec4 } from 'three/tsl';
import * as THREE from 'three/webgpu';
import type { DepthNodes } from './depth-nodes';

/** Per-object values, read by the shared materials. */
export interface SurfaceData {
  color: THREE.Vector4;
  /** Sensor latitude and longitude in radians, azimuth start and width in degrees */
  coverageA: THREE.Vector4;
  /** Lowest and highest elevation in degrees, shortest and longest range in kilometers */
  coverageB: THREE.Vector4;
}

export type SurfaceKind = 'fill' | 'plain' | 'vertexColors' | 'image' | 'coverage';

/** One step of a 24-bit depth buffer */
const DEPTH_STEP = 2 ** -24;
const RAD2DEG = 180 / Math.PI;

const perObject = (pick: (data: SurfaceData) => THREE.Vector4) =>
  uniform(new THREE.Vector4()).onObjectUpdate(({ object }) => pick((object as THREE.Object3D).userData as SurfaceData));

/**
 * Is some point straight above this map pixel inside the sensor's azimuth, elevation and range limits? The map stays a
 * sphere on purpose, as in `SensorFovMesh`: the difference to WGS84 is far below a pixel there.
 */
const isCovered = Fn(([a, b]: [THREE.Node<'vec4'>, THREE.Node<'vec4'>]) => {
  const earth = float(RADIUS_OF_EARTH);
  const lat0 = a.x;
  const lon = positionGeometry.x.div(earth);
  const lat = positionGeometry.y.div(earth);
  const dLon = lon.sub(a.y);
  const cosTheta = sin(lat0)
    .mul(sin(lat))
    .add(cos(lat0).mul(cos(lat)).mul(cos(dLon)));
  const theta = acos(clamp(cosTheta, -1, 1)).toVar();
  const azimuth = atan(
    sin(dLon).mul(cos(lat)),
    cos(lat0)
      .mul(sin(lat))
      .sub(sin(lat0).mul(cos(lat)).mul(cos(dLon)))
  ).mul(RAD2DEG);

  const isInAzimuth = (degrees: THREE.Node<'float'>) => a.w.greaterThanEqual(360).or(degrees.sub(a.z).mod(360).lessThanEqual(a.w));
  // Elevation, seen from the sensor, of the point at distance rho from Earth's center
  const elevationAt = (rho: THREE.Node<'float'>) => atan(rho.mul(cos(theta)).sub(earth), rho.mul(sin(theta))).mul(RAD2DEG);
  const rhoAtRange = (range: THREE.Node<'float'>) => {
    const s = earth.mul(sin(theta));

    return earth.mul(cos(theta)).add(sqrt(max(range.mul(range).sub(s.mul(s)), 0)));
  };
  const groundRange = earth.mul(2).mul(sin(theta.mul(0.5)));
  const lowest = elevationAt(select(b.z.lessThanEqual(groundRange), earth, rhoAtRange(b.z))).toVar();
  const highest = elevationAt(rhoAtRange(b.w)).toVar();
  const isInWindow = (from: THREE.Node<'float'>, to: THREE.Node<'float'>) => b.w.greaterThanEqual(groundRange).and(max(lowest, from).lessThanEqual(min(highest, to)));

  const direct = isInAzimuth(azimuth).and(isInWindow(b.x, min(b.y, 90)));
  // Limits past 90 degrees look back over the zenith, toward the opposite azimuth.
  const overZenith = b.y
    .greaterThan(90)
    .and(isInAzimuth(azimuth.add(180)))
    .and(isInWindow(float(180).sub(b.y), float(90)));
  const isAtSensor = b.y.greaterThanEqual(89.9).and(b.z.lessThanEqual(b.w));

  return select(theta.lessThan(1e-5), isAtSensor, direct.or(overZenith));
});

/**
 * The rule of `gl.polygonOffset(-1, -1)`, which has no effect on depth written by the shader: pull the surface toward the
 * camera by its own slope. A fixed distance is not enough for a shape on the ground seen at a low angle.
 */
const pullForward = Fn(([depth]: [THREE.Node<'float'>]) => {
  const d = depth.toVar();

  return d.sub(max(abs(dFdx(d)), abs(dFdy(d)))).sub(DEPTH_STEP);
});

/** One material per kind of drawing. Objects share them, so a new object needs no new shader. */
export class SurfaceMaterials {
  private readonly cache_ = new Map<string, THREE.NodeMaterial>();
  private readonly color_ = perObject((data) => data.color);
  private readonly coverageA_ = perObject((data) => data.coverageA);
  private readonly coverageB_ = perObject((data) => data.coverageB);

  constructor(private readonly depth_: DepthNodes) {}

  get(kind: SurfaceKind, isOnTop: boolean, isPulled: boolean, image?: THREE.Texture, isGround = false): THREE.NodeMaterial {
    if (image) {
      return this.create_(kind, isOnTop, isPulled, image, isGround);
    }
    const key = `${kind}|${isOnTop}|${isPulled}|${isGround}`;
    let material = this.cache_.get(key);

    if (!material) {
      material = this.create_(kind, isOnTop, isPulled, undefined, isGround);
      this.cache_.set(key, material);
    }

    return material;
  }

  private create_(kind: SurfaceKind, isOnTop: boolean, isPulled: boolean, image?: THREE.Texture, isGround = false): THREE.NodeMaterial {
    const material = new THREE.NodeMaterial();

    material.transparent = true;
    material.depthWrite = false;
    material.depthTest = !isOnTop;
    material.depthFunc = THREE.LessEqualDepth;
    material.side = THREE.DoubleSide;
    material.forceSinglePass = true;
    // The engine's gl.blendFunc(SRC_ALPHA, ONE_MINUS_SRC_ALPHA)
    material.blending = THREE.CustomBlending;
    material.blendSrc = THREE.SrcAlphaFactor;
    material.blendDst = THREE.OneMinusSrcAlphaFactor;
    material.fragmentNode = this.colorOf_(kind, image);
    // Streamed terrain is pulled forward by 0.05%. Allow another 0.05% for the
    // chords of ground polygons. The flat map uses plain depth and ignores wScale.
    const depth = this.depth_.logDepth({ wScale: isGround ? 0.999 : 1 });

    material.depthNode = isPulled || isGround ? pullForward(depth) : depth;

    return material;
  }

  private colorOf_(kind: SurfaceKind, image?: THREE.Texture): THREE.Node<'vec4'> {
    switch (kind) {
      case 'fill':
        return attribute('color', 'vec4');
      case 'vertexColors':
        return attribute('color', 'vec4').mul(this.color_);
      case 'image':
        return texture(image!).mul(this.color_);
      case 'coverage':
        return Fn(() => {
          const isOffMap = positionGeometry.y.abs().greaterThan((Math.PI / 2) * RADIUS_OF_EARTH);

          Discard(isOffMap.or(isCovered(this.coverageA_, this.coverageB_).not()));

          return this.color_;
        })();
      default:
        return vec4(this.color_);
    }
  }
}
