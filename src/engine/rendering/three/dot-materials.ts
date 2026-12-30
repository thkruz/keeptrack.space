import { settingsManager } from '@app/engine/core/engine-settings';
import { BodyGlyph } from '@app/engine/rendering/body-glyph';
import { DotStatus } from '@app/engine/rendering/dot-style';
import type { PickBox } from '@app/engine/rendering/dots-manager';
import { RADIUS_OF_EARTH } from '@ootk/src/main';
import {
  atan,
  attribute,
  bool,
  clamp,
  cos,
  Fn,
  float,
  If,
  instanceIndex,
  int,
  length,
  log2,
  max,
  min,
  mix,
  mod,
  normalize,
  positionGeometry,
  pow,
  select,
  sin,
  sqrt,
  step,
  uniform,
  varyingProperty,
  vec2,
  vec3,
  vec4,
} from 'three/tsl';
import * as THREE from 'three/webgpu';
import type { DepthNodes } from './depth-nodes';
import { bodyGlyph, softDot, statusMarker, styledDot } from './dot-shapes';
import type { DotExtension, DotMode, DotShape, DotVertexNodes, DotView } from './dot-types';
import { geodeticLatitude } from './line-materials';

type Vec4Node = THREE.Node<'vec4'>;
type Vec3Node = THREE.Node<'vec3'>;
type FloatNode = THREE.Node<'float'>;

const MAP_WIDTH = 2 * Math.PI * RADIUS_OF_EARTH;
/** Dots farther away than this are not drawn on the flat map and in the polar view. */
const FLAT_LIMIT_KM = 1e7;
/** Farther away than this is a star, unless it is a solar-system body. */
const STAR_KM = 1e8;
/** Closer to the center than this means that there is no valid position. */
const MIN_RADIUS_KM = 100;
/** Below this is on the ground. Same as `DotsManager.MISSILE_GROUND_ROTATION_RADIUS_KM`. */
const GROUND_RADIUS_KM = 6421;
/** Pixels. Smaller dots are left out. */
const MIN_SIZE = 0.05;
/** Glyphs need more room than plain dots. */
const GLYPH_SCALE = 1.4;
/** Outside the picture on every side */
const NOWHERE = vec4(2, 2, 2, 1);

/** Values of one pane */
export class DotUniforms {
  readonly matrix = uniform(new THREE.Matrix4());
  readonly offset = uniform(new THREE.Vector3());
  /** What the 32-bit {@link offset} leaves out */
  readonly offsetRest = uniform(new THREE.Vector3());
  readonly camera = uniform(new THREE.Vector3());
  /** Cosine and sine of how far the Earth turned since the positions were computed */
  readonly lateTurn = uniform(new THREE.Vector2(1, 0));
  readonly positionGmst = uniform(0);
  /** Cosine and sine of GMST */
  readonly earthTurn = uniform(new THREE.Vector2(1, 0));
  readonly depthFactor = uniform(0);
  readonly flatCenterX = uniform(0);
  readonly zoom = uniform(1);
  readonly sensorEcef = uniform(new THREE.Vector3());
  readonly ecefToEnu = uniform(new THREE.Matrix3());
  readonly minSize = uniform(1);
  readonly maxSize = uniform(1);
  readonly starMinSize = uniform(1);
  readonly opacity = uniform(1);
  readonly pickSize = uniform(1);
  readonly markers = uniform(1);
  readonly glyphs = uniform(0);
  readonly firstStar = uniform(-1, 'int');
  readonly lastStar = uniform(-1, 'int');
  readonly hidden = uniform(-1, 'int');
  /** Size of the picture in pixels */
  readonly picture = uniform(new THREE.Vector2(1, 1));
  /** Below 1 when the picture has fewer pixels than the screen, so that dots keep their size on the screen */
  readonly pixelScale = uniform(1);
  /** Enlarges the square around the pointer to the whole picture: factor x and y, offset x and y. */
  readonly crop = uniform(new THREE.Vector4(1, 1, 0, 0));

