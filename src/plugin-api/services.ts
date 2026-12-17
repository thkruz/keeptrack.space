/**
 * Plugin API 2.0 services: the narrow interfaces the `keepTrackApi.getXxx()` getters return, and the wrapper objects
 * behind the ones that are not on a per-frame path (Plugin API 2.0, v14). Stable: members are only added.
 *
 * Each interface lists only the members plugins use. None of them names a manager class, so a refactor of the app
 * does not change the public signatures.
 *
 * - Wrapped (UI, sound, hover): the getter returns a frozen object with a `null` prototype that holds exactly the
 *   interface members; each member delegates to the live manager when it is called or read.
 * - Live (dots, orbits, lines, colour schemes): the getter returns the manager itself, typed as the interface. These
 *   are read or called in draw and update loops, so no wrapper sits in between. Members outside the interface still
 *   exist at run time; they are not part of the contract and TypeScript rejects them.
 *
 * Availability: `getSoundManager()` returns `null` when sound is not built (a host without the sound plugin). The UI
 * service always exists: `toast` logs a warning and the other members do nothing before the UI is built, and
 * `searchManager.isResultsOpen` reads `false`. `getHoverManager().hoveringSat` reads `-1` and `getHoverId()` returns
 * `-1` before the hover manager exists. The live services are built during engine start-up, before any plugin's
 * `init`.
 */

import type { SoundNames } from '@app/engine/audio/sounds';
import type { SolarBody, ToastAction, ToastMsgType } from '@app/engine/core/interfaces';
import type { ReferenceFrame } from '@app/engine/math/reference-frames';
import type { ColorScheme } from '@app/engine/rendering/color-schemes/color-scheme';
import type { Line, LineColor } from '@app/engine/rendering/line-manager/line';
import type { RefToRefLine } from '@app/engine/rendering/line-manager/ref-to-ref-line';
import type { DetailedSensor } from '@app/engine/sensors/DetailedSensor';
import type { BaseObject, Degrees, Kilometers, RaeVec3 } from '@ootk/src/main';
import type { mat4, vec3, vec4 } from 'gl-matrix';

// ---------------------------------------------------------------------------
// UI and search (wrapped)
// ---------------------------------------------------------------------------

/** The search box. Reads and commands only: the search manager itself is not reachable. */
export interface SearchService {
  /** Whether the results dropdown is visible. */
  readonly isResultsOpen: boolean;
  /** The active search string (kept while the list is folded away on a phone). */
  getCurrentSearch(): string;
  /** Run a search and show the results. */
  doSearch(searchString: string, isPreventDropDown?: boolean): void;
  /** Fold the results list away; the query and the group highlight stay. */
  hideResults(): void;
  /** Close the search box and clear the query. */
  closeSearch(isForce?: boolean): void;
}

/**
 * What `keepTrackApi.getUiManager()` returns: toasts, the search box, side menus and the bottom-icon press. A plugin
 * may also take it as a parameter type. Prefer the `toast` helper for one-off messages.
 */
export interface UiService {
  /** Show a toast. The caller localizes `message`. */
  toast(message: string, type: ToastMsgType, isLong?: boolean, action?: ToastAction): void;
  /** Remove every toast on screen. */
  dismissAllToasts(): void;
  /** Run a search and show the results. Same as `searchManager.doSearch`. */
  doSearch(searchString: string, isPreventDropDown?: boolean): void;
  /** Close every side menu. */
  hideSideMenus(): void;
  /** Act as if the bottom icon with this element's `id` was clicked (plays the click sound, emits `bottomMenuClick`). */
  bottomIconPress(el: { readonly id: string }): void;
  /** Redraw the next-pass overlay; `true` forces a rebuild after the clock jumps. */
  updateNextPassOverlay(isForce: boolean): void;
  /** The search box. */
  readonly searchManager: SearchService;
}

// ---------------------------------------------------------------------------
// Sound (wrapped)
// ---------------------------------------------------------------------------

