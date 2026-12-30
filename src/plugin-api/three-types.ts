import type { DotExtension as EngineDotExtension } from '@app/engine/rendering/three/dot-types';
import type { EarthGround as EngineEarthGround } from '@app/engine/rendering/three/earth-surface';
import type { EffectLayer as EngineEffectLayer } from '@app/engine/rendering/three/effect-layer';
import type { EffectTools as EngineEffectTools } from '@app/engine/rendering/three/effect-types';
import type { ThreeEffect } from '@app/engine/rendering/three/fx/effect';
import type { FinishView as EngineFinishView, SceneryFinish as EngineSceneryFinish } from '@app/engine/rendering/three/scenery-finish';
import type { SceneryLayer as EngineSceneryLayer } from '@app/engine/rendering/three/scenery-layer';
import type { SceneryLookMaker as EngineSceneryLookMaker, SceneryTools as EngineSceneryTools } from '@app/engine/rendering/three/scenery-looks';
import type { SceneryParams as EngineSceneryParams } from '@app/engine/rendering/three/scenery-params';
import type { SceneryPart as EngineSceneryPart } from '@app/engine/rendering/three/scenery-types';
import type { SurfaceLayer as EngineSurfaceLayer } from '@app/engine/rendering/three/surface-layer';
import type * as THREE from 'three/webgpu';
import type { IndexedNumbers } from './math-types';

/**
 * Types that the three.js entry owns, so a plugin's compile does not load the renderer. Each one is checked against the
 * engine type it mirrors at the bottom of this file.
 */

type Float = THREE.Node<'float'>;
type Vec2 = THREE.Node<'vec2'>;
type Vec3 = THREE.Node<'vec3'>;
type Vec4 = THREE.Node<'vec4'>;
type FloatNode = Float;

/** Number, two to four numbers, or a matrix (9 or 16 numbers, column-major), that a shader of the scenery reads. */
export type SceneryValue = number | ArrayLike<number>;

export interface SceneryPicture {
  /** Null while it is not loaded: the shader then reads white. */
  source: THREE.Texture | null;
  /** Static canvas owned by this material. Leave source null for these pictures. */
  canvas?: HTMLCanvasElement | OffscreenCanvas;
  premultiplyAlpha?: boolean;
  /** A three.js texture owned and released by the caller. */
  native?: THREE.Texture;
  /** Tiles in an array texture */
  isLayers?: boolean;
}

export interface SceneryShape {
  vertices: Float32Array;
  indices: Uint16Array | Uint32Array;
}

/** Last step of the surface shader of a body: how its ground or clouds send light back. */
export type SurfaceFinish = 'plain' | 'jupiter' | 'mars' | 'moon' | 'saturn';

/** Choices that make another shader. They stay the same for one owner. */
export interface SceneryOptions {
  finish?: SurfaceFinish;
  relief?: 'none' | 'heights' | 'slopes';
  tiles?: 'none' | 'color' | 'gray';
  /** Choices of a look that a plugin made */
  choices?: Readonly<Record<string, string | number | boolean>>;
  /** Radius (km), drawn width (km) and optical depth of each thin ring */
  rings?: readonly (readonly [number, number, number])[];
}

/** Numbers of each copy, for looks that draw many small squares */
export interface SceneryCopies {
  /** Stays the same array for one owner */
  data: Float32Array;
  /** Numbers of one copy */
  floats: number;
  /** Copies to draw, from the first */
  count: number;
  /** Change it after new numbers were written. */
  version?: number;
  /** This many copies, from the first, have new numbers every time. */
  moving?: number;
}

/** A picture without depth, which a look fills. A three.js `RenderTarget` fits; it holds only this texture. */
export interface SceneryCanvas {
  /** Only a three.js `RenderTarget` has this. The caller makes and frees it. */
  readonly isRenderTarget: true;
  texture: THREE.Texture;
  width: number;
  height: number;
}