  set(view: DotView, pane: { x: number; y: number; width: number; height: number }, square: PickBox | null): void {
    const late = view.gmst - view.positionGmst;

    this.matrix.value.fromArray(view.matrix as unknown as number[]);
    this.offset.value.fromArray(view.offset as number[]);
    this.offsetRest.value.fromArray(Array.from(view.offset, (km) => km - Math.fround(km)));
    this.camera.value.fromArray(view.camera as number[]);
    this.lateTurn.value.set(Math.cos(late), Math.sin(late));
    this.positionGmst.value = view.positionGmst;
    this.earthTurn.value.set(Math.cos(view.gmst), Math.sin(view.gmst));
    this.depthFactor.value = view.mode === 'globe' ? view.depthFactor : 0;
    this.flatCenterX.value = view.flatCenterX;
    this.zoom.value = view.zoom;
    this.sensorEcef.value.fromArray(view.sensorEcef as number[]);
    this.ecefToEnu.value.fromArray(view.ecefToEnu as number[]);
    this.minSize.value = view.minSize;
    this.maxSize.value = view.maxSize;
    this.starMinSize.value = view.starMinSize;
    this.opacity.value = view.opacity;
    this.pickSize.value = view.pickSize;
    this.markers.value = view.hasMarkers ? 1 : 0;
    this.glyphs.value = view.hasGlyphs ? 1 : 0;
    this.firstStar.value = view.firstStar;
    this.lastStar.value = view.lastStar;
    this.hidden.value = view.hidden;
    // 0 is automatic, which is never below 1
    this.pixelScale.value = Math.max(0.5, Math.min(1, settingsManager.canvasPixelRatio || 1));
    if (square) {
      const { x0, y0, size } = square;

      this.picture.value.set(size, size);
      this.crop.value.set(pane.width / size, pane.height / size, ((pane.x - x0) * 2 + pane.width) / size - 1, ((pane.y - y0) * 2 + pane.height) / size - 1);
    } else {
      this.picture.value.set(pane.width, pane.height);
      this.crop.value.set(1, 1, 0, 0);
    }
  }
}

/** The dot before it becomes a square on the screen */
interface Placed {
  /** -1 to 1 in z, before the logarithmic depth */
  clip: Vec4Node;
  isVisible: THREE.Node<'bool'>;
}

/**
 * Shaders of the dots, including the ID pass. WebGPU draws points
 * only one pixel wide, so every dot is a square made of four corners.
 *
 * All four corners have the same depth, so it is set per corner and the graphics card can skip hidden dots early.
 */
export class DotMaterials {
  readonly uniforms = new DotUniforms();
  private readonly position_ = attribute<'vec3'>('dotPosition', 'vec3');
  /** What the 32-bit position leaves out (km) */
  private readonly positionRest_ = attribute<'vec3'>('dotPositionRest', 'vec3');
  private readonly color_ = attribute<'vec4'>('dotColor', 'vec4');
  /** Status, glyph, pick flag */
  private readonly info_ = attribute<'vec4'>('dotInfo', 'vec4').mul(255);
  private readonly bytes_ = attribute<'vec4'>('dotExtra', 'vec4').mul(255);
  private readonly index_ = int(instanceIndex);

  /** @param isWebGpu clip z runs from 0 to 1 there, and pictures are stored bottom row first */
  constructor(
    private readonly shape_: DotShape,
    private readonly depth_: DepthNodes,
    private readonly isWebGpu_: boolean
  ) {}