/** What `keepTrackApi.getSoundManager()` returns when sound is available. */
export interface SoundService {
  /** Play one of the app's sound effects. Does nothing while muted. */
  play(soundName: SoundNames): void;
  /** Mute or unmute every sound; returns the new muted state. */
  toggleMute(): boolean;
}

// ---------------------------------------------------------------------------
// Hover (wrapped)
// ---------------------------------------------------------------------------

/** What `keepTrackApi.getHoverManager()` returns: the object under the pointer. */
export interface HoverService {
  /** Catalog id of the satellite under the pointer, or -1. */
  readonly hoveringSat: number;
  /** Catalog id of any object under the pointer (satellite, sensor, star), or -1. */
  getHoverId(): number;
}

// ---------------------------------------------------------------------------
// Dots (live)
// ---------------------------------------------------------------------------

/**
 * The dot buffers and position lookup, what `keepTrackApi.getDotsManager()` returns. `positionData` and
 * `velocityData` hold ECI km and km/s, three floats per catalog id; `inViewData` and `inSunData` hold one flag per id.
 * The buffers are shared with the GPU upload: read them, and write positions only for objects your plugin propagates.
 */
export interface DotsService {
  readonly positionData: Float32Array;
  readonly velocityData: Float32Array;
  readonly inViewData: Int8Array;
  readonly inSunData: Int8Array;
  /** Whether the picking-buffer debug overlay is on (set it with `setDebugPickingOverlay`). */
  readonly debugShowPicking: boolean;
  /** ECI position of one object in km; the origin while the catalog is being replaced. */
  getCurrentPosition(id: number): { x: Kilometers; y: Kilometers; z: Kilometers };
  /** Resize the dot-size buffer after the catalog grows (planets and other bodies appended to it). */
  updateSizeBuffer(bufferLen?: number): void;
}

// ---------------------------------------------------------------------------
// Orbits (live)
// ---------------------------------------------------------------------------

/** The orbit line operations, what `keepTrackApi.getOrbitManager()` returns. */
export interface OrbitService {
  /** Transparent colour used while a plugin hides orbits (RGBA, 0 to 1). */
  readonly tempTransColor: readonly [number, number, number, number];
  /** Rebuild one orbit; a missile passes its ground track (degrees, degrees, km). */
  updateOrbitBuffer(id: number, missileParams?: { latList: Degrees[]; lonList: Degrees[]; altList: Kilometers[] }): void;
  updateOrbitType(): void;
  changeOrbitBufferData(id: number, tle1: string, tle2: string): void;
  setSelectOrbit(satId: number, isSecondary?: boolean): void;
  clearSelectOrbit(isSecondary?: boolean): void;
  addInViewOrbit(satId: number): void;
  removeInViewOrbit(satId: number): void;
  clearInViewOrbit(): void;
  setInViewOrbitColor(satId: number, color: [number, number, number, number] | null): void;
  clearInViewOrbitColors(): void;
  drawOrbitsSettingChanged(): void;
  orbitFadeSettingChanged(): void;
  orbitEclipseSettingChanged(): void;
  /** Tell the orbit worker how many ECF orbits to draw. Throws RangeError unless `count` is a whole number of at least 0. */
  setEcfOrbitCount(count: number): void;
}

// ---------------------------------------------------------------------------
// Lines (live)
// ---------------------------------------------------------------------------

