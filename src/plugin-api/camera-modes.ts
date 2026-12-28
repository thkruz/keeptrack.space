/**
 * Camera modes and camera input sources (Plugin API 2.0, v14 decision 2).
 *
 * A plugin that drives the camera every frame (flat map, polar view, ground views, gamepad) does not write camera
 * fields. It registers a named mode or an input source and the engine hands it, once per frame, a small mutable frame
 * object with explicitly typed fields. The engine fills the frame from the camera before the call and copies the
 * mutable fields back after it, so the plugin never holds the camera itself.
 *
 * Rules for the frame objects (repo performance rules, docs-local/claude/performance.md):
 * - One frame object per camera (or per input-source loop), reused every frame: no allocation per frame.
 * - Valid only during the call that received it. Keep values, not the object; writes after the call are ignored.
 * - The frame carries no DOM or WebGL handles; read what you need from it, measure the DOM on resize events.
 * - Non-finite numbers written to the frame are ignored (the camera keeps its previous value).
 *
 * Activation and deactivation are commands ({@link activateCameraMode}, {@link deactivateCameraMode}) and the engine
 * emits `EventBusEvent.cameraModeActivated` / `cameraModeDeactivated` (name, camera type) for the main camera.
 */

import { Camera, type ICameraModeDelegate } from '@app/engine/camera/camera';
import { CameraType } from '@app/engine/camera/camera-type';
import { Container } from '@app/engine/core/container';
import { FocusTarget } from '@app/engine/core/focus-target';
import { Singletons } from '@app/engine/core/interfaces';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { EventBus } from '@app/engine/events/event-bus';
import { EventBusEvent } from '@app/engine/events/event-bus-events';
import { ColorSchemeManager } from '@app/engine/rendering/color-scheme-manager';
import type { Degrees, Milliseconds } from '@ootk/src/main';
import { mat4 } from 'gl-matrix';
import { onCameraModeReset } from './camera-mode-reset';
import type { Mat4Value } from './math-types';
import type { RgbaColor } from './settings';

/** Returned by the register functions: call `dispose()` to unregister (deactivates the mode if it is active). */
export interface CameraRegistration {
  dispose(): void;
}

/** Camera types whose projection the mode computes (it must write {@link CameraModeFrame.projectionMatrix}). */
export type PluginProjectedCameraType = CameraType.FLAT_MAP | CameraType.POLAR_VIEW;
/** Camera types the engine projects and moves; a mode on one of these adds behaviour on top (look direction, overrides). */
export type EngineProjectedCameraType = CameraType.PLANETARIUM | CameraType.ASTRONOMY | CameraType.FPS;
/** Camera types a plugin camera mode can drive. */
export type CameraModeCameraType = PluginProjectedCameraType | EngineProjectedCameraType;

const PLUGIN_PROJECTED_: ReadonlySet<CameraType> = new Set([CameraType.FLAT_MAP, CameraType.POLAR_VIEW]);
const MODE_TYPES_: ReadonlySet<CameraType> = new Set([...PLUGIN_PROJECTED_, CameraType.PLANETARIUM, CameraType.ASTRONOMY, CameraType.FPS]);
const ORBIT_TYPES_: ReadonlySet<CameraType> = new Set([CameraType.FIXED_TO_EARTH, CameraType.FIXED_TO_SAT_ECI, CameraType.FIXED_TO_SAT_LVLH]);

/**
 * Per-frame camera state handed to a camera mode. Read-only members are inputs; the others are written back to the
 * camera after the call. Valid only during the call.
 */