  createDots(mode: DotMode, style: number, extension: DotExtension | null): THREE.NodeMaterial {
    const material = new THREE.NodeMaterial();
    const u = this.uniforms;
    const status = this.info_.x;
    const glyphOf = this.info_.y;
    const vColor = varyingProperty('vec4', 'vDotColor');
    /** Status, is a star, drawn size, glyph */
    const vInfo = varyingProperty('vec4', 'vDotInfo');
    const vCorner = varyingProperty('vec2', 'vDotCorner');
    const vBytes = varyingProperty('vec4', 'vDotBytes');
    /** Size before the extension changed it, is a planet */
    const vPlain = varyingProperty('vec2', 'vDotPlain');

    material.transparent = true;
    material.depthWrite = false;
    material.depthFunc = THREE.LessEqualDepth;
    material.side = THREE.DoubleSide;
    material.forceSinglePass = true;
    material.vertexNode = Fn(() => {
      const out = NOWHERE.toVar();
      const isPlanet = this.isPlanet_();
      const isBig = step(0.5, status);
      const glyph = glyphOf.mul(u.glyphs).toVar();

      vCorner.assign(vec2(positionGeometry.x, positionGeometry.y.negate()));
      vColor.assign(vec4(0));
      vInfo.assign(vec4(0));
      if (extension) {
        vBytes.assign(vec4(0));
        vPlain.assign(vec2(0));
      }
      If(this.isValid_(isPlanet), () => {
        const { clip, isVisible } = this.place_(mode);
        const distance = length(this.position_);

        If(isVisible, () => {
          const size = this.size_(mode, clip, distance, isBig, glyph).toVar();
          const isStar = distance.greaterThan(STAR_KM).and(isPlanet.not()).and(glyph.lessThan(0.5));
          const drawn = size.toVar();

          if (extension) {
            const dot: DotVertexNodes = { mode, bytes: this.bytes_, size, isPlanet, glyph };

            vBytes.assign(this.bytes_);
            vPlain.assign(vec2(size, select(isPlanet, 1, 0)));
            drawn.mulAssign(extension.scale(dot));
          }
          vColor.assign(vec4(this.color_.xyz, this.color_.w.mul(mode === 'globe' ? mix(u.opacity, 1, isBig) : 1)));
          vInfo.assign(vec4(status, select(isStar, 1, 0), drawn, glyph));
          // A size of 0 leaves the dot out.
          If(size.greaterThanEqual(MIN_SIZE), () => {
            out.assign(this.toCorner_(clip, drawn));
          });
        });
      });

      return this.toBackend_(out);
    })();
    material.fragmentNode = Fn(() => {
      const isStar = vInfo.y.greaterThan(0.5);
      const shownStatus = vInfo.x.mul(u.markers).toVar();
      const base = () => this.look_(style, vCorner, vColor, select(isStar, 0, shownStatus), isStar, vInfo.z, vInfo.w);

      if (!extension) {
        return base();
      }

      return extension.color(
        {
          mode,
          bytes: vBytes,
          size: vPlain.x,
          isPlanet: vPlain.y.greaterThan(0.5),
          glyph: vInfo.w,
          corner: vCorner,
          color: vColor,
          status: shownStatus,
          drawnSize: vInfo.z,
          marker: (of) => statusMarker(of, vCorner, vInfo.z),
        },
        base
      );
    })();

    return material;
  }

  /** Draws the number of each dot plus one as a color, and nothing for dots that cannot be picked. */
  createIds(mode: DotMode): THREE.NodeMaterial {
    const material = new THREE.NodeMaterial();
    const u = this.uniforms;
    const vId = varyingProperty('vec4', 'vDotId');

    material.side = THREE.DoubleSide;
    material.blending = THREE.NoBlending;
    material.depthFunc = THREE.LessEqualDepth;
    material.vertexNode = Fn(() => {
      const out = NOWHERE.toVar();
      const isBody = this.info_.y.greaterThan(0.5);
      const id = this.index_.add(1);
      const byte = (shift: number) => float(id.shiftRight(shift).bitAnd(255)).div(255);

      vId.assign(vec4(byte(0), byte(8), byte(16), 1));
      If(this.isValid_(this.isPlanet_()).and(this.info_.z.greaterThan(0.5)), () => {
        const { clip, isVisible } = this.place_(mode);

        If(isVisible, () => {
          if (mode !== 'globe') {
            out.assign(this.toCorner_(clip, u.pickSize.mul(sqrt(u.zoom))));

            return;
          }
          const near = u.pickSize.mul(clamp(float(this.shape_.distanceBeforeGrow).div(max(clip.w, 1)), 0.5, 1));
          const glyph = select(isBody, u.glyphs, 0).mul(this.shape_.starSize * GLYPH_SCALE);
          const corner = this.toCorner_(clip, max(near, glyph)).toVar();

          // Everything else wins against a star.
          out.assign(vec4(corner.xy, select(this.isStarIndex_(), corner.w, corner.z), corner.w));
        });
      });

      return this.toBackend_(out);
    })();
    material.fragmentNode = vId;

    return material;
  }