/** Something that is drawn behind the dots and lines: the sky, a planet, its rings or its air. */
export interface SceneryPart {
  /** Keeps its shader and shape from frame to frame */
  owner: object;
  /** Owner of the effect that the look reads, when that is not `owner` */
  effectOwner?: object;
  /**
   * Parts with the same family share one shader, for many parts of one kind such as map tiles. They need the same kind,
   * options, and names of values and pictures.
   */
  family?: object;
  /** Name of a registered look */
  kind: string;
  options?: SceneryOptions;
  /** Null for looks that make their own vertices */
  shape: SceneryShape | null;
  copies?: SceneryCopies;
  /** Place and attitude, column-major. Leave out for none. */
  matrix?: ArrayLike<number>;
  /** Added after the matrix (km) */
  offset?: ArrayLike<number>;
  values: Record<string, SceneryValue>;
  pictures?: Record<string, SceneryPicture>;
}

/** The parts of a texture node that the scenery shaders use. */
export interface PictureNode {
  value: THREE.Texture;
  sample(uv: Vec2): PictureNode & Vec4;
  bias(amount: number | Float): PictureNode & Vec4;
  grad(dx: Vec2, dy: Vec2): PictureNode & Vec4;
  depth(layer: THREE.Node<'int'>): PictureNode & Vec4;
  level(level: number | Float): PictureNode & Vec4;
  load(texel: THREE.Node<'ivec2'>): PictureNode & Vec4;
  size(level: THREE.Node<'int'>): THREE.Node<'ivec2'>;
}

/** The numbers and pictures of one part, as nodes for its shader. */
export interface SceneryParams {
  /** Width and height, in pixels, of the pane or picture being drawn */
  readonly pictureSize: Vec2;
  float(name: string): Float;
  vec2(name: string): Vec2;
  vec3(name: string): Vec3;
  vec4(name: string): Vec4;
  mat3(name: string): THREE.Node<'mat3'>;
  mat4(name: string): THREE.Node<'mat4'>;
  picture(name: string): PictureNode;
  /** The effect with the same owner, whose pictures this look shows. Run it before the part is added. */
  effect<Effect extends ThreeEffect<never>>(): Effect;
  /** One triangle over the whole view, for looks that paint every pixel. `ndc` runs from -1 to 1, up and to the right. */
  fullView(): { geometry: THREE.BufferGeometry; clip: Vec4; ndc: Vec2 };
  /** One square. `corner` runs from -1 to 1. */
  square(): { geometry: THREE.BufferGeometry; corner: Vec2 };
  /** A square for each copy of the part. `fields`: how many numbers each attribute takes. `corner` runs from -1 to 1. */
  squares(fields: Record<string, number>): { geometry: THREE.BufferGeometry; corner: Vec2 };
  /** A number of the copy that is being drawn. Only in the code of the vertices. */
  copy<T extends 'float' | 'vec2' | 'vec3' | 'vec4'>(name: string, type: T): THREE.Node<T>;
  /** Clip position as on WebGL, for looks that do not use the camera of three.js. Nothing is cut off near or far. */
  onScreen(clip: Vec4): Vec4;
  /** Middle of the pixel that is being drawn, from the bottom left of the view */
  pixel(): Vec2;
}

/**
 * How a part mixes with what is behind it.
 * - `covered`: the color is already weighted by its opacity.
 * - `veil`: the color is added, and alpha says how much of what is behind still shows.
 * - `glow`: light that adds up but cannot pass white.
 * - `alpha`: replaces only the alpha, and leaves the color.
 * - `tint`: multiplies what is behind by twice the color, so 0.5 changes nothing.
 */
export type SceneryBlend = 'solid' | 'mixed' | 'covered' | 'sky' | 'added' | 'veil' | 'glow' | 'alpha' | 'tint';