export interface CameraModeFrame {
  /** Name the mode was registered under. */
  readonly modeName: string;
  /** Camera type the mode drives. */
  readonly cameraType: CameraType;
  /** False for the extra cameras of a split view (each gets its own handler and frame). */
  readonly isMainCamera: boolean;
  /** Milliseconds since the previous frame (0 for activation, wheel and drag calls). */
  readonly dtMs: number;
  /** Cursor position in canvas pixels, y from the top. */
  readonly mouseX: number;
  readonly mouseY: number;
  readonly isDragging: boolean;
  /** This camera's viewport in canvas pixels (GL convention, y from the bottom). */
  readonly viewportX: number;
  readonly viewportY: number;
  readonly viewportWidth: number;
  readonly viewportHeight: number;
  /** viewportWidth / viewportHeight. */
  readonly aspect: number;
  /** Cursor in this viewport's normalised device coordinates (-1 to 1). */
  readonly cursorNdcX: number;
  readonly cursorNdcY: number;
  /** Where the current drag was last anchored, canvas pixels. Move it to the cursor to drag continuously. */
  dragAnchorX: number;
  dragAnchorY: number;
  /** Plugin-projected modes: pan offset in km and zoom factor (1 = whole map). Ignored for engine-projected types. */
  panX: number;
  panY: number;
  zoom: number;
  /** First-person look direction, degrees (elevation, azimuth). */
  lookPitch: Degrees;
  lookYaw: Degrees;
  /** Rotation momentum the engine integrates (radians per millisecond). */
  pitchRate: number;
  yawRate: number;
  /**
   * Plugin-projected modes: write this frame's projection in place (`mat4.ortho(frame.projectionMatrix, ...)`).
   * Engine-projected modes: ignored.
   */
  readonly projectionMatrix: Mat4Value;
}

/** Callbacks of one camera mode for one camera. All optional; plugin-projected modes need `onFrame`. */
export interface CameraModeHandler {
  /** The camera entered the mode (by command, V-cycle or restore). Runs before the first `onFrame`. */
  onActivate?(frame: CameraModeFrame): void;
  /** The camera left the mode. Overrides are cleared and the perspective projection restored after this returns. */
  onDeactivate?(frame: CameraModeFrame): void;
  /** Every frame while active, after the engine integrated input. Also once right after `onActivate`. */
  onFrame?(frame: CameraModeFrame): void;
  /** Mouse wheel while active. Return true when handled (the engine then skips its own zoom). */
  onWheel?(frame: CameraModeFrame, delta: number): boolean;
  /** Drag step while active. Return true when handled (the engine then skips its own rotation). */
  onDrag?(frame: CameraModeFrame): boolean;
}

/** Rendering overrides the engine applies when the mode activates and clears when it deactivates. */
export interface CameraModeOverrides {
  /** Fixed world shift (km) instead of following the selected object, e.g. `[0, 0, 0]`. */
  readonly worldShift?: readonly [number, number, number];
  /** Clear colour for this camera's viewport. */
  readonly clearColor?: RgbaColor;
  /** Colour for the selected object's dot. */
  readonly selectedColor?: RgbaColor;
  /** Dot sizes in this view instead of the user's settings, for a mode that draws its own sky. Not used during a capture. */
  readonly dotSizes?: CameraModeDotSizes;
}

/** Dots of a camera mode: sizes in pixels, and how strongly they stand out. */
export interface CameraModeDotSizes {
  /** Smallest satellite dot. */
  readonly minSize: number;
  /** Largest satellite dot (searched and selected objects keep their own size). */
  readonly maxSize: number;
  /** Size of the star and planet dots; 0 leaves them out, for a mode that draws them itself. They stay clickable. */
  readonly starMinSize: number;
  /** Strength of the ordinary dots, 0 to 1 (default 1). Searched, selected and hovered dots keep their full strength. */
  readonly opacity?: number;
}

export interface CameraModeDefinition {
  /** Unique name, e.g. `'flat-map'`. */
  readonly name: string;
  /** The camera type the mode drives. At most one mode per plugin-projected type. */
  readonly cameraType: CameraModeCameraType;
  /**
   * The mode turns on whenever the camera enters its type by any route (V-cycle, restore, a raw mode switch), not only
   * through {@link activateCameraMode}. Always true for plugin-projected types; at most one default per type.
   */
  readonly isDefaultForCameraType?: boolean;
  /** Checked on every activation; return false to leave the camera type without the mode (e.g. during a capture). */
  shouldActivate?(): boolean;
  readonly overrides?: CameraModeOverrides;
  /**
   * The mode draws its own view, so the orbits drawn for the previous view are dropped when the main camera enters it:
   * the host clears the in-view orbit overlay on entry. A property of the view, not a command a plugin can call at any time.
   */
  readonly clearsInViewOrbits?: boolean;
  /**
   * The orbit data of the selected objects depends on the mode's coordinate system (polar view draws Earth-fixed tracks).
   * The host re-requests the primary and secondary selected-object orbits when the main camera enters and when it leaves the mode.
   */
  readonly rebuildsSelectedOrbits?: boolean;
  /** Called once per camera that enters the mode, so each split-view camera keeps its own handler state. */
  createHandler(): CameraModeHandler;
}

