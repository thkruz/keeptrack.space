/** What the dots code hands to three.js. This file imports no three.js code. */
import type { mat4 } from 'gl-matrix';
import type * as THREE from 'three/webgpu';
import type { PaneRect } from './three-host';

type FloatNode = THREE.Node<'float'>;

export type DotMode = 'globe' | 'flat' | 'polar';

/** Changes to single dots since the last full upload. They are not in the color scheme's own array. */
export interface DotEdits {
  /** Goes up when all colors and pick flags were replaced */
  readonly colorVersion: number;
  /** Goes up when the status or pick flag of any dot changed */
  readonly statusVersion: number;
  /** Goes up with every entry in {@link colors} */
  readonly editVersion: number;
  readonly colors: ReadonlyMap<number, ArrayLike<number>>;
}

/** The arrays of the engine, one entry per dot */
export interface DotData {
  /** x, y, z in km */
  positions: Float32Array;
  /** The same in full precision, for the dots that have it. Each rounds to its entry in {@link positions}. */
  exactPositions: ReadonlyMap<number, ArrayLike<number>>;
  /** Red, green, blue, alpha from 0 to 1 */
  colors: Float32Array;
  pickable: ArrayLike<number>;
  status: ArrayLike<number>;
  edits: DotEdits;
  /** First dot of the solar-system bodies, or -1 */
  firstBody: number;
  lastBody: number;
  /** `packBodyGlyphs` */
  glyphWords: Int32Array;
}

/** Parts of `settingsManager.satShader` that never change while the app runs */
export interface DotShape {
  starSize: number;
  distanceBeforeGrow: number;
  depthPullFactor: number;
  depthPullMaxKm: number;
  blurFactor1: number;
  blurFactor2: number;
}

/** One pane */
export interface DotView {
  mode: DotMode;
  /** Projection times camera, gl-matrix, clip z from -1 to 1 */
  matrix: mat4;
  pane: PaneRect | null;
  /** Added to every position */
  offset: ArrayLike<number>;
  camera: ArrayLike<number>;
  /** Sidereal angle the positions were computed for, and the one of this frame */
  positionGmst: number;
  gmst: number;
  depthFactor: number;
  flatCenterX: number;
  /** Zoom of the flat map or the polar view */
  zoom: number;
  sensorEcef: ArrayLike<number>;
  ecefToEnu: ArrayLike<number>;
  minSize: number;
  maxSize: number;
  starMinSize: number;
  opacity: number;
  pickSize: number;
  /** `DotStyle` */
  style: number;
  hasMarkers: boolean;
  hasGlyphs: boolean;
  /** Index range of the stars with both ends included, or -1 */
  firstStar: number;
  lastStar: number;
  /** The one dot to leave out, or -1 */
  hidden: number;
  /** How many dots to draw */
  count: number;
}

/** A dot in the shaders. In the pixel shader, `corner` runs from -1 to 1 with y down, like `gl_PointCoord * 2 - 1`. */
export interface DotVertexNodes {
  mode: DotMode;
  /** The four bytes from {@link DotExtension.fill}, as whole numbers */
  bytes: THREE.Node<'vec4'>;
  /** Pixels, before the extension changes it */
  size: FloatNode;
  isPlanet: THREE.Node<'bool'>;
  /** The glyph that is drawn, 0 for none */
  glyph: FloatNode;
}

export interface DotPixelNodes extends DotVertexNodes {
  corner: THREE.Node<'vec2'>;
  color: THREE.Node<'vec4'>;
  /** `DotStatus`, 0 when markers are off */
  status: FloatNode;
  /** Size on the screen in pixels */
  drawnSize: FloatNode;
  /** Opacity of the marker for a status */
  marker(status: FloatNode): FloatNode;
}

/** Changes how dots look. While `isActive` is false the regular dots are drawn and it costs nothing. */
export interface DotExtension {
  readonly isActive: boolean;
  /** Called before each frame it is active in. */
  update(): void;
  /**
   * Writes four bytes for every dot.
   * @param isNew the array is empty, so everything must be written
   * @returns false when nothing changed
   */
  fill(bytes: Uint8Array, isNew: boolean): boolean;
  /** Factor for the size */
  scale(dot: DotVertexNodes): FloatNode;
  /** Color with opacity. Called inside a TSL `Fn`. @param base draws the regular dot */
  color(dot: DotPixelNodes, base: () => THREE.Node<'vec4'>): THREE.Node<'vec4'>;
}