export interface SceneryLook {
  color: Vec4;
  blend: SceneryBlend;
  /** Leaves the alpha of the canvas as it is, for looks whose alpha is not their opacity */
  isAlphaKept?: boolean;
  /** For `paint()`: fills a picture that has no depth */
  isPainted?: boolean;
  isDepthTested?: boolean;
  isDepthWritten?: boolean;
  /** Clip position, for looks that place their own vertices */
  clip?: Vec4;
  /** Vertices of a look without a shape from the engine */
  geometry?: THREE.BufferGeometry;
  /** Depth from 0 to 1, for looks that are not where their vertices are */
  depth?: Float;
  /** Moves the usual depth toward the camera, by a part of the whole depth range */
  depthPull?: Float;
}

/** What a step of a plugin can use. All directions are unit vectors in scene axes. */
export interface EarthGround {
  /** Lit ground, before clouds */
  color: Vec3;
  /** Color of the map without light */
  day: Vec3;
  uv: Vec2;
  /** From the middle of the Earth (km) */
  point: Vec3;
  normal: Vec3;
  toCamera: Vec3;
  toSun: Vec3;
  /** Light of the Sun on flat ground, 0 to 1. Less in the shadow of the Moon. */
  diffuse: Float;
  /** Part of the Sun's light that the clouds let through, 0 to 1. The shadow of the Moon is not in it: see `sunLeft`. */
  sunlight: Float;
  /** Part of the Sun's light that the Moon lets through, 0 to 1. `diffuse` already has it; a glint of its own needs it. */
  sunLeft: Float;
}

/** Places where a plugin can change the surface. */
export interface EarthSurfaceSteps {
  /** Light on flat ground from the cosine of the Sun's angle */
  diffuse?: (cosine: Float) => Float;
  /** Color and strength of the night lights for that light */
  nightLights?: (diffuse: Float) => Vec3;
  /** Direct sunlight left under cloud cover. */
  sunlight?: (normal: Vec3, sun: Vec3, uv: Vec2) => Float;
  /** After the ground is lit and before clouds cover it */
  ground?: (ground: EarthGround) => Vec3;
  /** After the clouds and before borders and coverage */
  finish?: (color: Vec3) => Vec3;
}

/** Shaders of the engine that a look can use */
export interface SceneryTools {
  /**
   * The ground of a world as the engine draws it: map, tiles, relief and light. For a look from `registerWorldLook`; pass on
   * `p` and `options`. To change a picture first, pass an object made from `p` with a `picture()` of your own.
   */
  worldGround(p: SceneryParams, options: SceneryOptions): Vec4;
  /** The clouds of a world as the engine draws them, for a look from `registerWorldLook`. */
  worldClouds(p: SceneryParams): Vec4;
  /**
   * The Earth with its map, relief, night lights and clouds. `steps` change parts of it. For the shadow of the Moon the part
   * needs the values `eclipseSun` and `eclipseMoon`, see `sunlightLeft`. A missing value is an error that names it.
   */
  earthSurface(p: SceneryParams, steps?: EarthSurfaceSteps): Vec4;
  /**
   * Part of the Sun's light that the Moon lets through at a place, 0 to 1. `point` is in km from the middle of the Earth.
   * The part needs the values `eclipseSun` and `eclipseMoon`, four numbers each: the center of the body in km from the
   * middle of the Earth, in the axes of `point`, and its radius in km in w. A radius of 0 for the moon turns the shadow
   * off. A missing value is an error that names it. Call it inside `Fn`.
   */
  sunlightLeft(p: SceneryParams, point: Vec3): Float;
  bodyNormal(): Vec3;
  /** Place on the surface, from the middle of the body */
  fromCenter(): Vec3;
  surfaceUv(): Vec2;
  evolvedCover(p: SceneryParams, map: PictureNode, dir: Vec3, cover: Float): Float;
  directionOfUv(uv: Vec2): Vec3;
  cloudOpacityOf(cover: Float): Float;
  paintedCloudLight(diffuse: Float, isNightAsDay: Float): Float;
  raisedSunCosine(cosine: Float, floorCosine: Float): Float;
  raisedSun(up: Vec3, sun: Vec3, floorCosine: Float): Vec3;
  raisedSunShade(bent: Vec3, n: Vec3, sun: Vec3): Float;
  reliefNormal(heights: PictureNode, n: Vec3, point: Vec3, uv: Vec2, scale: Float): Vec3;
  grayGround(color: Vec3): Vec3;
}