interface ModeEntry_ {
  readonly def: CameraModeDefinition;
  readonly isDefault: boolean;
}

const modes_ = new Map<string, ModeEntry_>();
/** Every registration not yet disposed (modes and input sources), for the test-environment reset. */
const live_ = new Set<CameraRegistration>();
const slotNames_ = new Map<CameraType, Set<string>>();
/** Mode requested by {@link activateCameraMode} for the main camera, by camera type. */
const requested_ = new Map<CameraType, string>();
const adapters_ = new WeakMap<Camera, Map<CameraType, ModeAdapter_>>();
/** Cameras holding an adapter, by type, so the last dispose of a type can release them (held only while registered). */
const boundCameras_ = new Map<CameraType, Set<Camera>>();

/** The app's main camera (not the camera of the render pass in progress). */
const appCamera_ = (): Camera | null => Container.getInstance().get<Camera | undefined>(Singletons.MainCamera) ?? null;

const mainCamera_ = (): Camera => {
  const camera = appCamera_();

  if (!camera) {
    throw new Error('Camera modes are not available yet: the main camera is created with the renderer, before plugin init()');
  }

  return camera;
};

const finite_ = (value: number, fallback: number): number => (Number.isFinite(value) ? value : fallback);

const defaultModeFor_ = (type: CameraType): string | null => {
  for (const name of slotNames_.get(type) ?? []) {
    if (modes_.get(name)?.isDefault) {
      return name;
    }
  }

  return null;
};

class FrameImpl_ implements CameraModeFrame {
  modeName = '';
  cameraType: CameraType = CameraType.CURRENT;
  isMainCamera = false;
  dtMs = 0;
  mouseX = 0;
  mouseY = 0;
  isDragging = false;
  viewportX = 0;
  viewportY = 0;
  viewportWidth = 1;
  viewportHeight = 1;
  aspect = 1;
  cursorNdcX = 0;
  cursorNdcY = 0;
  dragAnchorX = 0;
  dragAnchorY = 0;
  panX = 0;
  panY = 0;
  zoom = 1;
  lookPitch = 0 as Degrees;
  lookYaw = 0 as Degrees;
  pitchRate = 0;
  yawRate = 0;
  readonly projectionMatrix: Mat4Value = mat4.create();
}

/** Bridges one registered camera type to the engine's mode-delegate hooks for one camera. */
/** The orbit-overlay properties a mode declares, applied by the host when the main camera enters or leaves the mode. */
const applyOrbitDeclarations_ = (def: CameraModeDefinition | undefined, phase: 'enter' | 'leave'): void => {
  if (!def) {
    return;
  }
  const orbitManager = ServiceLocator.getOrbitManager();

  if (!orbitManager) {
    return;
  }
  if (phase === 'enter' && def.clearsInViewOrbits) {
    orbitManager.clearInViewOrbit();
  }
  if (def.rebuildsSelectedOrbits) {
    const focus = FocusTarget.getInstance();

    for (const [satId, isSecondary] of [
      [focus.primaryId, false],
      [focus.secondaryId, true],
    ] as const) {
      if (satId !== -1) {
        orbitManager.clearSelectOrbit(isSecondary);
        orbitManager.setSelectOrbit(satId, isSecondary);
      }
    }
  }
};

class ModeAdapter_ implements ICameraModeDelegate {
  private camera_: Camera | null = null;
  private activeName_: string | null = null;
  private activeOverrides_: CameraModeOverrides | null = null;
  private readonly handlers_ = new Map<string, CameraModeHandler>();
  private readonly frame_ = new FrameImpl_();

  constructor(private readonly type_: CameraType) {}

  get activeName(): string | null {
    return this.activeName_;
  }

  private bind_(camera: Camera): void {
    if (this.camera_ !== camera) {
      this.camera_ = camera;
      let byType = adapters_.get(camera);

      if (!byType) {
        byType = new Map();
        adapters_.set(camera, byType);
      }
      byType.set(this.type_, this);
      let cameras = boundCameras_.get(this.type_);

      if (!cameras) {
        cameras = new Set();
        boundCameras_.set(this.type_, cameras);
      }
      cameras.add(camera);
    }
  }