  /** The Earth in the picture of the numbers. It hides the dots behind it and has no number itself. */
  createEarth(): THREE.NodeMaterial {
    const material = new THREE.NodeMaterial();
    const u = this.uniforms;
    const clip = u.matrix.mul(vec4(positionGeometry.add(u.offset), 1));

    material.blending = THREE.NoBlending;
    material.vertexNode = this.toBackend_(this.withLogDepth_(this.cropped_(clip)));
    material.depthNode = this.depth_.logDepth({ clip });
    material.fragmentNode = vec4(0, 0, 0, 0);
    material.side = THREE.DoubleSide;

    return material;
  }

  private isStarIndex_() {
    const { firstStar, lastStar } = this.uniforms;

    return firstStar.greaterThanEqual(0).and(this.index_.greaterThanEqual(firstStar)).and(this.index_.lessThanEqual(lastStar));
  }

  /** Deep-space probes are bodies with a glyph too, but not planets: without a position they are not at the center of the Earth. */
  private isPlanet_(): THREE.Node<'bool'> {
    const glyph = this.info_.y;

    return glyph.greaterThan(0.5).and(glyph.lessThan(BodyGlyph.Spacecraft - 0.5));
  }

  /** False for the hidden dot and for failed orbits: those have NaN or the center of the Earth, where only planets can be. */
  private isValid_(isPlanet: THREE.Node<'bool'>): THREE.Node<'bool'> {
    const distance = length(this.position_);

    // Written so that NaN fails.
    return this.index_.notEqual(this.uniforms.hidden).and(distance.greaterThanEqual(MIN_RADIUS_KM).or(isPlanet.and(distance.lessThan(MIN_RADIUS_KM))));
  }

  private place_(mode: DotMode): Placed {
    switch (mode) {
      case 'flat':
        return this.placeFlat_();
      case 'polar':
        return this.placePolar_();
      default:
        return { clip: this.uniforms.matrix.mul(vec4(this.inSpace_(), 1)).toVar(), isVisible: bool(true) };
    }
  }

  private inSpace_(): Vec3Node {
    const { offset, offsetRest, camera, lateTurn } = this.uniforms;
    const p = this.position_;
    // Objects on the ground turn with the Earth between two updates of the positions.
    const ground = vec3(p.x.mul(lateTurn.x).sub(p.y.mul(lateTurn.y)), p.x.mul(lateTurn.y).add(p.y.mul(lateTurn.x)), p.z).add(offset);
    // The two large numbers first: near the centered world they cancel, and the small rests still count.
    const inOrbit = p.add(offset).add(this.positionRest_.add(offsetRest));
    // Stars are directions, so they stay around the camera.
    const point = select(this.isStarIndex_(), p.add(camera), select(length(p).lessThan(GROUND_RADIUS_KM), ground, inOrbit)).toVar();
    const toCamera = camera.sub(point).toVar();
    const pull = min(length(toCamera).mul(this.shape_.depthPullFactor), this.shape_.depthPullMaxKm);

    // A little closer, so that the Earth does not cut through dots near the ground
    return point.add(normalize(toCamera).mul(pull));
  }

  private placeFlat_(): Placed {
    const { matrix, positionGmst, flatCenterX } = this.uniforms;
    const p = this.position_;
    const distance = length(p).toVar();
    const x = atan(p.y, p.x).sub(positionGmst).mul(RADIUS_OF_EARTH);
    const nearestCopy = mod(x.sub(flatCenterX).add(MAP_WIDTH / 2), MAP_WIDTH)
      .add(flatCenterX)
      .sub(MAP_WIDTH / 2);
    const clip = matrix.mul(vec4(nearestCopy, geodeticLatitude(p).mul(RADIUS_OF_EARTH), 0, 1)).toVar();

    // All dots lie in front of the map, and the pointer finds the one drawn last, which is the one on top.
    return { clip: vec4(clip.xy, clip.w.negate(), clip.w), isVisible: distance.lessThanEqual(FLAT_LIMIT_KM) };
  }