export type SceneryLookMaker = (p: SceneryParams, options: SceneryOptions, tools: SceneryTools) => SceneryLook;

/** A planet, moon or asteroid that is about to be drawn. */
export interface WorldToDraw {
  /** Name of the body, such as `Mars` */
  name: string;
  radiusKm: number;
  /** From the camera to the middle of the world, in radii: 1 is on the ground */
  cameraRadii: number;
  layer: 'ground' | 'clouds';
}

export interface WorldLook {
  /** Name given to `registerSceneryLook` */
  kind: string;
  /** Numbers that the look reads besides those of the engine. Always the same names for one kind. */
  values?: Readonly<Record<string, SceneryValue>>;
  /** Choices that make another shader. They stay the same for one world and kind. */
  choices?: SceneryOptions['choices'];
}

/** Runs in every frame for every world. Null keeps the look of the engine. */
export type WorldLookChooser = (world: WorldToDraw) => WorldLook | null;

/** What the last step can read besides the color. Places count from the bottom left, as `gl_FragCoord` does. */
export interface FinishView {
  /** Middle of the pixel */
  pixel: Vec2;
  /** Size of the canvas */
  size: Vec2;
  /** 1 while the bloom runs, else 0 */
  hasBloom: Float;
  /** Glow (light) at a place from (0, 0) to (1, 1) */
  bloomAt(uv: Vec2): Vec3;
}

/** Smoothing, focus, exposure and bloom of the scenery picture. A look with the same owner then paints the canvas. */
export interface SceneryFinish extends ThreeEffect<never> {
  /** @param toDisplay turns the scenery color (gamma encoded, exposure applied) and the glow (light) into the final color */
  look(p: SceneryParams, toDisplay: (scene: Vec3, bloom: Vec3, view: FinishView) => Vec3): SceneryLook;
}

/** Draws scenery parts with three.js. Every method that returns false leaves the drawing to the caller. */
export interface SceneryLayer {
  /** Gets a part ready without drawing it. True when `add()` will take it in this frame. */
  prepare(part: SceneryPart): boolean;
  /** Whether a part will never be drawn, so there is no point in waiting for it */
  hasFailed(part: Pick<SceneryPart, 'kind' | 'owner'>): boolean;
  /** A kind whose code could not be loaded may load once more. */
  retry(kind: string): void;
  add(part: SceneryPart): boolean;
  /** Fills a picture at once, with a look that has `isPainted`. */
  paint(canvas: SceneryCanvas, part: SceneryPart): boolean;
  /** Frees what a part that will not come back used. */
  remove(owner: object): void;
  /** Frees the shader of a family. Remove its parts first. */
  removeFamily(family: object): void;
  /** Draws the collected parts. Call it before you draw something that belongs on top of them. */
  flush(): void;
  /** Runs `draw` and reports how long the graphics card took for it, when it can tell. */
  measurePass<T>(draw: () => T, onTime: (ms: number) => void): T;
  /** Uploads at once, so the caller can close decoded pictures. `outOfMemory` runs when the card could not hold this batch. */
  uploadTextures(work: (upload: (texture: THREE.Texture) => void) => void, outOfMemory?: () => void): void;
  /** Colors of the picture that is being drawn, as floats. `hdr`: the target holds bright colors. */
  readPixels(viewport: Int32Array, hdr: boolean): Promise<Float32Array>;
}