  private isMain_(camera: Camera): boolean {
    return appCamera_() === camera;
  }

  private wantedName_(camera: Camera): string | null {
    const requested = this.isMain_(camera) ? requested_.get(this.type_) : undefined;
    const name = requested && modes_.has(requested) ? requested : defaultModeFor_(this.type_);

    if (!name) {
      return null;
    }

    return modes_.get(name)?.def.shouldActivate?.() === false ? null : name;
  }

  private fill_(camera: Camera, dtMs: number): FrameImpl_ {
    const f = this.frame_;
    const s = camera.state;
    const renderer = ServiceLocator.getRenderer();
    const surface = renderer?.graphics ?? renderer?.gl;
    const rect = camera.viewport ?? { x: 0, y: 0, width: surface?.drawingBufferWidth ?? 1, height: surface?.drawingBufferHeight ?? 1 };
    const bufferHeight = surface?.drawingBufferHeight ?? rect.y + rect.height;

    f.modeName = this.activeName_ ?? '';
    f.cameraType = this.type_;
    f.isMainCamera = this.isMain_(camera);
    f.dtMs = dtMs;
    f.mouseX = s.mouseX;
    f.mouseY = s.mouseY;
    f.isDragging = s.isDragging;
    f.viewportX = rect.x;
    f.viewportY = rect.y;
    f.viewportWidth = rect.width;
    f.viewportHeight = rect.height;
    f.aspect = rect.width / rect.height;
    f.cursorNdcX = ((s.mouseX - rect.x) / rect.width) * 2 - 1;
    f.cursorNdcY = -(((s.mouseY - (bufferHeight - (rect.y + rect.height))) / rect.height) * 2 - 1);
    f.dragAnchorX = s.screenDragPoint[0];
    f.dragAnchorY = s.screenDragPoint[1];
    if (this.type_ === CameraType.FLAT_MAP) {
      f.panX = camera.flatMapPanX;
      f.panY = camera.flatMapPanY;
      f.zoom = camera.flatMapZoom;
    } else if (this.type_ === CameraType.POLAR_VIEW) {
      f.panX = camera.polarViewPanX;
      f.panY = camera.polarViewPanY;
      f.zoom = camera.polarViewZoom;
    }
    f.lookPitch = s.fpsPitch;
    f.lookYaw = s.fpsYaw;
    f.pitchRate = s.camPitchSpeed;
    f.yawRate = s.camYawSpeed;

    return f;
  }

  private writeBack_(camera: Camera): void {
    const f = this.frame_;
    const s = camera.state;

    s.screenDragPoint[0] = finite_(f.dragAnchorX, s.screenDragPoint[0]);
    s.screenDragPoint[1] = finite_(f.dragAnchorY, s.screenDragPoint[1]);
    if (this.type_ === CameraType.FLAT_MAP) {
      camera.flatMapPanX = finite_(f.panX, camera.flatMapPanX);
      camera.flatMapPanY = finite_(f.panY, camera.flatMapPanY);
      camera.flatMapZoom = finite_(f.zoom, camera.flatMapZoom);
    } else if (this.type_ === CameraType.POLAR_VIEW) {
      camera.polarViewPanX = finite_(f.panX, camera.polarViewPanX);
      camera.polarViewPanY = finite_(f.panY, camera.polarViewPanY);
      camera.polarViewZoom = finite_(f.zoom, camera.polarViewZoom);
    }
    s.fpsPitch = finite_(f.lookPitch, s.fpsPitch) as Degrees;
    s.fpsYaw = finite_(f.lookYaw, s.fpsYaw) as Degrees;
    s.camPitchSpeed = finite_(f.pitchRate, s.camPitchSpeed);
    s.camYawSpeed = finite_(f.yawRate, s.camYawSpeed);
  }

  /** Fill the frame, run one callback, copy the frame back. Skips both copies when the callback is absent. */
  private call_(camera: Camera, handler: CameraModeHandler | undefined, key: 'onActivate' | 'onDeactivate' | 'onFrame', dtMs: number): void {
    if (handler?.[key]) {
      handler[key](this.fill_(camera, dtMs));
      this.writeBack_(camera);
    }
  }

