import { WGS84_GLSL_CONSTANTS } from '@app/engine/rendering/shaders/wgs84-glsl';
import { RADIUS_OF_EARTH } from '@ootk/src/main';
import {
  abs,
  atan,
  attribute,
  cameraProjectionMatrix,
  cameraViewMatrix,
  cos,
  Discard,
  Fn,
  float,
  fwidth,
  int,
  ivec2,
  length,
  mod,
  select,
  sin,
  textureLoad,
  uniform,
  varying,
  vec3,
  vec4,
  vertexIndex,
} from 'three/tsl';
import * as THREE from 'three/webgpu';
import type { DepthNodes } from './depth-nodes';
import type { LineView } from './line-types';
import type { PathStore } from './path-store';

type Vec3Node = THREE.Node<'vec3'>;
type FloatNode = THREE.Node<'float'>;

/** The part of a texture node that reads single texels. The three.js types only know float coordinates. */
interface PointsNode {
  value: THREE.Texture;
  sample(texel: THREE.Node<'ivec2'>): { depth(layer: THREE.Node<'int'>): THREE.Node<'vec4'> };
}

export type LineMode = LineView['mode'];

const MAP_WIDTH = 2 * Math.PI * RADIUS_OF_EARTH;
/** Points farther away than this are not drawn on the flat map and in the polar view. */
const FLAT_LIMIT_KM = 1e7;
const POLAR_LIMIT_KM = 1e8;
/** Above the map */
const FLAT_Z = 10;
const POLAR_Z = 0.1;
/** Outside the picture on every side */
const NOWHERE = vec4(2, 2, 2, 1);

/** `geodeticLatitude` of the engine shaders */
export const geodeticLatitude = (p: Vec3Node): FloatNode => {
  const { A, B, E2, EP2 } = WGS84_GLSL_CONSTANTS;
  const r = length(p.xy);
  const theta = atan(p.z.mul(A), r.mul(B)).toVar();

  return atan(
    p.z.add(
      sin(theta)
        .pow3()
        .mul(EP2 * B)
    ),
    r.sub(
      cos(theta)
        .pow3()
        .mul(E2 * A)
    )
  );
};

/** Values that are the same for all lines of a view */
export class LineUniforms {
  /** Cosine and sine of GMST. The angle itself is too coarse in 32 bits: far lines would shiver. */
  readonly earthTurn = uniform(new THREE.Vector2(1, 0));
  /** Turns J2000 ecliptic points into the frame of the scene */
  readonly j2000 = uniform(new THREE.Matrix4());
  readonly flatMapCenterX = uniform(0);
  readonly sensorEcef = uniform(new THREE.Vector3());
  readonly ecefToEnu = uniform(new THREE.Matrix3());
}

/** The shaders of all lines, one set per kind of view. */
export class LineMaterials {
  readonly uniforms = new LineUniforms();
  private readonly cache_ = new Map<string, THREE.NodeMaterial>();
  private readonly points_: PointsNode;
  private readonly rowsPerLayer_ = uniform(1, 'int');

  constructor(
    private readonly depth_: DepthNodes,
    private readonly store_: PathStore
  ) {
    this.points_ = textureLoad(store_.texture) as unknown as PointsNode;
  }

  /** The texture is replaced when it grows. */
  syncStore(): void {
    this.points_.value = this.store_.texture;
    this.rowsPerLayer_.value = this.store_.rowsPerLayer;
  }

  get(kind: 'path' | 'vertices', mode: LineMode, isOnTop: boolean): THREE.NodeMaterial {
    const key = `${kind}|${mode}|${isOnTop}`;
    let material = this.cache_.get(key);

    if (!material) {
      material = this.create_(kind, mode, isOnTop);
      this.cache_.set(key, material);
    }

    return material;
  }

  private create_(kind: 'path' | 'vertices', mode: LineMode, isOnTop: boolean): THREE.NodeMaterial {
    const material = new THREE.NodeMaterial();

    material.transparent = true;
    material.depthWrite = !isOnTop;
    material.depthTest = !isOnTop;
    material.depthFunc = THREE.LessEqualDepth;
    material.side = THREE.DoubleSide;
    material.forceSinglePass = true;
    material.blending = THREE.CustomBlending;
    material.blendSrc = THREE.SrcAlphaFactor;
    material.blendDst = THREE.OneMinusSrcAlphaFactor;

    const { position, color } = kind === 'path' ? this.pathPoint_(mode) : { position: attribute<'vec4'>('position', 'vec4').xyz, color: attribute<'vec4'>('color', 'vec4') };
    const placed = this.place_(position, mode);

    material.vertexNode = placed.clip;
    material.depthNode = this.depth_.logDepth({ clip: placed.clip, isPlain: mode === 'polar' });
    material.fragmentNode = Fn(() => {
      placed.cut?.();

      return varying(color);
    })();

    return material;
  }