/** What the engine offers to the code that connects an effect */
export interface EffectTools {
  isWebGpu: boolean;
  renderer: THREE.WebGPURenderer;
  /** Prepares work of the graphics card that draws nothing. WebGPU only. Fails when a shader does not build. */
  compileCompute(nodes: THREE.ComputeNode[]): Promise<void>;
}

export type EffectMaker<Input = unknown> = (tools: EffectTools) => ThreeEffect<Input>;

/** Runs the registered effects. */
export interface EffectLayer {
  /** Starts loading or compiling without drawing. True when `run` will draw. */
  prepare(kind: string, owner: object, input: unknown): boolean;
  /**
   * Draws the pictures of an effect now. Set the framebuffer, viewport and blending again afterward.
   * @param owner keeps the effect from frame to frame. A scenery part with the same owner reads it with `p.effect()`.
   * @param stage name of this work in the frame profiler
   * @returns false when the caller must use its own shaders: the effect is not ready, or it failed
   */
  run(kind: string, owner: object, input: unknown, stage: string): boolean;
  /** The effect of an owner once it can draw */
  get(owner: object): ThreeEffect<unknown> | null;
  hasFailed(kind: string, owner: object): boolean;
  /** A kind whose code could not be loaded may load once more. */
  retry(kind: string): void;
  /** Frees the effect of an owner that will not come back. Remove the scenery parts that read it first. */
  remove(owner: object): void;
}

export type DotMode = 'globe' | 'flat' | 'polar';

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

/** Geometry that stays on the graphics card. Keep one object per mesh: the layer recognizes it by identity. */
export interface SurfaceShape {
  /** x, y, z per vertex */
  vertices: Float32Array;
  /** Triangles */
  indices: Uint16Array | Uint32Array;
  /** Red, green, blue, alpha per vertex, multiplied by the color of the draw */
  colors?: Float32Array;
  /** u, v per vertex, v from the bottom. Needs `image`. */
  uvs?: Float32Array;
  image?: HTMLCanvasElement;
  /** Add 1 after a change to the contents of the arrays. A new array is noticed without it. */
  version: number;
}

export interface SurfaceOptions {
  /** Red, green, blue, alpha */
  color: readonly number[] | Float32Array;
  /** Drawn over everything, without a depth test */
  isOnTop?: boolean;
  /** Pulled slightly toward the camera, for shapes that lie on another surface */
  isPulled?: boolean;
  /** Applied before `shift` */
  matrix?: IndexedNumbers;
  /** World shift in kilometers */
  shift?: ArrayLike<number>;
}

/** Draws plain meshes. */
export interface SurfaceLayer {
  surface(shape: SurfaceShape, options: SurfaceOptions): void;
  /** Frees a shape that will not be drawn again. */
  release(shape: SurfaceShape): void;
}

// Compile-time checks that the engine still offers what the owned types promise.
type Fits<Engine, Own> = [Engine] extends [Own] ? true : false;
const assertFits_ = <_T extends true>(): void => undefined;

assertFits_<Fits<EngineSceneryLayer, SceneryLayer>>();
assertFits_<Fits<EngineEffectLayer, EffectLayer>>();
assertFits_<Fits<EngineSurfaceLayer, SurfaceLayer>>();
assertFits_<Fits<EngineSceneryParams, SceneryParams>>();
assertFits_<Fits<EngineSceneryTools, SceneryTools>>();
assertFits_<Fits<EngineSceneryFinish, SceneryFinish>>();
assertFits_<Fits<EngineFinishView, FinishView>>();
assertFits_<Fits<EngineEarthGround, EarthGround>>();
assertFits_<Fits<EngineEffectTools, EffectTools>>();
assertFits_<Fits<SceneryPart, EngineSceneryPart>>();
assertFits_<Fits<SceneryLookMaker, EngineSceneryLookMaker>>();
assertFits_<Fits<DotExtension, EngineDotExtension>>();