  private handler_(name: string): CameraModeHandler | null {
    const entry = modes_.get(name);

    if (!entry) {
      return null;
    }
    let handler = this.handlers_.get(name);

    if (!handler) {
      handler = entry.def.createHandler();
      this.handlers_.set(name, handler);
    }

    return handler;
  }

  private activate_(camera: Camera, name: string): void {
    const entry = modes_.get(name);
    const handler = this.handler_(name);

    if (!entry || !handler) {
      return;
    }
    this.activeName_ = name;
    this.activeOverrides_ = entry.def.overrides ?? null;
    const o = this.activeOverrides_;

    if (o?.worldShift) {
      camera.worldShiftOverride = [o.worldShift[0], o.worldShift[1], o.worldShift[2]];
    }
    if (o?.clearColor) {
      camera.clearColorOverride = [o.clearColor[0], o.clearColor[1], o.clearColor[2], o.clearColor[3]];
    }
    if (o?.dotSizes) {
      camera.dotSizesOverride = { minSize: o.dotSizes.minSize, maxSize: o.dotSizes.maxSize, starMinSize: o.dotSizes.starMinSize, opacity: o.dotSizes.opacity ?? 1 };
    }
    if (o?.selectedColor) {
      ColorSchemeManager.selectedColorOverride = [o.selectedColor[0], o.selectedColor[1], o.selectedColor[2], o.selectedColor[3]];
    }
    if (PLUGIN_PROJECTED_.has(this.type_)) {
      mat4.copy(this.frame_.projectionMatrix, camera.projectionMatrix);
    }
    this.call_(camera, handler, 'onActivate', 0);
    this.call_(camera, handler, 'onFrame', 0);
    if (this.isMain_(camera)) {
      applyOrbitDeclarations_(entry.def, 'enter');
    }
    if (this.isMain_(camera)) {
      EventBus.getInstance().emit(EventBusEvent.cameraModeActivated, name, this.type_);
    }
  }

  private deactivate_(camera: Camera): void {
    const name = this.activeName_;

    if (name === null) {
      return;
    }
    const handler = this.handlers_.get(name);

    this.call_(camera, handler, 'onDeactivate', 0);
    if (this.isMain_(camera)) {
      applyOrbitDeclarations_(modes_.get(name)?.def, 'leave');
    }
    const o = this.activeOverrides_;

    if (o?.worldShift) {
      camera.worldShiftOverride = null;
    }
    if (o?.clearColor) {
      camera.clearColorOverride = null;
    }
    if (o?.dotSizes) {
      camera.dotSizesOverride = null;
    }
    if (o?.selectedColor) {
      ColorSchemeManager.selectedColorOverride = null;
    }
    if (PLUGIN_PROJECTED_.has(this.type_)) {
      const renderer = ServiceLocator.getRenderer();
      const surface = renderer?.graphics ?? renderer?.gl;

      camera.projectionMatrix = surface ? Camera.calculatePMatrix(surface, camera) : mat4.create();
    }
    this.activeName_ = null;
    this.activeOverrides_ = null;
    if (!modes_.has(name)) {
      this.handlers_.delete(name);
    }
    if (this.isMain_(camera)) {
      EventBus.getInstance().emit(EventBusEvent.cameraModeDeactivated, name, this.type_);
    }
  }

  // ---------------------------------------------------------------- ICameraModeDelegate

  onEnter(camera: Camera): void {
    this.bind_(camera);
    const name = this.wantedName_(camera);

    if (name) {
      this.activate_(camera, name);
    }
  }

  onExit(camera: Camera): void {
    this.bind_(camera);
    this.deactivate_(camera);
  }

  update(): void {
    // Per-frame work runs in afterUpdate, which the engine calls for every camera type.
  }

  afterUpdate(camera: Camera, dt: Milliseconds): void {
    this.bind_(camera);
    // Pick up a mode switch within the same camera type, or a mode disposed while active.
    const wanted = this.wantedName_(camera);

    if (wanted !== this.activeName_) {
      this.deactivate_(camera);
      if (wanted) {
        this.activate_(camera, wanted);
      }

      return;
    }
    const handler = this.activeName_ ? this.handlers_.get(this.activeName_) : undefined;

    this.call_(camera, handler, 'onFrame', dt);
  }