  private placePolar_(): Placed {
    const { matrix, earthTurn, sensorEcef, ecefToEnu } = this.uniforms;
    const p = this.position_;
    const ecef = vec3(p.x.mul(earthTurn.x).add(p.y.mul(earthTurn.y)), p.y.mul(earthTurn.x).sub(p.x.mul(earthTurn.y)), p.z);
    const enu = ecefToEnu.mul(ecef.sub(sensorEcef)).toVar();
    const azimuth = atan(enu.x, enu.y).toVar();
    const elevation = atan(enu.z, length(enu.xy)).toVar();
    /** 0 straight up, 1 at the horizon */
    const radius = float(1)
      .sub(elevation.div(Math.PI / 2))
      .mul(RADIUS_OF_EARTH);
    const point = vec3(radius.mul(sin(azimuth)), radius.mul(cos(azimuth)), 0);

    return { clip: matrix.mul(vec4(point, 1)).toVar(), isVisible: length(p).lessThanEqual(FLAT_LIMIT_KM).and(elevation.greaterThanEqual(0)) };
  }

  private size_(mode: DotMode, clip: Vec4Node, distance: FloatNode, isBig: FloatNode, glyph: FloatNode): FloatNode {
    const { minSize, maxSize, starMinSize, zoom } = this.uniforms;
    const { starSize, distanceBeforeGrow } = this.shape_;

    if (mode === 'flat') {
      // Marked dots shrink when the map is enlarged, so that they do not cover it.
      return max(mix(minSize, max(float(starSize).div(sqrt(zoom)), 3), isBig), 1);
    }
    if (mode === 'polar') {
      return mix(minSize, starSize, isBig).mul(sqrt(zoom));
    }
    const grown = pow(float(distanceBeforeGrow).div(clip.z), 2.1).toVar();
    const inSpace = min(max(grown, mix(minSize, starMinSize, step(STAR_KM, distance))), maxSize);
    const onGround = select(distance.lessThan(GROUND_RADIUS_KM), min(max(grown, minSize.mul(0.5)), maxSize), 0);

    return mix(inSpace.add(onGround), starSize, isBig).mul(select(glyph.greaterThan(0.5), GLYPH_SCALE, 1));
  }

  private look_(style: number, corner: THREE.Node<'vec2'>, color: Vec4Node, status: FloatNode, isStar: THREE.Node<'bool'>, pixels: FloatNode, glyph: FloatNode): Vec4Node {
    const shown = status.toVar();
    const hasMarker = step(DotStatus.Big + 0.5, shown);
    const scale = mix(1, 0.55, hasMarker).toVar();
    const core = float(0).toVar();

    If(glyph.greaterThan(0.5), () => {
      core.assign(bodyGlyph(glyph, corner, scale, pixels));
    })
      .ElseIf(isStar, () => {
        core.assign(softDot(corner, this.shape_));
      })
      .Else(() => {
        core.assign(styledDot(style, corner, scale, pixels, this.shape_));
      });
    const marker = statusMarker(shown, corner, pixels).toVar();
    const markerColor = select(shown.greaterThan(DotStatus.Hover - 0.5), color.xyz, vec3(1));

    return vec4(mix(color.xyz, markerColor, marker), color.w.mul(clamp(max(core, marker), 0, 1)));
  }

  /** Moves the center of the dot to one corner of its square. Points are never smaller than a pixel, so squares are not either. */
  private toCorner_(clip: Vec4Node, pixels: FloatNode): Vec4Node {
    const center = this.withLogDepth_(this.cropped_(clip)).toVar();
    const reach = positionGeometry.xy
      .mul(max(pixels.mul(this.uniforms.pixelScale), 1))
      .div(this.uniforms.picture)
      .mul(center.w);

    return vec4(center.xy.add(reach), center.zw);
  }

  private cropped_(clip: Vec4Node): Vec4Node {
    const { crop } = this.uniforms;

    return vec4(clip.xy.mul(crop.xy).add(crop.zw.mul(clip.w)), clip.zw);
  }

  /** Logarithmic depth encoding. */
  private withLogDepth_(clip: Vec4Node): Vec4Node {
    const { depthFactor } = this.uniforms;
    const w = clamp(clip.w, 1e-9, 1e20);
    const z = log2(w.add(1)).mul(depthFactor).sub(1).mul(w);

    return vec4(clip.xy, select(depthFactor.greaterThan(0), z, clip.z), clip.w);
  }

  /** Clip z from 0 to 1 and the bottom row first on WebGPU, in our canvas and in the picture of the numbers */
  private toBackend_(clip: Vec4Node): Vec4Node {
    return this.isWebGpu_ ? vec4(clip.x, clip.y.negate(), clip.z.add(clip.w).mul(0.5), clip.w) : clip;
  }
}
