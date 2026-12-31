/**
 * Plugin API 2.0 services: the narrow interfaces the `keepTrackApi.getXxx()` getters return, and the wrapper objects
 * behind the ones that are not on a per-frame path (Plugin API 2.0, v14). Stable: members are only added.
 *
 * Each interface lists only the members plugins use. None of them names a manager class, so a refactor of the app
 * does not change the public signatures.
 *
 * Every getter returns a frozen object with a `null` prototype that holds exactly the interface members; each member
 * delegates to the live manager when it is called or read, so no manager instance, WebGL context, canvas or class
 * prototype is reachable from it. The only live references are the per-frame typed arrays of {@link DotsService} and
 * {@link ColorSchemeService}, typed read-only (see there for the reason).
 */

import type { SoundNames } from '@app/engine/audio/sounds';
import type { SolarBody, ToastAction, ToastMsgType } from '@app/engine/core/interfaces';
import type { ReferenceFrame } from '@app/engine/math/reference-frames';
import type { ColorScheme } from '@app/engine/rendering/color-schemes/color-scheme';
import type { DetailedSensor } from '@app/engine/sensors/DetailedSensor';
import type { BaseObject, Degrees, Kilometers, RaeVec3 } from '@ootk/src/main';
import type { Line, RefToRefLine } from './line-types';
import type { PluginMat4, PluginVec3, PluginVec4 } from './math-types';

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

/**
 * A read-only window onto a live typed array. The buffers are read every frame and their layout is part of the
 * contract, so the live array is returned instead of a copy: copying thousands of ids per frame costs more than the
 * wrapper saves. Writing through it is unsupported; use the commands (colour, orbit and catalog commands) to change state.
 */
export interface ReadonlyFloat32Array extends Iterable<number> {
  readonly length: number;
  readonly [index: number]: number;
  at(index: number): number | undefined;
  slice(start?: number, end?: number): Float32Array;
  subarray(begin?: number, end?: number): ReadonlyFloat32Array;
}

/** See {@link ReadonlyFloat32Array}. */
export interface ReadonlyInt8Array extends Iterable<number> {
  readonly length: number;
  readonly [index: number]: number;
  at(index: number): number | undefined;
  slice(start?: number, end?: number): Int8Array;
  subarray(begin?: number, end?: number): ReadonlyInt8Array;
}

// ---------------------------------------------------------------------------
// Dots (wrapped)
// ---------------------------------------------------------------------------

/**
 * The dot buffers and position lookup, what `keepTrackApi.getDotsManager()` returns. `positionData` and
 * `velocityData` hold ECI km and km/s, three floats per catalog id; `inViewData` and `inSunData` hold one flag per id.
 * The buffers are shared with the GPU upload: read them, and write positions only for objects your plugin propagates.
 */
export interface DotsService {
  readonly positionData: ReadonlyFloat32Array;
  readonly velocityData: ReadonlyFloat32Array;
  readonly inViewData: ReadonlyInt8Array;
  readonly inSunData: ReadonlyInt8Array;
  /** Whether the picking-buffer debug overlay is on (set it with `setDebugPickingOverlay`). */
  readonly debugShowPicking: boolean;
  /** ECI position of one object in km; the origin while the catalog is being replaced. */
  getCurrentPosition(id: number): { x: Kilometers; y: Kilometers; z: Kilometers };
  /** Resize the dot-size buffer after the catalog grows (planets and other bodies appended to it). */
  updateSizeBuffer(bufferLen?: number): void;
}

// ---------------------------------------------------------------------------
// Orbits (wrapped)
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
  addInViewOrbit(satId: number): void;
  removeInViewOrbit(satId: number): void;
  setInViewOrbitColor(satId: number, color: [number, number, number, number] | null): void;
  drawOrbitsSettingChanged(): void;
  orbitFadeSettingChanged(): void;
  orbitEclipseSettingChanged(): void;
  /** Tell the orbit worker how many ECF orbits to draw. Throws RangeError unless `count` is a whole number of at least 0. */
  setEcfOrbitCount(count: number): void;
}