  draw(camera: Camera): void {
    // Engine-projected types keep the engine's perspective; only plugin-projected modes own the projection.
    if (this.activeName_ !== null && PLUGIN_PROJECTED_.has(this.type_) && camera.projectionMatrix !== this.frame_.projectionMatrix) {
      // Hand the camera the frame's matrix once per perspective rebuild; the mode updates it in place every frame.
      camera.projectionMatrix = this.frame_.projectionMatrix;
    }
  }

  zoomWheel(camera: Camera, delta: number): boolean {
    const handler = this.activeName_ ? this.handlers_.get(this.activeName_) : undefined;

    if (!handler?.onWheel) {
      return false;
    }
    const isHandled = handler.onWheel(this.fill_(camera, 0), delta);

    this.writeBack_(camera);

    return isHandled;
  }

  handleDrag(camera: Camera): boolean {
    const handler = this.activeName_ ? this.handlers_.get(this.activeName_) : undefined;

    if (!handler?.onDrag) {
      return false;
    }
    const isHandled = handler.onDrag(this.fill_(camera, 0));

    this.writeBack_(camera);

    return isHandled;
  }
}

/**
 * Register a camera mode. Throws on a duplicate name, an unsupported camera type, or a second mode (or second default
 * mode) on a type that allows only one. The mode is inactive until the camera enters its type.
 */
export function registerCameraMode(definition: CameraModeDefinition): CameraRegistration {
  const { name, cameraType } = definition;

  if (typeof name !== 'string' || name.length === 0) {
    throw new TypeError('registerCameraMode: name must be a non-empty string');
  }
  if (modes_.has(name)) {
    throw new Error(`registerCameraMode: a camera mode named "${name}" is already registered`);
  }
  if (!MODE_TYPES_.has(cameraType)) {
    throw new RangeError(`registerCameraMode: camera type ${String(cameraType)} cannot be driven by a plugin mode`);
  }
  if (typeof definition.createHandler !== 'function') {
    throw new TypeError('registerCameraMode: createHandler must be a function');
  }
  const isDefault = PLUGIN_PROJECTED_.has(cameraType) || definition.isDefaultForCameraType === true;
  const names = slotNames_.get(cameraType) ?? new Set<string>();

  if (PLUGIN_PROJECTED_.has(cameraType) && names.size > 0) {
    throw new Error(`registerCameraMode: camera type ${CameraType[cameraType]} already has a mode (${[...names].join(', ')})`);
  }
  if (isDefault && defaultModeFor_(cameraType)) {
    throw new Error(`registerCameraMode: camera type ${CameraType[cameraType]} already has a default mode (${defaultModeFor_(cameraType)})`);
  }
  modes_.set(name, { def: definition, isDefault });
  names.add(name);
  slotNames_.set(cameraType, names);
  if (names.size === 1) {
    Camera.registerModeDelegateFactory(cameraType, () => new ModeAdapter_(cameraType));
  }

  let isDisposed = false;
  const registration: CameraRegistration = {
    dispose: () => {
      if (isDisposed) {
        return;
      }
      isDisposed = true;
      live_.delete(registration);
      const wasActive = getActiveCameraMode() === name;

      modes_.delete(name);
      names.delete(name);
      if (requested_.get(cameraType) === name) {
        requested_.delete(cameraType);
      }
      if (names.size === 0) {
        slotNames_.delete(cameraType);
        Camera.unregisterModeDelegateFactory(cameraType);
        // No mode left for the type: deactivate and drop every camera's adapter, so hasModeDelegate() turns false and
        // the V-cycle and multi-view stop offering the type.
        for (const camera of boundCameras_.get(cameraType) ?? []) {
          const adapter = adapters_.get(camera)?.get(cameraType);

          adapter?.onExit(camera);
          adapters_.get(camera)?.delete(cameraType);
          camera.unregisterCameraModeDelegate(cameraType);
        }
        boundCameras_.delete(cameraType);
      }
      // Otherwise cameras holding an adapter run the deactivation on their next frame (afterUpdate sees the mode gone).
      if (wasActive) {
        const camera = mainCamera_();

        adapters_.get(camera)?.get(cameraType)?.onExit(camera);
        camera.cameraType = CameraType.FIXED_TO_EARTH;
      }
    },
  };

  live_.add(registration);

  return registration;
}