  /** One point of a path piece. Pieces shorter than a row repeat their last point, which draws nothing. */
  private pathPoint_(mode: LineMode): { position: Vec3Node; color: THREE.Node<'vec4'> } {
    const piece = attribute<'vec4'>('piece', 'vec4');
    const pieceColor = attribute<'vec4'>('pieceColor', 'vec4');
    const offset = attribute<'vec4'>('pieceOffset', 'vec4').xyz;
    const head = attribute<'vec4'>('pieceHead', 'vec4');
    const row = int(piece.x.add(0.5));
    const last = int(piece.y.add(0.5)).sub(1);
    const index = select(int(vertexIndex).lessThan(last), int(vertexIndex), last);
    const texel = this.points_
      .sample(ivec2(index, row.mod(this.rowsPerLayer_)))
      .depth(row.div(this.rowsPerLayer_))
      .toVar();
    const isHead = index.equal(0).and(head.w.greaterThan(0.5));
    const isEarthFixed = piece.z.greaterThan(0.5);
    const raw = select(piece.w.greaterThan(0.5), this.uniforms.j2000.mul(vec4(texel.xyz, 1)).xyz, texel.xyz).toVar();
    let position: Vec3Node;

    if (mode === 'globe') {
      position = select(isHead, head.xyz, select(isEarthFixed, this.toInertial_(raw), raw).add(offset));
    } else if (mode === 'flat') {
      // The map is drawn from Earth-fixed points.
      const full = raw.add(offset).toVar();

      position = select(isHead, this.toEarthFixed_(head.xyz), select(isEarthFixed, full, this.toEarthFixed_(full)));
    } else {
      // The orbit worker already made these points Earth-fixed.
      position = select(isHead, select(isEarthFixed, this.toEarthFixed_(head.xyz), head.xyz), raw.add(offset));
    }

    return { position, color: vec4(pieceColor.rgb, pieceColor.a.mul(select(isHead, 1, abs(texel.w)))) };
  }

  private toInertial_(p: Vec3Node): Vec3Node {
    const { x: c, y: s } = this.uniforms.earthTurn;

    return vec3(p.x.mul(c).sub(p.y.mul(s)), p.x.mul(s).add(p.y.mul(c)), p.z);
  }

  private toEarthFixed_(p: Vec3Node): Vec3Node {
    const { x: c, y: s } = this.uniforms.earthTurn;

    return vec3(p.x.mul(c).add(p.y.mul(s)), p.y.mul(c).sub(p.x.mul(s)), p.z);
  }

  /** Clip position of a point, and what the pixel shader has to cut away. */
  private place_(point: Vec3Node, mode: LineMode): { clip: THREE.Node<'vec4'>; cut?: () => void } {
    const toClip = (p: Vec3Node) => cameraProjectionMatrix.mul(cameraViewMatrix).mul(vec4(p, 1));

    if (mode === 'globe') {
      return { clip: toClip(point) };
    }
    const position = point.toVar();

    if (mode === 'flat') {
      const flatX = this.flatX_(position).toVar();
      const flat = vec3(flatX, geodeticLatitude(position).mul(RADIUS_OF_EARTH), FLAT_Z);
      const isTooFar = length(position).greaterThan(FLAT_LIMIT_KM);
      const clip = select(isTooFar, NOWHERE, toClip(flat));
      const pixelTooFar = varying(select(isTooFar, 1, 0));
      const pixelPosition = varying(position);
      const pixelX = varying(flatX);

      return {
        clip,
        // A segment to a point that is too far (the Sun) would leave a streak towards the hidden end.
        // A segment over the edge of the map would run across the whole map.
        cut: () => {
          const moved = length(vec3(fwidth(pixelPosition.x), fwidth(pixelPosition.y), 0)).toVar();
          const isAcross = fwidth(pixelX).greaterThan(moved.mul(10)).and(moved.greaterThan(0));

          Discard(
            pixelTooFar
              .greaterThan(0)
              .or(isAcross)
              .or(abs(pixelX.sub(this.flatX_(pixelPosition))).greaterThan(MAP_WIDTH * 0.02))
          );
        },
      };
    }
    const { sensorEcef, ecefToEnu } = this.uniforms;
    const enu = ecefToEnu.mul(position.sub(sensorEcef)).toVar();
    const azimuth = atan(enu.x, enu.y).toVar();
    const elevation = atan(enu.z, length(enu.xy));
    /** 0 straight up, 1 at the horizon */
    const radius = float(1)
      .sub(elevation.div(Math.PI / 2))
      .toVar();
    const polar = vec3(radius.mul(sin(azimuth)).mul(RADIUS_OF_EARTH), radius.mul(cos(azimuth)).mul(RADIUS_OF_EARTH), POLAR_Z);
    const isTooFar = length(position).greaterThan(POLAR_LIMIT_KM);
    const pixelRadius = varying(radius);

    const pixelTooFar = varying(select(isTooFar, 1, 0));

    return { clip: select(isTooFar, NOWHERE, toClip(polar)), cut: () => Discard(pixelRadius.greaterThan(1).or(pixelTooFar.greaterThan(0))) };
  }

  /** Longitude in map kilometers, on the copy of the map nearest to the middle of the view */
  private flatX_(p: Vec3Node): FloatNode {
    const center = this.uniforms.flatMapCenterX;

    return mod(
      atan(p.y, p.x)
        .mul(RADIUS_OF_EARTH)
        .sub(center)
        .add(MAP_WIDTH / 2),
      MAP_WIDTH
    )
      .add(center)
      .sub(MAP_WIDTH / 2);
  }
}