/** The line overlay, what `keepTrackApi.getLineManager()` returns. Line classes and colours come from `/rendering`. */
export interface LineService {
  /** Lines currently drawn. Add and remove them with the members below. */
  readonly lines: readonly Line[];
  add(line: Line): void;
  removeLine(line: Line): void;
  removeLinesByKind(kind: string, detail?: string): void;
  clear(): void;
  hasSensorMarkers(detail?: string): boolean;
  createRef2Ref(ref1: vec3, ref2: vec3, color: vec4, referenceFrame?: ReferenceFrame): RefToRefLine;
  createObjToObj(obj1: BaseObject | null, obj2: BaseObject | null, color?: vec4): Line | null;
  createSatToRef(sat: BaseObject | null, ref: vec3, color?: vec4): void;
  createSatRicFrame(sat: BaseObject | null): void;
  createSat2Sun(sat: BaseObject | null): void;
  createSat2CelestialBody(sat: BaseObject | null, body: SolarBody): void;
  createSensorToSat(sensor: DetailedSensor | null, sat: BaseObject | null, color?: vec4): void;
  createSensorToSatFovOnly(sensor: DetailedSensor | null, sat: BaseObject | null, color?: vec4): void;
  createSensorsToSatFovOnly(sat: BaseObject, color?: vec4): void;
  createSensorToRae(sensor: DetailedSensor | null, rae: RaeVec3, color?: vec4): void;
  createSensorToSun(sensor: DetailedSensor | null): void;
  createSensorToMoon(sensor: DetailedSensor | null): void;
  createSensorMarkers(sensors: DetailedSensor[], detail?: string, color?: vec4): void;
  createOrbitPath(path: vec3[] | vec4[], color: vec4, solarBody?: SolarBody): Line | null;
  createGrid(type: 'x' | 'y' | 'z', color: LineColor, scalar?: number, referenceFrame?: ReferenceFrame): void;
  createGridRadial(params: { color: LineColor; [key: string]: unknown }): void;
}

// ---------------------------------------------------------------------------
// Colour schemes (live)
// ---------------------------------------------------------------------------

/**
 * The colour-scheme state, what `keepTrackApi.getColorSchemeManager()` returns. Switch schemes with
 * `applyColorScheme` and recolour with `refreshColors` where those fit; the members here are for plugins that drive
 * the colour pass themselves.
 */
export interface ColorSchemeService {
  /** Whether the colour buffers have been built once. */
  readonly isReady: boolean;
  /** The active scheme. */
  readonly currentColorScheme: ColorScheme;
  /** Every registered scheme by class name. */
  readonly colorSchemeInstances: Readonly<Record<string, ColorScheme>>;
  /** Whether the group colour scheme is active. */
  readonly isUseGroupColorScheme: boolean;
  /** Per-type visibility flags (read; change them with `setObjectTypeFlag`). */
  readonly objectTypeFlags: Readonly<Record<string, boolean>>;
  /** RGBA per catalog id, four floats each. */
  readonly colorData: Float32Array;
  setColorScheme(scheme: ColorScheme, isForceRecolor?: boolean): void;
  calculateColorBuffers(isForceRecolor?: boolean): void;
  notifyObjectsChanged(): void;
  reloadColors(): void;
  uploadColorDataToGpu(): void;
  setFovFadeAlpha(alpha: Float32Array | null): void;
}

// ---------------------------------------------------------------------------
// Renderer (live)
// ---------------------------------------------------------------------------

/**
 * The WebGL context and per-frame camera state, what `keepTrackApi.getRenderer()` returns. Plugins draw their own
 * meshes with `gl` inside the draw hooks; the frame loop itself (update, render, projection rebuilds, context
 * re-init) is the host's.
 */
export interface RendererService {
  readonly gl: WebGL2RenderingContext;
  /** The main canvas. */
  readonly domElement: HTMLCanvasElement;
  /** Position of the ground observer in ground view (ECI km, geodetic radians, GMST), or null when not in it. */
  readonly sensorPos: { readonly x: number; readonly y: number; readonly z: number; readonly lat: number; readonly lon: number; readonly gmst: number } | null;
  /** Projection times camera matrix of the current frame. */
  readonly projectionCameraMatrix: mat4;
  /** Whether a capture (screenshot, video, exposure) is drawing the frame. */
  readonly isCapturing: boolean;
  /** Duration of the last frame in ms. */
  readonly dt: number;
  /** The post-processing pass: the framebuffer the current frame draws into. */
  readonly postProcessingManager: { readonly curBuffer: WebGLFramebuffer | null };
}