/**
 * Switch the main camera to a registered mode. The mode activates on the next frame (`onActivate`, then the
 * `cameraModeActivated` event). Throws on an unknown name.
 */
export function activateCameraMode(name: string): void {
  const entry = modes_.get(name);

  if (!entry) {
    throw new RangeError(`activateCameraMode: no camera mode named "${name}"`);
  }
  const camera = mainCamera_();
  const type = entry.def.cameraType;

  requested_.set(type, name);
  if (camera.cameraType !== type) {
    camera.cameraType = type;
  }
}

/**
 * Leave a mode on the main camera, switching to `fallback` (Earth view by default). No-op when the mode is not active,
 * requested, or about to activate as its type's default. Throws on an unknown name or a fallback that is not a camera type.
 */
export function deactivateCameraMode(name: string, fallback: CameraType = CameraType.FIXED_TO_EARTH): void {
  const entry = modes_.get(name);

  if (!entry) {
    throw new RangeError(`deactivateCameraMode: no camera mode named "${name}"`);
  }
  if (!Number.isInteger(fallback) || fallback <= CameraType.CURRENT || fallback >= CameraType.MAX_CAMERA_TYPES) {
    throw new RangeError(`deactivateCameraMode: fallback ${String(fallback)} is not a camera type`);
  }
  const type = entry.def.cameraType;
  const isRequested = requested_.get(type) === name;
  const isActive = getActiveCameraMode() === name;
  // A camera that entered the type by a raw switch activates the default mode on its next frame: that counts too.
  const isPending = !isRequested && !requested_.has(type) && defaultModeFor_(type) === name;

  requested_.delete(type);
  if ((isRequested || isActive || isPending) && mainCamera_().cameraType === type) {
    mainCamera_().cameraType = fallback;
  }
}

/** Name of the mode active on the main camera, or null (also null before the first frame of a new activation). */
export function getActiveCameraMode(): string | null {
  const camera = appCamera_();

  if (!camera) {
    return null;
  }

  return adapters_.get(camera)?.get(camera.cameraType)?.activeName ?? null;
}

// ---------------------------------------------------------------------------------------------- input sources

/**
 * Motion intents an input source (gamepad, custom controller) writes for the main camera each frame. Valid only
 * during the call. The engine applies the bookkeeping the old direct writes did by hand: in orbit types (Earth and
 * satellite-fixed views) a changed zoom target or rotation rate releases the satellite snap and stops auto-pan.
 */
export interface CameraMotionFrame {
  readonly dtMs: number;
  readonly cameraType: CameraType;
  /** Current zoom (0 closest, 1 farthest). */
  readonly zoomLevel: number;
  /** Rotation momentum (radians per millisecond): orbit rotation in orbit types, look rotation in first-person types. */
  pitchRate: number;
  yawRate: number;
  /** Orbit types: zoom target, 0 to 1. */
  zoomTarget: number;
  /** First-person types: movement speeds. */
  forwardSpeed: number;
  sideSpeed: number;
  verticalSpeed: number;
  /** Orbit types: hold a camera-centred rotation offset this frame (set `isLocalRotateHeld` false to release). */
  localRotatePitch: number;
  localRotateYaw: number;
  isLocalRotateHeld: boolean;
}

export interface CameraInputSource {
  readonly name: string;
  /** Every frame (the app's update loop), for the main camera. */
  onFrame(motion: CameraMotionFrame): void;
}

class MotionImpl_ implements CameraMotionFrame {
  dtMs = 0;
  cameraType: CameraType = CameraType.CURRENT;
  zoomLevel = 0;
  pitchRate = 0;
  yawRate = 0;
  zoomTarget = 0;
  forwardSpeed = 0;
  sideSpeed = 0;
  verticalSpeed = 0;
  localRotatePitch = 0;
  localRotateYaw = 0;
  isLocalRotateHeld = false;
}

const sources_ = new Map<string, CameraInputSource>();
const motion_ = new MotionImpl_();
let isLoopBound_ = false;