// ---------------------------------------------------------------------------
// Lines (wrapped)
// ---------------------------------------------------------------------------

/** The line overlay, what `keepTrackApi.getLineManager()` returns. Line classes and colours come from `/rendering`. */
export interface LineService {
  /** Lines currently drawn. Add and remove them with the members below. */
  readonly lines: readonly Line[];
  add(line: Line): void;
  removeLine(line: Line): void;
  removeLinesByKind(kind: string, detail?: string): void;
  hasSensorMarkers(detail?: string): boolean;
  createRef2Ref(ref1: PluginVec3, ref2: PluginVec3, color: PluginVec4, referenceFrame?: ReferenceFrame, isCameraAnchored?: boolean): RefToRefLine;
  createObjToObj(obj1: BaseObject | null, obj2: BaseObject | null, color?: PluginVec4): Line | null;
  createSatToRef(sat: BaseObject | null, ref: PluginVec3, color?: PluginVec4): void;
  createSatRicFrame(sat: BaseObject | null): void;
  createSat2Sun(sat: BaseObject | null): void;
  createSat2CelestialBody(sat: BaseObject | null, body: SolarBody): void;
  createSensorToSat(sensor: DetailedSensor | null, sat: BaseObject | null, color?: PluginVec4): void;
  createSensorToSatFovOnly(sensor: DetailedSensor | null, sat: BaseObject | null, color?: PluginVec4): void;
  createSensorsToSatFovOnly(sat: BaseObject, color?: PluginVec4): void;
  /** Draws a line from the sensor to a range, azimuth and elevation. Returns the line, to remove it later. */
  createSensorToRae(sensor: DetailedSensor | null, rae: RaeVec3, color?: PluginVec4): Line | null;
  createSensorToSun(sensor: DetailedSensor | null): void;
  createSensorToMoon(sensor: DetailedSensor | null): void;
  createSensorMarkers(sensors: DetailedSensor[], detail?: string, color?: PluginVec4): void;
  createOrbitPath(path: PluginVec3[] | PluginVec4[], color: PluginVec4, solarBody?: SolarBody): Line | null;
  /**
   * Gives a line from `createOrbitPath` new points, without removing it: no flicker and no events. The number of points
   * may change. Returns false, and changes nothing, for another kind of line, a removed line or an empty path.
   */
  updateOrbitPath(line: Line | null, path: PluginVec3[] | PluginVec4[]): boolean;
  createGrid(type: 'x' | 'y' | 'z', color: PluginVec4, scalar?: number, referenceFrame?: ReferenceFrame): void;
  createGridRadial(params: { color: PluginVec4; [key: string]: unknown }): void;
}

// ---------------------------------------------------------------------------
// Colour schemes (wrapped)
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
  readonly colorData: ReadonlyFloat32Array;
  setColorScheme(scheme: ColorScheme, isForceRecolor?: boolean): void;
  calculateColorBuffers(isForceRecolor?: boolean): void;
  notifyObjectsChanged(): void;
  reloadColors(): void;
  uploadColorDataToGpu(): void;
  setFovFadeAlpha(alpha: Float32Array | null): void;
}

// ---------------------------------------------------------------------------
// Renderer (wrapped)
// ---------------------------------------------------------------------------

/**
 * The WebGL context and per-frame camera state, what `keepTrackApi.getRenderer()` returns. Plugins draw their own
 * meshes with `gl` inside the draw hooks; the frame loop itself (update, render, projection rebuilds, context
 * re-init) is the host's.
 */
export interface RendererService {
  /** The sensor position in the current frame (ECF km, geodetic degrees, GMST), or null without a sensor. */
  readonly sensorPos: { readonly x: number; readonly y: number; readonly z: number; readonly lat: number; readonly lon: number; readonly gmst: number } | null;
  /** The frame's projection-camera matrix. Read-only view of the live per-frame matrix. */
  readonly projectionCameraMatrix: Readonly<PluginMat4>;
  /** True while the main view is being rendered for an image capture. */
  readonly isCapturing: boolean;
  /** Milliseconds since the previous frame. */
  readonly dt: number;
}