const fillMotion_ = (camera: Camera, dtMs: number): void => {
  const s = camera.state;
  const m = motion_;

  m.dtMs = dtMs;
  m.cameraType = camera.cameraType;
  m.zoomLevel = camera.zoomLevel();
  m.pitchRate = s.camPitchSpeed;
  m.yawRate = s.camYawSpeed;
  m.zoomTarget = s.zoomTarget;
  m.forwardSpeed = s.fpsForwardSpeed;
  m.sideSpeed = s.fpsSideSpeed;
  m.verticalSpeed = s.fpsVertSpeed;
  m.localRotatePitch = s.localRotateDif.pitch;
  m.localRotateYaw = s.localRotateDif.yaw;
  m.isLocalRotateHeld = s.isLocalRotateOverride;
};

const applyMotion_ = (camera: Camera): void => {
  const s = camera.state;
  const m = motion_;
  const isOrbit = ORBIT_TYPES_.has(camera.cameraType);

  if (Number.isFinite(m.zoomTarget) && m.zoomTarget !== s.zoomTarget) {
    s.zoomTarget = m.zoomTarget;
    if (isOrbit) {
      s.camZoomSnappedOnSat = false;
      s.isAutoPitchYawToTarget = false;
      s.isZoomIn = m.zoomTarget < camera.zoomLevel();
    }
  }
  const pitchRate = finite_(m.pitchRate, s.camPitchSpeed);
  const yawRate = finite_(m.yawRate, s.camYawSpeed);

  if (isOrbit && (pitchRate !== s.camPitchSpeed || yawRate !== s.camYawSpeed)) {
    s.camAngleSnappedOnSat = false;
    s.isAutoPitchYawToTarget = false;
  }
  s.camPitchSpeed = pitchRate;
  s.camYawSpeed = yawRate;
  s.fpsForwardSpeed = finite_(m.forwardSpeed, s.fpsForwardSpeed);
  s.fpsSideSpeed = finite_(m.sideSpeed, s.fpsSideSpeed);
  s.fpsVertSpeed = finite_(m.verticalSpeed, s.fpsVertSpeed);
  s.localRotateDif.pitch = finite_(m.localRotatePitch, s.localRotateDif.pitch) as typeof s.localRotateDif.pitch;
  s.localRotateDif.yaw = finite_(m.localRotateYaw, s.localRotateDif.yaw) as typeof s.localRotateDif.yaw;
  s.isLocalRotateOverride = m.isLocalRotateHeld === true;
};

/** Runs every registered input source against the main camera. Exported for tests through the module only. */
const runInputSources_ = (): void => {
  const camera = appCamera_();

  if (!camera) {
    return;
  }
  const dtMs = ServiceLocator.getRenderer()?.dt ?? 0;

  for (const source of sources_.values()) {
    fillMotion_(camera, dtMs);
    source.onFrame(motion_);
    applyMotion_(camera);
  }
};

/** Register a per-frame camera input source (gamepad, custom controller). Throws on a duplicate name. */
export function registerCameraInputSource(source: CameraInputSource): CameraRegistration {
  if (typeof source?.name !== 'string' || source.name.length === 0 || typeof source.onFrame !== 'function') {
    throw new TypeError('registerCameraInputSource: needs a non-empty name and an onFrame function');
  }
  if (sources_.has(source.name)) {
    throw new Error(`registerCameraInputSource: an input source named "${source.name}" is already registered`);
  }
  sources_.set(source.name, source);
  if (!isLoopBound_) {
    EventBus.getInstance().on(EventBusEvent.updateLoop, runInputSources_);
    isLoopBound_ = true;
  }

  const registration: CameraRegistration = {
    dispose: () => {
      live_.delete(registration);
      if (sources_.get(source.name) !== source) {
        return;
      }
      sources_.delete(source.name);
      if (sources_.size === 0 && isLoopBound_) {
        EventBus.getInstance().unregister(EventBusEvent.updateLoop, runInputSources_);
        isLoopBound_ = false;
      }
    },
  };

  live_.add(registration);

  return registration;
}

onCameraModeReset(() => {
  for (const registration of [...live_]) {
    try {
      registration.dispose();
    } catch {
      // A test may have replaced the camera or the event bus; the registry is cleared either way.
    }
  }
  requested_.clear();
  isLoopBound_ = false;
});
