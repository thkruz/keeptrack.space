import { FocusTarget } from '@app/engine/core/focus-target';
import { isOemObject, type OemObject } from '@app/engine/objects/oem-object';
import { toDrawingBuffer } from '@app/engine/rendering/canvas-point';
import type { CanvasSurface, DrawingSize } from '@app/engine/rendering/graphics-device';

/* eslint-disable complexity */
/* eslint-disable max-lines */
/**
 * /////////////////////////////////////////////////////////////////////////////
 *
 * https://keeptrack.space
 *
 * @Copyright (C) 2025 Kruczek Labs LLC
 *
 * KeepTrack is free software: you can redistribute it and/or modify it under the
 * terms of the GNU Affero General Public License as published by the Free Software
 * Foundation, either version 3 of the License, or (at your option) any later version.
 *
 * KeepTrack is distributed in the hope that it will be useful, but WITHOUT ANY WARRANTY;
 * without even the implied warranty of MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.
 * See the GNU Affero General Public License for more details.
 *
 * You should have received a copy of the GNU Affero General Public License along with
 * KeepTrack. If not, see <http://www.gnu.org/licenses/>.
 *
 * /////////////////////////////////////////////////////////////////////////////
 */

import { type Disposable, toDisposable } from '@app/engine/core/disposable';
import { settingsManager } from '@app/engine/core/engine-settings';
import { SolarBody, ToastMsgType } from '@app/engine/core/interfaces';
import { t7e } from '@app/engine/locales/keys';
import { SatMath } from '@app/engine/math/sat-math';
import { MissileObject } from '@app/engine/objects/MissileObject';
import { RADIUS_OF_EARTH, WGS84_A_KM, WGS84_B_KM, ZOOM_EXP } from '@app/engine/utils/constants';
import {
  DEG2RAD,
  Degrees,
  GreenwichMeanSiderealTime,
  Kilometers,
  Milliseconds,
  RAD2DEG,
  Radians,
  Satellite,
  SpaceObjectType,
  Star,
  TAU,
  TemeVec3,
  ZoomValue,
} from '@ootk/src/main';
import { mat4, quat, vec3 } from 'gl-matrix';
import { Scene } from '../core/scene';
import { ServiceLocator } from '../core/service-locator';
import { EventBus } from '../events/event-bus';
import { EventBusEvent } from '../events/event-bus-events';
import { DepthManager } from '../rendering/depth-manager';
import { CelestialBody } from '../rendering/draw-manager/celestial-bodies/celestial-body';
import { Earth } from '../rendering/draw-manager/earth';
import { errorManagerInstance } from '../utils/errorManager';
import { alt2zoom, lat2pitch, normalizeAngle } from '../utils/transforms';
import { GroundWalk, groundDragScale, isNearGround, LEAST_GROUND_ZOOM } from './camera-ground';
import { CameraInputHandler } from './camera-input-handler';
import { CameraMoves } from './camera-move';
import { CameraTransition, TransitionAnchor } from './camera-transition';
import { type CameraArrival, type CameraMoveTarget, CameraType, isCameraTypeInEdition } from './camera-type';
import { starName2Id } from './star-lookup';
import { CameraState } from './state/camera-state';
/**
 * Interface for external camera mode implementations (e.g., Flat Map).
 * Allows plugins to define custom draw behavior, zoom, and drag handling
 * without embedding all logic in the Camera class.
 */
export interface ICameraModeDelegate {
  /** Called from Camera.draw() to set projectionMatrix and matrixWorldInverse. */
  draw(camera: Camera): void;
  /** Called from Camera.update() each frame for momentum/animation. */
  update(camera: Camera, dt: Milliseconds): void;
  /** Called from Camera.zoomWheel() to handle zoom. Return true if handled. */
  zoomWheel(camera: Camera, delta: number): boolean;
  /** Called from Camera.updatePitchYawSpeeds_() during drag. Return true if handled. */
  handleDrag(camera: Camera): boolean;
  /** Called when entering this camera mode. */
  onEnter(camera: Camera): void;
  /** Called when leaving this camera mode. */
  onExit(camera: Camera): void;
  /**
   * Optional: called at the end of Camera.update() every frame while this camera is in the delegate's type, after the
   * engine has integrated input (also for engine-drawn types such as PLANETARIUM, where update() is not called).
   */
  afterUpdate?(camera: Camera, dt: Milliseconds): void;
}

/**
 * Sub-region of the canvas a camera renders into, in canvas pixels with the
 * GL convention of y measured from the BOTTOM of the drawing buffer.
 * Null viewport means the camera fills the whole drawing buffer.
 */
export interface CameraViewportRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export type CameraModeDelegateFactory = () => ICameraModeDelegate;

/** The ground under a camera that is close to a body. A plugin that draws such ground sets it before every frame. */
export interface GroundUnderCamera {
  /** Camera above the ground (km) */
  height: number;
  /** Radius of the body (km) */
  radius: number;
  /** False to keep orbiting close to the ground, instead of the first-person controls */
  isWalkable?: boolean;
  /** Height of the drawn ground over that radius (km) in a direction from the middle of the body, in axes of the scene, of length 1 */
  heightAt?(x: number, y: number, z: number): number;
}

/** Moves the camera over ground that is close, with the mouse and the keys. */
export interface GroundMover {
  /** The mouse and keys move over the ground now */
  readonly isOn: boolean;
  readonly hasMouse: boolean;
  isTouch: boolean;
  press(key: string): boolean;
  release(key: string): void;
  takeMouse(canvas: HTMLCanvasElement): void;
  update(camera: Camera, dt: number, viewHeight: number): boolean;
}

/** Ground close to the camera. In 32 bits the place of the camera would be centimeters off, which is many pixels near the ground. */
export interface DrawnGround {
  /** Camera from the middle of the body, in axes that turn with it (km, 64 bits) */
  eye: readonly number[];
  /** Turn from those axes to the scene, row-major 3x3 */
  turn: readonly number[];
}

export class Camera {
  state = new CameraState();
  inputHandler = new CameraInputHandler(this);
  readonly transition = new CameraTransition();
  /** From the Earth. Beyond it, a phone keeps following the selected craft. */
  private static readonly DEEP_SPACE_FOLLOW_KM_ = 1_000_000;
  private readonly moves_ = new CameraMoves();

  /**
   * Fraction of the view's flat-curve zoom level used as the scroll-out floor. Chosen so the
   * Earth view still lands on the 0.1 this was hard-coded to; see
   * {@link Camera.zoomOutSensitivityFloor_}.
   */
  private static readonly ZOOM_OUT_FLOOR_FRACTION_ = 0.245;

  /** How many times closer or farther one press of an on-screen zoom button moves the camera. */
  static readonly ZOOM_BUTTON_FACTOR = 2.5;
  /** Wheel notches one press stands for in the modes that do not zoom by distance. */
  private static readonly ZOOM_BUTTON_NOTCHES_ = 6;

  /** Set while a plugin draws the ground close to the camera */
  ground: GroundUnderCamera | null = null;
  readonly walk: GroundMover = new GroundWalk();
  /** Set by a plugin when it draws that ground, for this frame only */
  drawnGround: DrawnGround | null = null;

  private chaseSpeed_ = 0.0005;
  private wasDragging_ = false;
  /** See {@link jumpToFollowDistance} */
  private isZoomJumpPending_ = false;
  /** See {@link setViewShift} */
  private viewShift_: [number, number] = [0, 0];
  private fpsLastTime_ = <Milliseconds>0;
  private isRayCastingEarth_ = false;
  private panMovementSpeed_ = 0.5;
  private localRotateMovementSpeed_ = 0.00005;

  // Flat map state (public: read by renderers for shader uniforms)
  flatMapPanX = 0; // km, longitude direction
  flatMapPanY = 0; // km, latitude direction
  flatMapZoom = 1; // 1 = full earth visible

  // Polar view state (public: read by renderers for shader uniforms)
  polarViewPanX = 0; // km offset from center
  polarViewPanY = 0; // km offset from center
  polarViewZoom = 1; // 1 = full hemisphere visible

  // Camera mode delegates (plugin-provided camera modes like flat map, polar view)
  private cameraModeDelegates_ = new Map<CameraType, ICameraModeDelegate>();
  private lastCameraType_: CameraType = CameraType.FIXED_TO_EARTH;
  private fovTarget_: Radians | null = null;
  private fovDefault_: Radians | null = null;

  /** The field of view the camera is easing toward; equals {@link fov} once it has settled. */
  get fovTarget(): Radians {
    return this.fovTarget_ ?? this.fov;
  }

  /**
   * Static factories for plugin camera modes. Each Camera instance lazily creates
   * its own delegate from the factory (delegates hold per-view pan/zoom state, so
   * a single instance must never be shared between cameras).
   */
  private static readonly modeDelegateFactories_ = new Map<CameraType, CameraModeDelegateFactory>();

  static registerModeDelegateFactory(type: CameraType, factory: CameraModeDelegateFactory): Disposable {
    Camera.modeDelegateFactories_.set(type, factory);

    // Removes the factory while it is still the one registered for `type`; cameras already built keep their delegate.
    return toDisposable(() => {
      if (Camera.modeDelegateFactories_.get(type) === factory) {
        Camera.modeDelegateFactories_.delete(type);
      }
    });
  }

  static unregisterModeDelegateFactory(type: CameraType): void {
    Camera.modeDelegateFactories_.delete(type);
  }

  registerCameraModeDelegate(type: CameraType, delegate: ICameraModeDelegate): Disposable {
    this.cameraModeDelegates_.set(type, delegate);

    return toDisposable(() => {
      if (this.cameraModeDelegates_.get(type) === delegate) {
        this.cameraModeDelegates_.delete(type);
      }
    });
  }

  unregisterCameraModeDelegate(type: CameraType): void {
    this.cameraModeDelegates_.delete(type);
  }

  /** Instance delegate if registered, otherwise lazily instantiated from the static factory. */
  private getModeDelegate_(type: CameraType): ICameraModeDelegate | undefined {
    let delegate = this.cameraModeDelegates_.get(type);

    if (!delegate) {
      const factory = Camera.modeDelegateFactories_.get(type);

      if (factory) {
        delegate = factory();
        this.cameraModeDelegates_.set(type, delegate);
      }
    }

    return delegate;
  }

  hasModeDelegate(type: CameraType): boolean {
    return this.cameraModeDelegates_.has(type) || Camera.modeDelegateFactories_.has(type);
  }

  /**
   * Runs the current mode delegate's onExit (if any). Call before discarding a
   * camera that may be in a delegate mode, so global overrides the delegate
   * installed (e.g. selected-color override) are cleaned up.
   */
  deactivateModeDelegate(): void {
    this.getModeDelegate_(this.cameraType)?.onExit(this);
    this.lastCameraType_ = this.cameraType;
  }

  private normForward_ = vec3.create();
  private normLeft_ = vec3.create();
  private normUp_ = vec3.create();

  // LVLH frame basis vectors for FIXED_TO_SAT mode (reused each frame)
  private lvlhRadial_ = vec3.create();
  private lvlhInTrack_ = vec3.create();
  private lvlhCrossTrack_ = vec3.create();
  private lvlhTempMatrix_ = mat4.create();

  private yawErr_ = <Radians>0;
  /**
   * Main source of projection matrix for rest of the application
   */
  projectionMatrix: mat4 = mat4.create();
  private singularMatrixWarned_ = false;
  get matrixWorld(): mat4 {
    const out = mat4.create();
    const inverted = mat4.invert(out, this.matrixWorldInverse);

    if (!inverted) {
      // matrixWorldInverse is singular (zero determinant); return identity so callers
      // reading [12]/[13]/[14] get a valid mat4 instead of null. See issue #1318.
      // Logged once per instance — getCamPos() reads this 3x/frame, so unguarded
      // logging would emit ~180 messages/sec while the singular state persists.
      if (!this.singularMatrixWarned_) {
        this.singularMatrixWarned_ = true;
        errorManagerInstance.debug('Camera.matrixWorld: matrixWorldInverse is non-invertible, returning identity');
      }

      return mat4.identity(out);
    }

    return inverted;
  }
  matrixWorldInverse = mat4.create();
  cameraType: CameraType = CameraType.FIXED_TO_EARTH;

  /**
   * Sub-region of the canvas this camera renders into (canvas px, y from bottom).
   * Null means the full drawing buffer (single-view default).
   */
  viewport: CameraViewportRect | null = null;

  private fov_: Radians | null = null;

  /**
   * Per-camera field of view. Falls back to settingsManager.fieldOfView until the
   * camera writes its own value, so the setting remains the initial/default FOV.
   */
  get fov(): Radians {
    return this.fov_ ?? settingsManager.fieldOfView;
  }

  set fov(val: Radians) {
    this.fov_ = val;
  }

  /**
   * Per-camera dot size range for the dots shader, driven by zoom level.
   * Null entries fall back to settingsManager.satShader values.
   */
  satShaderSizes: { minSize: number | null; maxSize: number | null } = { minSize: null, maxSize: null };

  /** Per-camera world shift override (2D modes pin the world at the origin). */
  worldShiftOverride: [number, number, number] | null = null;
  /** With a moving origin: things within this distance (km) of it move with it, which the temporal pass must know. */
  riderRadiusKm = 0;
  /** Per-camera clear color override (e.g. polar view uses dark gray). */
  clearColorOverride: [number, number, number, number] | null = null;
  /** Per-camera dot sizes (px) that replace the settings and the zoom-driven sizes; stars and planets with 0 are not drawn. */
  dotSizesOverride: { minSize: number; maxSize: number; starMinSize: number; opacity: number } | null = null;

  /** Resolved viewport rect, falling back to the full drawing buffer. */
  getViewportRect(surface: DrawingSize): CameraViewportRect {
    return this.viewport ?? { x: 0, y: 0, width: surface.drawingBufferWidth, height: surface.drawingBufferHeight };
  }

  /** Aspect ratio of this camera's viewport (full buffer when no viewport set). */
  getAspectRatio(surface: DrawingSize): number {
    const rect = this.getViewportRect(surface);

    return rect.width / rect.height;
  }

  /**
   * Converts canvas-relative mouse coordinates (CSS pixels, y from TOP) to this camera's
   * viewport-local normalized device coordinates.
   */
  getViewportNdc(surface: CanvasSurface, mouseX: number, mouseY: number): { x: number; y: number } {
    const point = toDrawingBuffer(surface, mouseX, mouseY);
    const rect = this.getViewportRect(surface);
    const topOffset = surface.drawingBufferHeight - (rect.y + rect.height);
    const x = ((point.x - rect.x) / rect.width) * 2 - 1;
    const y = -(((point.y - topOffset) / rect.height) * 2 - 1);

    return { x, y };
  }

  resetRotation() {
    if (this.cameraType !== CameraType.FPS) {
      this.state.isPanReset = true;
    }
    this.state.isLocalRotateReset = true;
    if (this.cameraType === CameraType.FIXED_TO_SAT_LVLH) {
      this.state.ftsRotateReset = true;
    }
  }

  zoomIn(): void {
    this.zoomWheel(-100);
  }

  zoomOut(): void {
    this.zoomWheel(100);
  }

  /**
   * One press of an on-screen zoom button. A wheel notch moves the camera by about a tenth, far too little for a
   * button, so a press changes the distance {@link Camera.ZOOM_BUTTON_FACTOR} times: the distance to the followed
   * satellite, or the height above the zoom floor when the camera orbits the center body.
   */
  zoomButton(isZoomIn: boolean): void {
    if (this.cameraType === CameraType.SATELLITE_FIRST_PERSON) {
      return;
    }

    const notches = Camera.ZOOM_BUTTON_NOTCHES_;
    const notch = isZoomIn ? -100 : 100;

    if (Camera.isFovZoomMode_(this.cameraType)) {
      this.zoomWheel(notch * notches);

      return;
    }
    if (this.getModeDelegate_(this.cameraType)) {
      // The flat map and polar view read only the direction of a wheel event, so send it several times.
      for (let i = 0; i < notches; i++) {
        this.zoomWheel(notch);
      }

      return;
    }

    this.state.isZoomIn = isZoomIn;
    if (settingsManager.isZoomStopsRotation) {
      this.autoRotate(false);
    }

    const factor = isZoomIn ? 1 / Camera.ZOOM_BUTTON_FACTOR : Camera.ZOOM_BUTTON_FACTOR;
    const targetDist = this.getFocusedTargetDistance_();

    if (targetDist > 0 && !settingsManager.isZoomStopsSnappedOnSat) {
      // Unsnapped, measure from the zoom target and not the eased zoom level, so quick presses add up.
      const standoff = this.state.camZoomSnappedOnSat
        ? this.state.camDistBuffer
        : Math.max(this.calcDistanceBasedOnZoom(this.state.zoomTarget) - targetDist, this.state.effectiveMinDistanceFromTarget);

      this.applyStandoffZoom_(targetDist, <Kilometers>(standoff * factor));

      return;
    }

    // Zoom level is the ZOOM_EXP root of the height above the floor. The minimum lets a press leave the floor itself.
    const from = isZoomIn ? this.state.zoomTarget : Math.max(this.state.zoomTarget, this.zoomOutFloor_() / 2);

    this.state.zoomTarget = from * factor ** (1 / ZOOM_EXP);
  }

  /** Camera modes where zooming changes the field of view. */
  private static isFovZoomMode_(type: CameraType): boolean {
    return type === CameraType.PLANETARIUM || type === CameraType.FPS || type === CameraType.ASTRONOMY;
  }

  autoRotate(val?: boolean): void {
    if (settingsManager.autoRotateSpeed === 0) {
      settingsManager.autoRotateSpeed = 0.0075;
    }

    if (typeof val === 'undefined') {
      this.state.isAutoRotate = !this.state.isAutoRotate;

      // If all auto rotate settings are off, set auto rotate left to true
      if (!settingsManager.isAutoRotateD && !settingsManager.isAutoRotateL && !settingsManager.isAutoRotateR && !settingsManager.isAutoRotateU) {
        settingsManager.isAutoRotateL = true;
      }

      return;
    }
    this.state.isAutoRotate = val;
  }

  /** True in the views where {@link moveTo} works: those that orbit the center body. */
  get canMove(): boolean {
    return CameraMoves.isPossible(this);
  }

  /** Go to a direction and a distance in a fixed time (ms), and hold them. See {@link CameraMoves}. */
  moveTo(target: CameraMoveTarget, duration: number): Promise<CameraArrival> {
    return this.moves_.start(this, target, duration);
  }

  /** Resolves when the running move or flight ends, or at once when there is none. */
  whenArrived(): Promise<CameraArrival> {
    return this.moves_.whenArrived(this);
  }

  /** Go to the end of whatever is moving the camera at once. */
  finishMove(): void {
    this.moves_.finish(this);
  }

  camSnap(pitch: Radians, yaw: Radians): void {
    // this.isPanReset = true
    this.state.camPitchTarget = pitch;
    this.state.camYawTarget = normalizeAngle(yaw);
    this.state.earthCenteredPitch = pitch;
    this.state.earthCenteredYaw = this.state.camYawTarget; // Use the normalized yaw
    // if (this.earthCenteredYaw_ < 0) this.earthCenteredYaw_ = <Radians>(this.earthCenteredYaw_ + TAU);
    this.state.isAutoPitchYawToTarget = true;
    this.state.hasPrevSatAngles = false;
  }

  changeCameraType() {
    const orbitManagerInstance = ServiceLocator.getOrbitManager();
    const sensorManagerInstance = ServiceLocator.getSensorManager();
    this.beginSmoothCameraTransition_();

    if (this.cameraType === CameraType.PLANETARIUM) {
      orbitManagerInstance.clearInViewOrbit(); // Clear Orbits if Switching from Planetarium View
    }

    this.cameraType = Camera.cameraCycleNext_[this.cameraType] ?? CameraType.MAX_CAMERA_TYPES;

    /*
     * Skip every mode whose prerequisite is missing: a selected satellite (ECI, LVLH, satellite
     * first person), a selected sensor (polar, planetarium, astronomy) or a registered Pro delegate
     * (flat map, polar). The cycle runs in enum order, so each skip lands on the next candidate,
     * which gets its own check. A mode is skipped only when it IS the candidate: an empty
     * selection must not bump a mode that does not need one (e.g. Earth view -> flat map).
     */
    const isSatSelected = FocusTarget.getInstance().primaryId !== -1;
    const isSensorSelected = sensorManagerInstance.isSensorSelected();

    while (this.cameraType < CameraType.MAX_CAMERA_TYPES && !this.isCycleCandidateAvailable_(this.cameraType, isSatSelected, isSensorSelected)) {
      this.cameraType++;
    }

    this.finishCameraCycle_(isSatSelected);

    EventBus.getInstance().emit(EventBusEvent.cameraTypeChanged, CameraType[this.cameraType]);
  }

  /** Next camera type in the V-key cycle; anything not listed (FPS, unknown) wraps to MAX_CAMERA_TYPES. */
  private static readonly cameraCycleNext_: Partial<Record<CameraType, CameraType>> = {
    [CameraType.FIXED_TO_EARTH]: CameraType.FLAT_MAP,
    [CameraType.FLAT_MAP]: CameraType.FIXED_TO_SAT_ECI,
    [CameraType.FIXED_TO_SAT_ECI]: CameraType.FIXED_TO_SAT_LVLH,
    [CameraType.FIXED_TO_SAT_LVLH]: CameraType.POLAR_VIEW,
    [CameraType.POLAR_VIEW]: CameraType.SATELLITE_FIRST_PERSON,
    [CameraType.SATELLITE_FIRST_PERSON]: CameraType.PLANETARIUM,
    [CameraType.PLANETARIUM]: CameraType.ASTRONOMY,
    [CameraType.ASTRONOMY]: CameraType.FPS,
  };

  private beginSmoothCameraTransition_(): void {
    // Snapshot current view for smooth camera transition before changing type. Anchor the
    // frozen "from" endpoint to the currently-followed object so it tracks the moving target
    // through the blend (prevents the mode-switch shake on small/close debris).
    if (settingsManager.isSmoothCameraTransitions) {
      this.transition.begin(this.matrixWorldInverse, Scene.getInstance().worldShift, Camera.getTransitionAnchor_(FocusTarget.getInstance().getPrimaryObject() as Satellite | null));
    }
  }

  private finishCameraCycle_(isSatSelected: boolean): void {
    if (this.cameraType === CameraType.FPS) {
      this.resetFpsPos_();
    }

    if (this.cameraType >= CameraType.MAX_CAMERA_TYPES) {
      const renderer = ServiceLocator.getRenderer();

      this.state.isLocalRotateReset = true;
      this.fov = 0.6 as Radians;
      renderer.updatePMatrix();
      if (isSatSelected) {
        this.state.camZoomSnappedOnSat = true;
        this.cameraType = CameraType.FIXED_TO_SAT_ECI;
      } else {
        this.cameraType = CameraType.FIXED_TO_EARTH;
      }
    }

    // When entering a satellite mode, re-run the full satellite selection pipeline
    // (same path as clicking the dot from FIXED_TO_EARTH) so orientation resets correctly.
    if (this.cameraType === CameraType.FIXED_TO_SAT_LVLH || this.cameraType === CameraType.FIXED_TO_SAT_ECI) {
      const focus = FocusTarget.getInstance();

      if (focus.primaryId !== -1) {
        focus.lastSatCameraType = this.cameraType;
        this.cameraType = CameraType.FIXED_TO_EARTH;
        FocusTarget.getInstance().requestSelect(focus.primaryId);
      }
    }
  }

  zoomWheel(delta: number): void {
    // No zoom in first-person satellite mode — camera is fixed at satellite position
    if (this.cameraType === CameraType.SATELLITE_FIRST_PERSON) {
      return;
    }

    this.state.isZoomIn = delta < 0;

    if (settingsManager.isZoomStopsRotation) {
      this.autoRotate(false);
    }

    // Delegate to plugin camera mode (e.g. flat map, polar view) if registered
    if (this.getModeDelegate_(this.cameraType)?.zoomWheel(this, delta)) {
      return;
    }

    this.applyWheelZoomDistance_(delta);

    this.zoomWheelFov_(delta);
  }

  private applyWheelZoomDistance_(delta: number): void {
    // Scale zoom sensitivity by current zoom level so zooming naturally decelerates when close to a body.
    // Use asymmetric scaling: full deceleration when zooming in, but a higher floor when zooming out
    // so the user isn't trapped at close zoom levels.
    const isZoomingOut = delta > 0;
    const zoomSensitivity = isZoomingOut ? Math.max(this.state.zoomLevel, this.zoomOutFloor_()) : Math.max(this.state.zoomLevel, 0.001);

    const unsnappedStandoff = this.getUnsnappedStandoff_();

    if (unsnappedStandoff !== null && unsnappedStandoff.standoff <= settingsManager.nearZoomLevel) {
      // Snap cleared (axis widget, gamepad, snapZoomToDistance) but the camera is still close to the
      // satellite: keep the proportional standoff dolly. The Earth-centered path below has a high
      // zoom-out sensitivity floor, so a first notch from a 30 m standoff jumped ~26 km.
      this.applyStandoffZoom_(unsnappedStandoff.targetDist, <Kilometers>(unsnappedStandoff.standoff * (1 + delta / 500)));
    } else if (settingsManager.isZoomStopsSnappedOnSat || FocusTarget.getInstance().primaryId === -1 || !this.state.camZoomSnappedOnSat) {
      // No satellite selected, not snapped, or snapping disabled — standard Earth-centered zoom
      this.state.zoomTarget += (delta / 100 / 25 / this.state.speedModifier) * zoomSensitivity;
    } else {
      // Satellite snapped — satellite-relative zoom via camDistBuffer.
      // snapToSat() converts camDistBuffer to zoomTarget each frame.
      // Proportional scaling: each scroll step changes distance by ~7%, giving
      // consistent feel at any distance (0.75km to 100,000km+).
      const fraction = delta / 500;

      this.state.camDistBuffer = <Kilometers>(this.state.camDistBuffer * (1 + fraction));
    }
  }

  /**
   * Standoff distance (camera to focused satellite) while the camera orbits the satellite but
   * camZoomSnappedOnSat is false. Null when snapped (camDistBuffer is authoritative then), when no
   * satellite is focused, or in a mode that does not orbit the satellite.
   */
  private getUnsnappedStandoff_(): { targetDist: number; standoff: number } | null {
    if (this.state.camZoomSnappedOnSat || (this.cameraType !== CameraType.FIXED_TO_SAT_ECI && this.cameraType !== CameraType.FIXED_TO_SAT_LVLH)) {
      return null;
    }

    const target = FocusTarget.getInstance().getPrimaryObject() as Satellite | null;

    if (!target || target.id === -1 || !target.position) {
      return null;
    }

    const targetDist = Math.sqrt(target.position.x ** 2 + target.position.y ** 2 + target.position.z ** 2);

    if (targetDist <= 0) {
      return null;
    }

    return { targetDist, standoff: Math.max(this.calcDistanceBasedOnZoom(this.state.zoomLevel) - targetDist, this.state.effectiveMinDistanceFromTarget) };
  }

  /**
   * snapToSat() only maintains camDistBuffer while camZoomSnappedOnSat is true. Once the snap is
   * cleared the buffer froze at its close value while the camera moved away, so the mesh gates that
   * read it (scene.ts, mesh-renderer.ts) kept treating a far camera as close. Mirror the real
   * standoff into it every frame instead.
   */
  private syncCamDistBufferToStandoff_(): void {
    if (settingsManager.isAutoZoomIn || settingsManager.isAutoZoomOut) {
      return;
    }

    const unsnapped = this.getUnsnappedStandoff_();

    if (unsnapped) {
      this.state.camDistBuffer = <Kilometers>unsnapped.standoff;
    }
  }

  /**
   * Smallest zoom-level step a scroll-out is allowed to move, as a fraction of the view's
   * full zoom range.
   *
   * Zoom level maps to distance as `z^ZOOM_EXP * (max - min) + min`, so below
   * `(min / (max - min)) ^ (1 / ZOOM_EXP)` the `min` term dominates and proportional steps
   * barely move the camera at all. That flat region is what the floor exists to push through -
   * without it you are trapped at close zoom.
   *
   * It used to be the constant 0.1, which is that value for the Earth view and nowhere else.
   * A deep-space probe view spans 50 m to 80 billion km, where the flat region ends around
   * 2e-4, so a floor of 0.1 was five hundred times too coarse: measured from Voyager's framing
   * distance, ONE notch went from 84 m to 24.4 km and the spacecraft vanished. Deriving the
   * floor from the range instead reproduces 0.1 for Earth (that is where the 0.245 comes from)
   * and gives the probe a ~6% step.
   */
  private static zoomOutSensitivityFloor_(): number {
    const range = settingsManager.maxZoomDistance - settingsManager.minZoomDistance;

    if (!(range > 0) || !(settingsManager.minZoomDistance > 0)) {
      return Camera.ZOOM_OUT_FLOOR_FRACTION_;
    }

    return Camera.ZOOM_OUT_FLOOR_FRACTION_ * (settingsManager.minZoomDistance / range) ** (1 / ZOOM_EXP);
  }

  /** Close to drawn ground a step out may be small: there is ground to see at every height. */
  private zoomOutFloor_(): number {
    return this.ground ? LEAST_GROUND_ZOOM * 2 : Camera.zoomOutSensitivityFloor_();
  }

  private zoomWheelFov_(delta: number) {
    if (Camera.isFovZoomMode_(this.cameraType)) {
      this.fov = (this.fov + delta * 0.0002) as Radians;
      if (this.fov > settingsManager.fieldOfViewMax) {
        this.fov = settingsManager.fieldOfViewMax;
      }
      if (this.fov < settingsManager.fieldOfViewMin) {
        this.fov = settingsManager.fieldOfViewMin as Radians;
      }
      this.fovTarget_ = this.fov;
      ServiceLocator.getRenderer().updatePMatrix();
    }
  }

  /**
   * Touch pinch-zoom (mobile). `pinchRatio` is the finger-spread ratio: > 1 = fingers spreading
   * (zoom in / move closer), < 1 = fingers pinching (zoom out / move away).
   *
   * When a satellite is focused and the camera is within the close-camera range (nearZoomLevel),
   * the zoom is applied in distance-from-satellite (standoff) space via camDistBuffer, so each
   * pinch step changes the distance by a consistent percentage - a precision dolly for inspecting
   * the 3D model that avoids the hypersensitive response of scaling the normalized zoom level
   * directly, whose exponential curve (distance = zoomLevel^ZOOM_EXP) makes a small pinch jump the
   * camera kilometers near an object.
   *
   * Beyond the close range the gesture switches to Earth-centered normalized zoom, whose
   * exponential curve covers orbit-to-whole-Earth in a couple of pinches - a proportional standoff
   * zoom would take dozens of pinch strokes to pull back to a whole-Earth view. Deployments that
   * cap the standoff (e.g. the companion ride-along sets maxDistanceFromTarget) never leave
   * standoff space, keeping the camera glued to its target.
   */
  zoomTouchPinch(pinchRatio: number): void {
    if (!Number.isFinite(pinchRatio) || pinchRatio <= 0) {
      return;
    }

    // Dampen the raw ratio toward 1.0 to soften pinch sensitivity.
    const dampenedRatio = 1 + (pinchRatio - 1) * settingsManager.touchPinchSensitivity;

    if (dampenedRatio <= 0) {
      return;
    }

    this.state.isZoomIn = pinchRatio > 1;

    if (settingsManager.isZoomStopsRotation) {
      this.autoRotate(false);
    }

    const targetDist = this.getFocusedTargetDistance_();

    if (targetDist > 0 && this.applyStandoffPinch_(targetDist, dampenedRatio)) {
      return;
    }

    this.applyEarthCenteredPinch_(targetDist, dampenedRatio);
  }

  /** Distance from the origin to the focused satellite, or 0 when no satellite is focused. */
  private getFocusedTargetDistance_(): number {
    const target = FocusTarget.getInstance().getPrimaryObject() as Satellite | null;
    const isSatFocused =
      !!target && target.id !== -1 && (this.cameraType === CameraType.FIXED_TO_SAT_ECI || this.cameraType === CameraType.FIXED_TO_SAT_LVLH || this.state.camZoomSnappedOnSat);

    return isSatFocused && target!.position ? Math.sqrt(target!.position.x ** 2 + target!.position.y ** 2 + target!.position.z ** 2) : 0;
  }

  /** @returns true when the pinch was applied in standoff space. */
  private applyStandoffPinch_(targetDist: number, dampenedRatio: number): boolean {
    if (this.state.camZoomSnappedOnSat) {
      // While zoom-snapped (desktop touchscreens), snapToSat() re-derives zoomTarget from
      // camDistBuffer every frame, so standoff space is the only space that sticks.
      this.applyStandoffZoom_(targetDist, <Kilometers>(this.state.camDistBuffer / dampenedRatio));

      return true;
    }

    // Mobile clears camZoomSnappedOnSat right after the selection snap, so derive the standoff
    // from the zoom target instead of camDistBuffer - after an Earth-centered pinch below, a
    // stale camDistBuffer would teleport the camera on the next close-range pinch.
    const currentStandoff = Math.max(this.calcDistanceBasedOnZoom(this.state.zoomTarget) - targetDist, this.state.effectiveMinDistanceFromTarget);
    const newStandoff = <Kilometers>(currentStandoff / dampenedRatio);

    if (newStandoff <= settingsManager.nearZoomLevel || this.state.maxDistanceFromTarget !== null) {
      this.applyStandoffZoom_(targetDist, newStandoff);

      return true;
    }

    return false;
  }

  private applyEarthCenteredPinch_(targetDist: number, dampenedRatio: number): void {
    // Earth-centered: proportional in normalized zoom space.
    this.state.zoomTarget /= dampenedRatio;

    // An Earth-centered pinch toward a focused satellite must not dive past the close-range
    // boundary in one step - land on it and let the standoff dolly take over from there.
    if (targetDist > 0 && dampenedRatio > 1 && this.calcDistanceBasedOnZoom(this.state.zoomTarget) < targetDist + settingsManager.nearZoomLevel) {
      this.applyStandoffZoom_(targetDist, settingsManager.nearZoomLevel);
    }
  }

  /**
   * Sets the camera standoff distance from the focused target and syncs the zoom target to it.
   * The camDistBuffer setter clamps to [effectiveMinDistanceFromTarget, maxDistanceFromTarget].
   */
  private applyStandoffZoom_(targetDist: number, standoff: Kilometers): void {
    this.state.camDistBuffer = standoff;
    this.state.zoomTarget = this.getZoomFromDistance(<Kilometers>(targetDist + this.state.camDistBuffer));
  }

  /**
   * Applies an incremental camera roll from a two-finger twist gesture. Touch input is already
   * rAF-throttled, so the delta is written directly to the current/target roll (no easing) to keep
   * the view glued to the fingers. The roll persists after the gesture ends, matching the desktop
   * Shift+MMB roll behavior.
   */
  rollTouchTwist(deltaRoll: Radians): void {
    if (!settingsManager.isLocalRotateEnabled || !Number.isFinite(deltaRoll)) {
      return;
    }

    const roll = normalizeAngle(<Radians>(this.state.localRotateCurrent.roll + deltaRoll));

    this.state.localRotateCurrent.roll = roll;
    this.state.localRotateTarget.roll = roll;
    this.state.localRotateSpeed.roll = <Radians>0;
  }

  changeZoom(zoom: ZoomValue | number): void {
    if (typeof zoom !== 'number') {
      throw new Error('Invalid Zoom Value');
    }
    if (zoom > 1 || zoom < 0) {
      throw new Error('Invalid Zoom Value');
    }
    // updateZoom_ cancels any target that disagrees with the last zoom direction that was asked for.
    this.state.isZoomIn = zoom < this.state.zoomLevel;
    this.state.zoomTarget = zoom;
  }

  /*
   * This is intentionally complex to reduce object creation and GC
   * Splitting it into subfunctions would not be optimal
   */
  draw(sensorPos?: { lat: number; lon: number; gmst: GreenwichMeanSiderealTime; x: number; y: number; z: number } | null): void {
    let target = FocusTarget.getInstance().getPrimaryObject() as Satellite | null;

    // TODO: This should be handled better
    target ??= <Satellite>(<unknown>{
      id: -1,
      missile: false,
      type: SpaceObjectType.UNKNOWN,
      static: false,
    });

    // Detect camera mode transitions for delegate enter/exit (handles direct cameraType assignment)
    if (this.lastCameraType_ !== this.cameraType) {
      this.getModeDelegate_(this.lastCameraType_)?.onExit(this);
      this.getModeDelegate_(this.cameraType)?.onEnter(this);

      if (this.cameraType === CameraType.FPS) {
        // Every entry starts from the default FPS pose, whatever route set cameraType
        this.resetFpsPos_();
      } else if (this.lastCameraType_ === CameraType.FPS) {
        this.resetScreenPan_();
      }

      // Set FOV target based on new camera mode
      if (this.isSatelliteFocusedMode_(this.cameraType)) {
        // We are entering a satellite-focused mode. If we came from a non-satellite mode,
        // capture the current non-satellite FOV so we can restore it on exit.
        if (!this.isSatelliteFocusedMode_(this.lastCameraType_)) {
          this.fovDefault_ = this.fovTarget_;
        }
        this.fovTarget_ = settingsManager.fieldOfViewSatellite;
      } else if (this.isSatelliteFocusedMode_(this.lastCameraType_)) {
        // We are exiting a satellite-focused mode; restore the last non-satellite FOV
        // (fall back to the current value if none was captured).
        this.fovTarget_ = this.fovDefault_ ?? this.fov;
      }
    }
    this.lastCameraType_ = this.cameraType;

    this.drawPreValidate_(sensorPos);
    mat4.identity(this.matrixWorldInverse);

    // Ensure we don't zoom in past our satellite
    if (this.cameraType === CameraType.FIXED_TO_SAT_LVLH || this.cameraType === CameraType.FIXED_TO_SAT_ECI) {
      if (target.id === -1 || target.type === SpaceObjectType.STAR) {
        this.cameraType = CameraType.FIXED_TO_EARTH;
      } else {
        const satAlt = <Kilometers>(Math.sqrt(target.position.x ** 2 + target.position.y ** 2 + target.position.z ** 2) - RADIUS_OF_EARTH);
        const minDist = this.state.effectiveMinDistanceFromTarget;

        if (this.calcDistanceBasedOnZoom() < satAlt + RADIUS_OF_EARTH + minDist) {
          this.state.zoomTarget = alt2zoom(satAlt, settingsManager.minZoomDistance, settingsManager.maxZoomDistance, minDist);
          this.state.zoomLevel = this.state.zoomTarget;
        }
      }
    }

    if (this.cameraType === CameraType.SATELLITE_FIRST_PERSON) {
      if (target.id === -1 || target.type === SpaceObjectType.STAR) {
        this.cameraType = CameraType.FIXED_TO_EARTH;
      }
    }

    /*
     * For FPS style movement rotate the this and then translate it
     * for traditional view, move the this and then rotate it
     */

    switch (this.cameraType) {
      case CameraType.FIXED_TO_EARTH: // pivot around the earth with earth in the center
        this.drawFixedToEarth_();
        break;
      case CameraType.FIXED_TO_SAT_LVLH: // Pivot around the satellite (LVLH frame)
        this.drawFixedToSatellite_(target);
        break;
      case CameraType.FIXED_TO_SAT_ECI: // Pivot around the satellite (ECI frame)
        this.drawFixedToSatelliteEci_(target);
        break;
      case CameraType.FPS: // FPS style movement
        this.drawFirstPersonView_();
        break;
      case CameraType.PLANETARIUM: {
        if (!sensorPos) {
          throw new Error('Sensor Position is undefined');
        }
        this.drawAstronomy_(sensorPos);
        break;
      }
      case CameraType.SATELLITE_FIRST_PERSON: {
        this.drawSatelliteFirstPerson_(target);
        break;
      }
      case CameraType.ASTRONOMY: {
        if (!sensorPos) {
          throw new Error('Sensor Position is undefined');
        }
        this.drawAstronomy_(sensorPos);
        break;
      }
      default:
        this.getModeDelegate_(this.cameraType)?.draw(this);
        break;
    }

    // Apply camera transition blending (smooth satellite selection changes). Pass the live
    // focused object so the blend keeps it centered (see CameraTransition.apply); `target` is
    // the id:-1 sentinel when nothing is focused, which resolves to no anchor.
    const scene = Scene.getInstance();
    const { worldShift, worldShiftBase } = scene;
    const obstacles = this.transition.leftBody ? scene.getFlightObstacles(this.transition.leftBody, this.transition.leftSatellite !== null) : undefined;
    const blendedView = this.transition.apply(
      this.matrixWorldInverse,
      worldShift,
      Camera.getTransitionAnchor_(target),
      worldShiftBase ? [...worldShiftBase] : undefined,
      obstacles
    );

    if (blendedView) {
      mat4.copy(this.matrixWorldInverse, blendedView);
    } else if (scene.isHeldOnPreviousBody && !this.worldShiftOverride && !this.isSatelliteFocusedMode_(this.cameraType)) {
      /*
       * This view is centered on the new body, but the frame is still placed around the one a flight left. That is the
       * other pane of a split view, and the frame in which a flight ends early or a slow frame skips past its end.
       */
      mat4.translate(this.matrixWorldInverse, this.matrixWorldInverse, [worldShiftBase[0] - worldShift[0], worldShiftBase[1] - worldShift[1], worldShiftBase[2] - worldShift[2]]);
    }
  }

  exitFixedToSat(): void {
    if (this.cameraType !== CameraType.FIXED_TO_SAT_LVLH && this.cameraType !== CameraType.FIXED_TO_SAT_ECI) {
      return;
    }

    // Capture camera's current ECI position BEFORE switching modes
    const camPosEci = this.getCamPosEarthCentered();
    const dist = <Kilometers>Math.sqrt(camPosEci[0] ** 2 + camPosEci[1] ** 2 + camPosEci[2] ** 2);

    this.state.ftsRotateReset = true;
    this.state.camDistBuffer = CameraState.MAX_CAM_DIST_BUFFER;
    this.state.hasPrevSatAngles = false;

    this.cameraType = CameraType.FIXED_TO_EARTH;

    if (dist > 0) {
      // Convert ECI position to pitch/yaw (same formulas as snapToSat)
      const xyRadius = Math.sqrt(camPosEci[0] ** 2 + camPosEci[1] ** 2);
      const pitch = <Radians>Math.atan2(camPosEci[2], xyRadius);
      const yaw = <Radians>(Math.atan2(camPosEci[1], camPosEci[0]) + TAU / 4);

      this.camSnap(pitch, yaw);

      // Enforce minimum altitude of 5000km when exiting satellite view
      const minDist = <Kilometers>(RADIUS_OF_EARTH + 15000);

      this.state.zoomTarget = this.getZoomFromDistance(<Kilometers>Math.max(dist, minDist));
    } else {
      // Fallback: use last known earth-centered angles
      this.camSnap(this.state.earthCenteredPitch, this.state.earthCenteredYaw);
      this.state.zoomTarget = this.state.earthCenteredLastZoom;
    }
  }

  getZoomFromDistance(distance: Kilometers): number {
    return ((distance - settingsManager.minZoomDistance) / (settingsManager.maxZoomDistance - settingsManager.minZoomDistance)) ** (1 / ZOOM_EXP);
  }

  /**
   * Start a smooth blend from the view currently on screen across to a new center body, so
   * selecting a planet, moon or probe travels there the way selecting a satellite travels to it.
   * Recentering re-bases the whole scene ({@link Scene.worldShift}) and rewrites the zoom limits in
   * a single frame, so without this the camera teleports.
   *
   * Call this BEFORE mutating `settingsManager.centerBody` or the zoom limits - the frozen "from"
   * endpoint is read out of the view matrix and world shift that are still on screen.
   */
  beginCenterBodyTransition(): void {
    /*
     * The blend orients the camera at whatever is at the origin of the shifted frame, so it is only
     * continuous from a mode that was already looking at it: orbiting Earth, or orbiting the
     * tracked satellite (which is what the world shift is centered on while one is selected). From
     * a first-person, planetarium or 2D view the first blended frame would swing to face the origin
     * - worse than the jump it replaces - so those modes keep the instant recenter. A flight to a far
     * body starts from any direction, so the two views from the ground may use that.
     */
    const isOrbitingCenter = this.cameraType === CameraType.FIXED_TO_EARTH || this.cameraType === CameraType.FIXED_TO_SAT_LVLH || this.cameraType === CameraType.FIXED_TO_SAT_ECI;

    const isOnGround = this.cameraType === CameraType.PLANETARIUM || this.cameraType === CameraType.ASTRONOMY;

    if (!settingsManager.isSmoothCameraTransitions || (!isOrbitingCenter && !isOnGround)) {
      // Drop any blend a preceding deselect started: it was aimed at the old world shift.
      this.transition.cancel();

      return;
    }

    this.transition.duration = settingsManager.cameraTransitionDuration;
    const scene = Scene.getInstance();

    this.transition.beginCenterBody(this.matrixWorldInverse, scene.worldShift, settingsManager.centerBody, isOnGround, scene.centeredSatellite);
  }

  /**
   * Frame the camera a fixed distance from whatever it is centered on, with none of the satellite
   * standoff bookkeeping. Level and target are both snapped: when {@link beginCenterBodyTransition} is
   * running the blend owns the animation, and when smooth transitions are disabled the move is
   * meant to be instant.
   *
   * Call this AFTER `settingsManager.minZoomDistance`/`maxZoomDistance` are updated - they define
   * the zoom curve the distance is converted through.
   */
  snapZoomToDistance(distance: Kilometers): void {
    const zoom = this.getZoomFromDistance(distance);

    if (!Number.isFinite(zoom)) {
      errorManagerInstance.debug(`Camera.snapZoomToDistance: ${distance} km is outside the current zoom limits`);

      return;
    }

    /*
     * Drop the satellite snap first: snapToSat() rewrites zoomTarget from camDistBuffer every
     * frame, and the zoomTarget setter restores earthCenteredLastZoom while the snap is still set.
     */
    this.state.camZoomSnappedOnSat = false;
    // updateZoom_ cancels any target that disagrees with the last zoom direction that was asked for.
    this.state.isZoomIn = zoom < this.state.zoomLevel;
    this.state.zoomTarget = zoom;
    this.state.zoomLevel = zoom;
  }

  /**
   * Calculates the zoom distance based on the zoom level
   *
   * Zoom level is ALWAYS raised to the power of ZOOM_EXP to ensure that zooming out is faster than zooming in
   * TODO: This should be handled before getting the zoomLevel_ value
   */
  calcDistanceBasedOnZoom(zoom: number = this.state.zoomLevel): Kilometers {
    return <Kilometers>(zoom ** ZOOM_EXP * (settingsManager.maxZoomDistance - settingsManager.minZoomDistance) + settingsManager.minZoomDistance);
  }

  /**
   * Calculates the X, Y, Z of the Camera based on the matrixWorld
   *
   * Used in RayCasting
   */
  getCamPos(origin = [0, 0, 0]): vec3 {
    this.state.position = vec3.fromValues(this.matrixWorld[12], this.matrixWorld[13], this.matrixWorld[14]);

    const relativePosition = vec3.create();

    vec3.subtract(relativePosition, this.state.position, origin);

    return relativePosition;
  }

  getDistFromEntity(entityPos: vec3): Kilometers {
    const position = this.getCamPosEarthCentered();

    return <Kilometers>Math.sqrt((position[0] - entityPos[0]) ** 2 + (position[1] - entityPos[1]) ** 2 + (position[2] - entityPos[2]) ** 2);
  }

  /**
   * Gets the camera position in Earth-Centered coordinates where the north pole is +Z
   */
  getCamPosEarthCentered(): vec3 {
    return this.getCamPos(Scene.getInstance().worldShift);
  }

  getDistFromEarth(): Kilometers {
    const position = this.getCamPosEarthCentered();

    return <Kilometers>Math.sqrt(position[0] ** 2 + position[1] ** 2 + position[2] ** 2);
  }

  /**
   * This is the direction the camera is facing
   */
  getCameraOrientation() {
    if (this.cameraType === CameraType.FIXED_TO_SAT_LVLH || this.cameraType === CameraType.SATELLITE_FIRST_PERSON) {
      const target = FocusTarget.getInstance().getPrimaryObject() as Satellite | null;

      if (target && this.computeLvlhFrame_(target)) {
        // Compute camera forward direction in LVLH frame
        const cosYaw = Math.cos(this.state.ftsYaw);
        const sinYaw = Math.sin(this.state.ftsYaw);
        const cosPitch = Math.cos(this.state.ftsPitch);
        const sinPitch = Math.sin(this.state.ftsPitch);

        if (this.cameraType === CameraType.SATELLITE_FIRST_PERSON) {
          // First person: default forward = +inTrack (velocity), yaw around radial, pitch around cross-track
          const ftX = cosYaw * this.lvlhInTrack_[0] + sinYaw * this.lvlhCrossTrack_[0];
          const ftY = cosYaw * this.lvlhInTrack_[1] + sinYaw * this.lvlhCrossTrack_[1];
          const ftZ = cosYaw * this.lvlhInTrack_[2] + sinYaw * this.lvlhCrossTrack_[2];

          const cfX = cosPitch * ftX - sinPitch * this.lvlhRadial_[0];
          const cfY = cosPitch * ftY - sinPitch * this.lvlhRadial_[1];
          const cfZ = cosPitch * ftZ - sinPitch * this.lvlhRadial_[2];

          return vec3.fromValues(cfX, cfY, cfZ);
        }

        const ftX = cosYaw * this.lvlhInTrack_[0] + sinYaw * this.lvlhCrossTrack_[0];
        const ftY = cosYaw * this.lvlhInTrack_[1] + sinYaw * this.lvlhCrossTrack_[1];
        const ftZ = cosYaw * this.lvlhInTrack_[2] + sinYaw * this.lvlhCrossTrack_[2];

        const cfX = cosPitch * ftX + sinPitch * this.lvlhRadial_[0];
        const cfY = cosPitch * ftY + sinPitch * this.lvlhRadial_[1];
        const cfZ = cosPitch * ftZ + sinPitch * this.lvlhRadial_[2];

        return vec3.fromValues(cfX, cfY, cfZ);
      }

      // Fallback to Earth-referenced
      const xRot = Math.sin(-this.state.ftsYaw) * Math.cos(this.state.ftsPitch);
      const yRot = Math.cos(this.state.ftsYaw) * Math.cos(this.state.ftsPitch);
      const zRot = Math.sin(-this.state.ftsPitch);

      return vec3.fromValues(xRot, yRot, zRot);
    }
    if (this.cameraType === CameraType.FIXED_TO_SAT_ECI) {
      const xRot = Math.sin(-this.state.ftsYaw) * Math.cos(this.state.ftsPitch);
      const yRot = Math.cos(this.state.ftsYaw) * Math.cos(this.state.ftsPitch);
      const zRot = Math.sin(-this.state.ftsPitch);

      return vec3.fromValues(xRot, yRot, zRot);
    }
    if (this.cameraType === CameraType.FIXED_TO_EARTH) {
      const xRot = Math.sin(-this.state.camYaw) * Math.cos(this.state.camPitch);
      const yRot = Math.cos(this.state.camYaw) * Math.cos(this.state.camPitch);
      const zRot = Math.sin(-this.state.camPitch);

      return vec3.fromValues(xRot, yRot, zRot);
    }

    return vec3.fromValues(0, 0, 0);
  }

  getCameraRadius(target: TemeVec3, centerBody: CelestialBody | Earth) {
    let targetDistanceFromEarth = 0;

    if (target) {
      const gmst = ServiceLocator.getTimeManager().gmst;

      this.state.camSnapToSat.altitude = SatMath.getAlt(target, gmst, centerBody.RADIUS as Kilometers);
      targetDistanceFromEarth = this.state.camSnapToSat.altitude + RADIUS_OF_EARTH;
    }
    const radius = this.calcDistanceBasedOnZoom() - targetDistanceFromEarth;

    return radius;
  }

  getForwardVector(): vec3 {
    const inverted = mat4.create();
    const forward = vec3.create();

    mat4.invert(inverted, this.matrixWorldInverse);
    vec3.transformMat4(forward, forward, inverted);

    return forward;
  }

  init() {
    this.state.zoomLevel = settingsManager.initZoomLevel ?? CameraState.DEFAULT_ZOOM;
    this.state.zoomTarget = settingsManager.initZoomLevel ?? CameraState.DEFAULT_ZOOM;

    this.inputHandler.init();

    EventBus.getInstance().on(EventBusEvent.selectSatData, () => {
      this.state.isAutoPitchYawToTarget = false;
    });
  }

  /**
   * Sets the camera to look at a specific latitude and longitude with a given zoom level.
   */
  lookAtLatLon(lat: Degrees, lon: Degrees, zoom?: ZoomValue | number, date = ServiceLocator.getTimeManager().simulationTimeObj): void {
    if (this.cameraType !== CameraType.FIXED_TO_EARTH) {
      this.cameraType = CameraType.FIXED_TO_EARTH;
    }

    if (zoom) {
      this.changeZoom(zoom);
    }

    // Leftover pan and tilt would leave the point off center.
    this.resetRotation();
    this.snapToGroundPoint(lat, lon, date);
  }

  /**
   * Turn the orbit camera so that a point on the ground is under the screen center. Keeps the camera mode, zoom,
   * pan and tilt. Stops auto-rotate, which would carry the point away from the center.
   */
  snapToGroundPoint(lat: Degrees, lon: Degrees, date: Date): void {
    // The screen center ray runs through the center of the Earth, so aim along the geocentric latitude of the point.
    const geocentricLat = <Degrees>(Math.atan((WGS84_B_KM / WGS84_A_KM) ** 2 * Math.tan(lat * DEG2RAD)) * RAD2DEG);
    // Same yaw-from-ECI relation as snapToSat(): right ascension (longitude + GMST) plus a quarter turn.
    const yaw = <Radians>(lon * DEG2RAD + SatMath.calculateTimeVariables(date).gmst + TAU / 4);

    this.autoRotate(false);
    this.camSnap(lat2pitch(geocentricLat), yaw);
  }

  /**
   * Put a TEME position at the screen center, from the near side (`isFaceEarth`) or through the Earth from the far side.
   */
  lookAtPosition(pos: TemeVec3, isFaceEarth: boolean): void {
    // TEME is already the camera's frame, so no time is needed: aim along the direction from the Earth's center.
    const declination = <Degrees>(Math.atan2(pos.z, Math.hypot(pos.x, pos.y)) * RAD2DEG);
    const yaw = <Radians>(Math.atan2(pos.y, pos.x) + TAU / 4 + (isFaceEarth ? 0 : TAU / 2));

    this.camSnap(lat2pitch(isFaceEarth ? declination : <Degrees>-declination), yaw);
  }

  lookAtStar(c: Star): void {
    const dotsManagerInstance = ServiceLocator.getDotsManager();
    const catalogManagerInstance = ServiceLocator.getCatalogManager();
    const lineManagerInstance = ServiceLocator.getLineManager();

    // Try with the pname
    const satId = starName2Id(catalogManagerInstance.objectCache, c.name, dotsManagerInstance.starIndex1, dotsManagerInstance.starIndex2);
    const sat = catalogManagerInstance.getObject(satId);

    if (sat === null) {
      throw new Error('Star not found');
    }

    lineManagerInstance.clear();
    this.cameraType = CameraType.FIXED_TO_EARTH; // Earth will block the view of the star
    this.lookAtPosition((sat as unknown as { position: TemeVec3 }).position, false);
  }

  setCameraType(val: CameraType) {
    if (typeof val !== 'number') {
      throw new TypeError();
    }
    if (val >= CameraType.MAX_CAMERA_TYPES || val < 0) {
      throw new RangeError();
    }

    this.cameraType = val;
    this.resetFpsPos_();
  }

  /** Whether the `v` cycle may stop on this mode with the current selection and plugins. */
  private isCycleCandidateAvailable_(type: CameraType, isSatSelected: boolean, isSensorSelected: boolean): boolean {
    switch (type) {
      case CameraType.FLAT_MAP:
        return this.hasModeDelegate(CameraType.FLAT_MAP);
      case CameraType.FIXED_TO_SAT_ECI:
      case CameraType.FIXED_TO_SAT_LVLH:
      case CameraType.SATELLITE_FIRST_PERSON:
        return isSatSelected;
      case CameraType.POLAR_VIEW:
        return isSensorSelected && this.hasModeDelegate(CameraType.POLAR_VIEW);
      case CameraType.PLANETARIUM:
      case CameraType.ASTRONOMY:
        return isSensorSelected && isCameraTypeInEdition(type);
      default:
        return true;
    }
  }

  /**
   * Return to a camera mode remembered earlier (e.g. the mode FPS View was entered from).
   * Satellite-relative modes re-run the selection pipeline, as the `v` cycle does, so the
   * orientation resets; a mode whose prerequisite is gone (no satellite, no sensor, no Pro
   * delegate) falls back to Earth view.
   */
  restoreCameraType(type: CameraType): void {
    const isSatSelected = FocusTarget.getInstance().primaryId !== -1;
    const isSensorSelected = ServiceLocator.getSensorManager()?.isSensorSelected() ?? false;

    if (this.isRestoreTypeUnavailable_(type, isSatSelected, isSensorSelected)) {
      this.cameraType = CameraType.FIXED_TO_EARTH;

      return;
    }

    if (type === CameraType.FIXED_TO_SAT_ECI || type === CameraType.FIXED_TO_SAT_LVLH) {
      const focus = FocusTarget.getInstance();

      focus.lastSatCameraType = type;
      this.cameraType = CameraType.FIXED_TO_EARTH;
      FocusTarget.getInstance().requestSelect(focus.primaryId);

      return;
    }

    this.cameraType = type;
  }

  private isRestoreTypeUnavailable_(type: CameraType, isSatSelected: boolean, isSensorSelected: boolean): boolean {
    const needsSat = Camera.isRestoreSatType_(type);
    const needsSensor = Camera.isRestoreSensorType_(type);
    const needsDelegate = type === CameraType.FLAT_MAP || type === CameraType.POLAR_VIEW;
    const isInvalid = Camera.isRestoreTypeInvalid_(type);

    return isInvalid || (needsSat && !isSatSelected) || (needsSensor && !isSensorSelected) || (needsDelegate && !this.hasModeDelegate(type));
  }

  private static isRestoreSatType_(type: CameraType): boolean {
    return type === CameraType.FIXED_TO_SAT_ECI || type === CameraType.FIXED_TO_SAT_LVLH || type === CameraType.SATELLITE_FIRST_PERSON;
  }

  private static isRestoreSensorType_(type: CameraType): boolean {
    return type === CameraType.POLAR_VIEW || type === CameraType.PLANETARIUM || type === CameraType.ASTRONOMY;
  }

  private static isRestoreTypeInvalid_(type: CameraType): boolean {
    return type <= CameraType.CURRENT || type >= CameraType.MAX_CAMERA_TYPES || type === CameraType.FPS || !isCameraTypeInEdition(type);
  }

  /**
   * camera function runs every frame that a satellite is selected. However, the user might have broken out of the zoom snap or angle snap. If so, don't change those targets.
   *
   * This is intentionally complex to reduce object creation and GC.
   *
   * Splitting it into subfunctions would not be optimal
   */
  snapToSat(sat: Satellite | MissileObject, simulationTime: Date, isApplyGlobalEffects = true) {
    if (typeof sat === 'undefined' || sat === null) {
      return;
    }
    if (!sat.isMissile() && !sat.isSatellite()) {
      return;
    }

    if (!sat.position) {
      throw new Error(`Object ${sat.id} has no position!`);
    }

    if (sat.position.x === 0 && sat.position.y === 0 && sat.position.z === 0) {
      ServiceLocator.getUiManager().toast(t7e('toasts.objectInsideEarth'), ToastMsgType.critical);
      FocusTarget.getInstance().requestSelect(-1);
      this.state.camZoomSnappedOnSat = false;
      this.state.camAngleSnappedOnSat = false;

      return;
    }

    if (this.state.camAngleSnappedOnSat) {
      this.state.camSnapToSat.pos = sat.position;
      this.state.camSnapToSat.radius = Math.sqrt(this.state.camSnapToSat.pos.x ** 2 + this.state.camSnapToSat.pos.y ** 2);
      this.state.camSnapToSat.yaw = <Radians>(Math.atan2(this.state.camSnapToSat.pos.y, this.state.camSnapToSat.pos.x) + TAU / 4);
      this.state.camSnapToSat.pitch = <Radians>Math.atan2(this.state.camSnapToSat.pos.z, this.state.camSnapToSat.radius);
      if (this.state.camSnapToSat.pitch === null || typeof this.state.camSnapToSat.pitch === 'undefined') {
        errorManagerInstance.info('Pitch Calculation Error');
        this.state.camSnapToSat.pitch = <Radians>0;
        this.state.camZoomSnappedOnSat = false;
        this.state.camAngleSnappedOnSat = false;
      }
      if (this.state.camSnapToSat.yaw === null || typeof this.state.camSnapToSat.yaw === 'undefined') {
        errorManagerInstance.info('Yaw Calculation Error');
        this.state.camSnapToSat.yaw = <Radians>0;
        this.state.camZoomSnappedOnSat = false;
        this.state.camAngleSnappedOnSat = false;
      }
      if (this.cameraType === CameraType.PLANETARIUM) {
        // camSnap(-pitch, -yaw)
      } else {
        this.camSnap(this.state.camSnapToSat.pitch, this.state.camSnapToSat.yaw);
      }
    }

    if (this.state.camZoomSnappedOnSat && !settingsManager.isAutoZoomIn && !settingsManager.isAutoZoomOut) {
      if (sat.active) {
        // if this is a satellite not a missile
        const { gmst } = SatMath.calculateTimeVariables(simulationTime);

        const centerBodyPosition = ServiceLocator.getScene().getBodyById(settingsManager.centerBody)!.position;
        const relativePosition = {
          x: (sat.position.x - centerBodyPosition[0]) as Kilometers,
          y: (sat.position.y - centerBodyPosition[1]) as Kilometers,
          z: (sat.position.z - centerBodyPosition[2]) as Kilometers,
        };
        const centerBody = ServiceLocator.getScene().getBodyById(settingsManager.centerBody)!;

        this.state.camSnapToSat.altitude = SatMath.getAlt(relativePosition, gmst, centerBody.RADIUS as Kilometers);
      }
      if (this.state.camSnapToSat.altitude) {
        // Back the camera off from the satellite's GEOCENTRIC distance (|position|) - exactly the
        // targetDistance the draw subtracts - so the settled standoff equals camDistBuffer. Deriving
        // it from geodetic altitude + a spherical Earth radius instead left an ellipsoid-shaped error
        // (geodetic altitude != |position| - RADIUS_OF_EARTH away from the equator) that changed the
        // apparent zoom from object to object as you stepped through them with [ / ].
        const geocentricDist = Math.sqrt(sat.position.x ** 2 + sat.position.y ** 2 + sat.position.z ** 2);

        this.state.camSnapToSat.camDistTarget = geocentricDist + this.state.camDistBuffer;
      } else {
        this.state.camSnapToSat.camDistTarget = RADIUS_OF_EARTH + this.state.camDistBuffer; // Stay out of the center of the earth. You will get stuck there.
        errorManagerInstance.info(`Zoom Calculation Error: ${this.state.camSnapToSat.altitude} -- ${this.state.camSnapToSat.camDistTarget}`);
        this.state.camZoomSnappedOnSat = false;
        this.state.camAngleSnappedOnSat = false;
      }

      this.state.camSnapToSat.camDistTarget =
        this.state.camSnapToSat.camDistTarget < settingsManager.minZoomDistance ? settingsManager.minZoomDistance + 10 : this.state.camSnapToSat.camDistTarget;

      this.state.zoomTarget =
        ((this.state.camSnapToSat.camDistTarget - settingsManager.minZoomDistance) / (settingsManager.maxZoomDistance - settingsManager.minZoomDistance)) ** (1 / ZOOM_EXP);

      if (isApplyGlobalEffects) {
        if (!settingsManager.isMobileModeEnabled) {
          settingsManager.selectedColor = [0, 0, 0, 0];
        } else {
          settingsManager.selectedColor = settingsManager.selectedColorFallback;
        }
      }

      if (this.isZoomJumpPending_) {
        this.isZoomJumpPending_ = false;
        this.state.zoomLevel = this.state.zoomTarget;
      }

      // A phone lets go of the zoom after the first frame, except where the object would get away from the camera.
      if (settingsManager.isMobileModeEnabled && !Camera.needsSteadyFollow_(sat)) {
        this.state.camZoomSnappedOnSat = false;
      }
    }

    // Hide the selected satellite's dot once the camera is close enough that the 3D mesh model
    // renders in its place; restore it when zoomed back out. (The logarithmic depth buffer means
    // there is no longer a near/far renderer to switch for z-buffer precision.)
    if (this.state.camZoomSnappedOnSat && isApplyGlobalEffects) {
      settingsManager.selectedColor = this.state.camDistBuffer <= settingsManager.nearZoomLevel ? [0, 0, 0, 0] : settingsManager.selectedColorFallback;
    }

    this.updateSatShaderSizes();
  }

  /** Go to the follow distance of the selected object at the next frame, without easing. */
  jumpToFollowDistance(): void {
    this.isZoomJumpPending_ = true;
    this.state.camZoomSnappedOnSat = true;
  }

  /** Low-altitude flights that ask for it, and craft in deep space, which can move millions of km while the camera comes closer. */
  private static needsSteadyFollow_(sat: Satellite | MissileObject): boolean {
    if (isOemObject(sat) && sat.followRenderedPosition) {
      return true;
    }
    const { x, y, z } = sat.position;

    return Math.hypot(x, y, z) > Camera.DEEP_SPACE_FOLLOW_KM_;
  }

  /**
   * Move the picture on the screen without turning the camera, for example to center a scene above a panel.
   * Shares of the picture's width and height; positive is right and up. It stays until it is set again.
   */
  setViewShift(x: number, y: number): void {
    this.viewShift_ = [x, y];
    ServiceLocator.getRenderer().updatePMatrix();
  }

  panUp() {
    settingsManager.isAutoPanU = !settingsManager.isAutoPanU;
  }

  panDown() {
    settingsManager.isAutoPanD = !settingsManager.isAutoPanD;
  }

  panLeft() {
    settingsManager.isAutoPanL = !settingsManager.isAutoPanL;
  }

  panRight() {
    settingsManager.isAutoPanR = !settingsManager.isAutoPanR;
  }

  /**
   * Calculate the camera's position and camera matrix
   */
  update(dt: Milliseconds) {
    this.updatePan_(dt);
    if (!this.walk.update(this, dt, globalThis.innerHeight) || this.state.isLocalRotateReset) {
      this.updateLocalRotation_(dt);
    }
    if (!this.walk.isOn) {
      this.updatePitchYawSpeeds_(dt);
    }
    this.updateFtsRotation_(dt);

    this.state.camRotateSpeed *= settingsManager.momentumDamping ** dt;

    this.updateModeMovement_(dt);
    this.updateAutoRotate_(dt);

    this.updateZoom_(dt);
    this.syncCamDistBufferToStandoff_();
    this.updateFovLerp_(dt);

    this.updateCameraSnapMode(dt);
    this.moves_.update(this);

    this.updateEarthRotationCompensation_();
    this.clampCamPitch_();

    // Wrap camYaw to [0, TAU) — use modulo to handle multi-revolution overflow
    this.state.camYaw = <Radians>(((this.state.camYaw % TAU) + TAU) % TAU);

    this.moves_.afterUpdate(this);
    this.syncEarthCenteredAngles_();
    this.getModeDelegate_(this.cameraType)?.afterUpdate?.(this, dt);
  }

  private updateModeMovement_(dt: Milliseconds): void {
    if (this.cameraType === CameraType.ASTRONOMY || this.cameraType === CameraType.PLANETARIUM) {
      this.updateAstronomyLookAround_(dt);

      return;
    }
    if (this.cameraType === CameraType.FPS) {
      this.updateFpsMovement_(dt);

      return;
    }
    const modeDelegate = this.getModeDelegate_(this.cameraType);

    if (modeDelegate) {
      modeDelegate.update(this, dt);

      return;
    }

    if (this.state.camPitchSpeed !== 0) {
      this.state.camPitch = <Radians>(this.state.camPitch + this.state.camPitchSpeed * dt);
    }
    if (this.state.camYawSpeed !== 0) {
      this.state.camYaw = <Radians>(this.state.camYaw + this.state.camYawSpeed * dt);
    }
    if (this.state.camRotateSpeed !== 0) {
      this.state.fpsRotate = <Degrees>(this.state.fpsRotate + this.state.camRotateSpeed * dt);
    }
  }

  private updateAutoRotate_(dt: Milliseconds): void {
    if (!this.state.isAutoRotate) {
      return;
    }
    // Close to drawn ground it would race over it.
    const speed = settingsManager.autoRotateSpeed * groundDragScale(this.ground, 1);

    if (settingsManager.isAutoRotateL) {
      this.state.camYaw = <Radians>(this.state.camYaw - speed * dt * this.inputHandler.isHoldingDownAKey);
    }
    if (settingsManager.isAutoRotateR) {
      this.state.camYaw = <Radians>(this.state.camYaw + speed * dt * this.inputHandler.isHoldingDownAKey);
    }
    if (settingsManager.isAutoRotateU) {
      this.state.camPitch = <Radians>(this.state.camPitch + (speed / 2) * dt * this.inputHandler.isHoldingDownAKey);
    }
    if (settingsManager.isAutoRotateD) {
      this.state.camPitch = <Radians>(this.state.camPitch - (speed / 2) * dt * this.inputHandler.isHoldingDownAKey);
    }
  }

  /**
   * Compensate for Earth rotation in FIXED_TO_EARTH mode
   * so the camera stays fixed to geographic coordinates
   */
  private updateEarthRotationCompensation_(): void {
    // Around another body nothing turns with Earth. A plugin that draws the ground of one holds the camera above it.
    if (this.cameraType !== CameraType.FIXED_TO_EARTH || !settingsManager.isCompensateForEarthRotation || this.ground || settingsManager.centerBody !== SolarBody.Earth) {
      this.state.hasPrevGmst = false;

      return;
    }

    const currentGmst = ServiceLocator.getTimeManager().gmst;

    if (this.state.hasPrevGmst) {
      const deltaGmst = <Radians>(currentGmst - this.state.prevGmst);

      if (deltaGmst !== 0) {
        this.state.camYaw = <Radians>(this.state.camYaw + deltaGmst);
        if (!this.state.camAngleSnappedOnSat) {
          this.state.camYawTarget = <Radians>(this.state.camYawTarget + deltaGmst);
        }
      }
    }

    this.state.prevGmst = currentGmst;
    this.state.hasPrevGmst = true;
  }

  private clampCamPitch_(): void {
    if (this.cameraType === CameraType.FIXED_TO_SAT_LVLH || this.cameraType === CameraType.FIXED_TO_SAT_ECI || this.cameraType === CameraType.SATELLITE_FIRST_PERSON) {
      // No pitch clamping — allow continuous rotation around the satellite
      // Wrap to [-TAU, TAU] to prevent unbounded growth
      if (this.state.camPitch > TAU) {
        this.state.camPitch = <Radians>(this.state.camPitch - TAU);
      }
      if (this.state.camPitch < -TAU) {
        this.state.camPitch = <Radians>(this.state.camPitch + TAU);
      }

      return;
    }

    if (this.state.camPitch > TAU / 4) {
      this.state.camPitch = <Radians>(TAU / 4);
    }
    if (this.state.camPitch < -TAU / 4) {
      this.state.camPitch = <Radians>(-TAU / 4);
    }
  }

  private syncEarthCenteredAngles_(): void {
    if (this.cameraType !== CameraType.FIXED_TO_EARTH) {
      return;
    }

    this.state.earthCenteredPitch = this.state.camPitch;
    this.state.earthCenteredYaw = this.state.camYaw;
    if (this.state.earthCenteredYaw < 0) {
      this.state.earthCenteredYaw = <Radians>(this.state.earthCenteredYaw + TAU);
    }
  }

  zoomLevel(): number {
    return this.state.zoomLevel;
  }

  private astronomyEye_ = vec3.create();
  private astronomyZenith_ = vec3.create();
  private astronomyEast_ = vec3.create();
  private astronomyNorth_ = vec3.create();

  private drawAstronomy_(sensorPos: { lat: number; lon: number; gmst: GreenwichMeanSiderealTime; x: number; y: number; z: number }) {
    // Eye position = sensor ECI position
    vec3.set(this.astronomyEye_, sensorPos.x, sensorPos.y, sensorPos.z);

    // Zenith = radial direction (normalized sensor position)
    vec3.normalize(this.astronomyZenith_, this.astronomyEye_);

    // Compute tangent plane basis vectors
    // Use X-axis instead of Z-axis near poles to avoid degenerate cross product
    const refAxis = Math.abs(this.astronomyZenith_[2]) > 0.99 ? vec3.fromValues(1, 0, 0) : vec3.fromValues(0, 0, 1);

    // East = normalize(cross(refAxis, zenith))
    vec3.cross(this.astronomyEast_, refAxis, this.astronomyZenith_);
    vec3.normalize(this.astronomyEast_, this.astronomyEast_);

    // North = normalize(cross(zenith, east))
    vec3.cross(this.astronomyNorth_, this.astronomyZenith_, this.astronomyEast_);
    vec3.normalize(this.astronomyNorth_, this.astronomyNorth_);

    // Build camera axes from azimuth (fpsYaw) and elevation (fpsPitch)
    // This avoids mat4.lookAt which degenerates when forward ≈ up (at zenith)
    const azRad = this.state.fpsYaw * DEG2RAD;
    const elRad = this.state.fpsPitch * DEG2RAD;
    const cosEl = Math.cos(elRad);
    const sinEl = Math.sin(elRad);
    const cosAz = Math.cos(azRad);
    const sinAz = Math.sin(azRad);

    // Step 1: Rotate base frame by azimuth around zenith
    // forwardTangent = cos(az)*north + sin(az)*east  (forward projected on tangent plane)
    // right = cos(az)*east - sin(az)*north
    const ftX = cosAz * this.astronomyNorth_[0] + sinAz * this.astronomyEast_[0];
    const ftY = cosAz * this.astronomyNorth_[1] + sinAz * this.astronomyEast_[1];
    const ftZ = cosAz * this.astronomyNorth_[2] + sinAz * this.astronomyEast_[2];

    const rX = cosAz * this.astronomyEast_[0] - sinAz * this.astronomyNorth_[0];
    const rY = cosAz * this.astronomyEast_[1] - sinAz * this.astronomyNorth_[1];
    const rZ = cosAz * this.astronomyEast_[2] - sinAz * this.astronomyNorth_[2];

    // Step 2: Rotate by elevation around the right axis
    // camForward = cos(el)*forwardTangent + sin(el)*zenith
    // camUp = -sin(el)*forwardTangent + cos(el)*zenith
    // camRight = right (unchanged)
    const cfX = cosEl * ftX + sinEl * this.astronomyZenith_[0];
    const cfY = cosEl * ftY + sinEl * this.astronomyZenith_[1];
    const cfZ = cosEl * ftZ + sinEl * this.astronomyZenith_[2];

    const cuX = -sinEl * ftX + cosEl * this.astronomyZenith_[0];
    const cuY = -sinEl * ftY + cosEl * this.astronomyZenith_[1];
    const cuZ = -sinEl * ftZ + cosEl * this.astronomyZenith_[2];

    // Step 3: Build view matrix manually (world-to-camera)
    //
    // The projection matrix includes eciToOpenGlMat (E) which swaps Y/Z axes:
    //   X_gl = X_eci,  Y_gl = Z_eci,  Z_gl = -Y_eci
    //
    // To get the correct view matrix for ECI coordinates, we compute:
    //   V_eci = E^-1 * L_gl * E
    // where L_gl is the standard OpenGL lookAt matrix.
    // This yields: Row 0 = right, Row 1 = forward, Row 2 = up (all positive)
    // with negative dot-product translations (standard lookAt pattern).
    const eyeX = this.astronomyEye_[0];
    const eyeY = this.astronomyEye_[1];
    const eyeZ = this.astronomyEye_[2];

    const tx = -(rX * eyeX + rY * eyeY + rZ * eyeZ);
    const ty = -(cfX * eyeX + cfY * eyeY + cfZ * eyeZ);
    const tz = -(cuX * eyeX + cuY * eyeY + cuZ * eyeZ);

    // Column-major layout for glMatrix
    // V_eci = E^-1 * L_gl * E  where E = eciToOpenGlMat
    // This similarity transform accounts for the ECI→OpenGL axis swap (Y↔Z)
    // Row 0: right,  Row 1: forward (positive),  Row 2: up (positive)
    this.matrixWorldInverse[0] = rX;
    this.matrixWorldInverse[1] = cfX;
    this.matrixWorldInverse[2] = cuX;
    this.matrixWorldInverse[3] = 0;
    this.matrixWorldInverse[4] = rY;
    this.matrixWorldInverse[5] = cfY;
    this.matrixWorldInverse[6] = cuY;
    this.matrixWorldInverse[7] = 0;
    this.matrixWorldInverse[8] = rZ;
    this.matrixWorldInverse[9] = cfZ;
    this.matrixWorldInverse[10] = cuZ;
    this.matrixWorldInverse[11] = 0;
    this.matrixWorldInverse[12] = tx;
    this.matrixWorldInverse[13] = ty;
    this.matrixWorldInverse[14] = tz;
    this.matrixWorldInverse[15] = 1;
  }

  private drawFixedToEarth_() {
    // 4. Rotate the camera around the new local origin
    mat4.rotateX(this.matrixWorldInverse, this.matrixWorldInverse, -this.state.localRotateCurrent.pitch);
    mat4.rotateY(this.matrixWorldInverse, this.matrixWorldInverse, -this.state.localRotateCurrent.roll);
    mat4.rotateZ(this.matrixWorldInverse, this.matrixWorldInverse, -this.state.localRotateCurrent.yaw);

    // 3. Adjust for panning
    mat4.translate(this.matrixWorldInverse, this.matrixWorldInverse, [this.state.panCurrent.x, this.state.panCurrent.y, this.state.panCurrent.z]);

    // 2. Back away from the earth in the Y direction (depth)
    mat4.translate(this.matrixWorldInverse, this.matrixWorldInverse, [0, this.calcDistanceBasedOnZoom(), 0]);
    // 1. Rotate around the earth (0,0,0)
    mat4.rotateX(this.matrixWorldInverse, this.matrixWorldInverse, this.state.earthCenteredPitch);
    mat4.rotateZ(this.matrixWorldInverse, this.matrixWorldInverse, -this.state.earthCenteredYaw);
  }

  private drawFirstPersonView_() {
    // Rotate the camera
    mat4.rotate(this.matrixWorldInverse, this.matrixWorldInverse, -this.state.fpsPitch * DEG2RAD, [1, 0, 0]);
    mat4.rotate(this.matrixWorldInverse, this.matrixWorldInverse, this.state.fpsYaw * DEG2RAD, [0, 0, 1]);
    // Move the camera to the FPS position
    mat4.translate(this.matrixWorldInverse, this.matrixWorldInverse, [this.state.fpsPos[0], this.state.fpsPos[1], -this.state.fpsPos[2]]);
  }

  /**
   * Compute LVLH/RIC basis vectors from satellite ECI position and velocity.
   * Returns false if velocity is zero/missing (degenerate case).
   */
  private computeLvlhFrame_(target: Satellite | MissileObject | OemObject): boolean {
    const { position: pos, velocity: vel } = target;

    if (vel.x * vel.x + vel.y * vel.y + vel.z * vel.z < 1e-12) {
      return false;
    }

    // Radial: normalized position vector (away from Earth)
    vec3.set(this.lvlhRadial_, pos.x, pos.y, pos.z);
    vec3.normalize(this.lvlhRadial_, this.lvlhRadial_);

    // Cross-Track: normalize(R x V) = orbit normal (angular momentum direction)
    const velVec = vec3.fromValues(vel.x, vel.y, vel.z);

    vec3.cross(this.lvlhCrossTrack_, this.lvlhRadial_, velVec);
    vec3.normalize(this.lvlhCrossTrack_, this.lvlhCrossTrack_);

    // In-Track: C x R (perpendicular to both, approximately aligned with velocity)
    vec3.cross(this.lvlhInTrack_, this.lvlhCrossTrack_, this.lvlhRadial_);
    vec3.normalize(this.lvlhInTrack_, this.lvlhInTrack_);

    return true;
  }

  private drawFixedToSatellite_(target: Satellite | MissileObject | OemObject) {
    if (!this.computeLvlhFrame_(target)) {
      // Velocity is zero — fall back to ECI-style draw
      this.drawFixedToSatelliteEci_(target);

      return;
    }

    const yawRad = this.state.ftsYaw;
    const pitchRad = -this.state.ftsPitch;
    const cosYaw = Math.cos(yawRad);
    const sinYaw = Math.sin(yawRad);
    const cosPitch = Math.cos(pitchRad);
    const sinPitch = Math.sin(pitchRad);

    // Step 1: Rotate base LVLH frame by yaw around Radial axis
    // Default forward = +inTrack (looking along velocity direction)
    // Default up = +radial (away from Earth, local zenith)
    // Default right = -crossTrack (negated for right-handed view matrix)

    const ftX = cosYaw * this.lvlhInTrack_[0] + sinYaw * this.lvlhCrossTrack_[0];
    const ftY = cosYaw * this.lvlhInTrack_[1] + sinYaw * this.lvlhCrossTrack_[1];
    const ftZ = cosYaw * this.lvlhInTrack_[2] + sinYaw * this.lvlhCrossTrack_[2];

    // Negate right vector: LVLH (R,I,C) is right-handed, so camera (C,-R,I) would be
    // left-handed — negating right fixes the handedness and prevents texture mirroring
    const rX = -(cosYaw * this.lvlhCrossTrack_[0] - sinYaw * this.lvlhInTrack_[0]);
    const rY = -(cosYaw * this.lvlhCrossTrack_[1] - sinYaw * this.lvlhInTrack_[1]);
    const rZ = -(cosYaw * this.lvlhCrossTrack_[2] - sinYaw * this.lvlhInTrack_[2]);

    // Step 2: Rotate by pitch around the right axis
    // camForward = cos(pitch)*forwardTangent + sin(pitch)*radial
    // camUp = -sin(pitch)*forwardTangent + cos(pitch)*radial
    const cfX = cosPitch * ftX + sinPitch * this.lvlhRadial_[0];
    const cfY = cosPitch * ftY + sinPitch * this.lvlhRadial_[1];
    const cfZ = cosPitch * ftZ + sinPitch * this.lvlhRadial_[2];

    const cuX = -sinPitch * ftX + cosPitch * this.lvlhRadial_[0];
    const cuY = -sinPitch * ftY + cosPitch * this.lvlhRadial_[1];
    const cuZ = -sinPitch * ftZ + cosPitch * this.lvlhRadial_[2];

    // Step 3: Compute eye position (satellite pos + worldShift - camForward * distance)
    // worldShift accounts for non-Earth center bodies (shaders add it to all vertices)
    // Align an opted-in low-altitude flight with its ground-rotated dot. A worker tick
    // can move the drawn position by more than the whole close-up field of view.
    const followDot = isOemObject(target) && target.followRenderedPosition;
    const rendered = followDot ? ServiceLocator.getDotsManager().getRenderedPositionArray(target.id) : null;
    const satPos = rendered ? { x: rendered[0], y: rendered[1], z: rendered[2] } : target.position;
    const worldShift = Scene.getInstance().worldShift;
    const shiftedSatX = satPos.x + worldShift[0];
    const shiftedSatY = satPos.y + worldShift[1];
    const shiftedSatZ = satPos.z + worldShift[2];
    const targetDistance = Math.sqrt(satPos.x ** 2 + satPos.y ** 2 + satPos.z ** 2);
    const camDistFromSat = followDot && this.state.camZoomSnappedOnSat ? this.state.camDistBuffer : this.calcDistanceBasedOnZoom() - targetDistance;

    const eyeX = shiftedSatX - cfX * camDistFromSat;
    const eyeY = shiftedSatY - cfY * camDistFromSat;
    const eyeZ = shiftedSatZ - cfZ * camDistFromSat;

    // Step 4: Translation component (dot products)
    const tx = -(rX * eyeX + rY * eyeY + rZ * eyeZ);
    const ty = -(cfX * eyeX + cfY * eyeY + cfZ * eyeZ);
    const tz = -(cuX * eyeX + cuY * eyeY + cuZ * eyeZ);

    // Step 5: Build LVLH view matrix into temp
    // V_eci = E^-1 * L_gl * E  (same layout as drawAstronomy_)
    // Row 0: right, Row 1: forward, Row 2: up
    this.lvlhTempMatrix_[0] = rX;
    this.lvlhTempMatrix_[1] = cfX;
    this.lvlhTempMatrix_[2] = cuX;
    this.lvlhTempMatrix_[3] = 0;
    this.lvlhTempMatrix_[4] = rY;
    this.lvlhTempMatrix_[5] = cfY;
    this.lvlhTempMatrix_[6] = cuY;
    this.lvlhTempMatrix_[7] = 0;
    this.lvlhTempMatrix_[8] = rZ;
    this.lvlhTempMatrix_[9] = cfZ;
    this.lvlhTempMatrix_[10] = cuZ;
    this.lvlhTempMatrix_[11] = 0;
    this.lvlhTempMatrix_[12] = tx;
    this.lvlhTempMatrix_[13] = ty;
    this.lvlhTempMatrix_[14] = tz;
    this.lvlhTempMatrix_[15] = 1;

    // Step 6: Apply local rotation and pan first (to identity matrixWorldInverse),
    // then right-multiply the LVLH base — same order as drawFixedToEarth_
    // so local rot and pan act in view/screen space, not world space
    mat4.rotateX(this.matrixWorldInverse, this.matrixWorldInverse, -this.state.localRotateCurrent.pitch);
    mat4.rotateY(this.matrixWorldInverse, this.matrixWorldInverse, -this.state.localRotateCurrent.roll);
    mat4.rotateZ(this.matrixWorldInverse, this.matrixWorldInverse, -this.state.localRotateCurrent.yaw);

    // Scale pan by camera distance from satellite so it feels consistent at any orbit altitude
    const panScale = Math.max(camDistFromSat / 6371, 0.00025);

    mat4.translate(this.matrixWorldInverse, this.matrixWorldInverse, [this.state.panCurrent.x * panScale, this.state.panCurrent.y * panScale, this.state.panCurrent.z * panScale]);

    // Step 7: Combine — V = localRot * pan * lvlhView
    mat4.multiply(this.matrixWorldInverse, this.matrixWorldInverse, this.lvlhTempMatrix_);
  }

  /**
   * Draw the camera pivoting around a satellite using Earth-referenced (ECI) coordinates.
   * Simpler than LVLH — no orbital frame needed, works for any object including zero-velocity.
   */
  private drawFixedToSatelliteEci_(target: Satellite | MissileObject | OemObject) {
    mat4.rotateX(this.matrixWorldInverse, this.matrixWorldInverse, -this.state.localRotateCurrent.pitch);
    mat4.rotateY(this.matrixWorldInverse, this.matrixWorldInverse, -this.state.localRotateCurrent.roll);
    mat4.rotateZ(this.matrixWorldInverse, this.matrixWorldInverse, -this.state.localRotateCurrent.yaw);

    mat4.translate(this.matrixWorldInverse, this.matrixWorldInverse, [this.state.panCurrent.x, this.state.panCurrent.y, this.state.panCurrent.z]);

    // A vec3 holds 32-bit numbers. At Mars that would move the camera by kilometers.
    const targetDistance = Math.hypot(target.position.x, target.position.y, target.position.z);

    mat4.translate(this.matrixWorldInverse, this.matrixWorldInverse, [0, this.calcDistanceBasedOnZoom() - targetDistance, 0]);

    mat4.rotateX(this.matrixWorldInverse, this.matrixWorldInverse, this.state.ftsPitch);
    mat4.rotateZ(this.matrixWorldInverse, this.matrixWorldInverse, -this.state.ftsYaw);
  }

  /**
   * First-person camera fixed at the satellite's position using LVLH frame.
   * Default look direction: +inTrack (velocity). Yaw around radial, pitch around cross-track.
   * Falls back to old lookAt-based approach when velocity is zero.
   */
  private drawSatelliteFirstPerson_(target: Satellite | MissileObject | OemObject) {
    if (!this.computeLvlhFrame_(target)) {
      this.drawSatelliteFirstPersonFallback_(target);

      return;
    }

    const yawRad = this.state.ftsYaw;
    const pitchRad = -this.state.ftsPitch;
    const cosYaw = Math.cos(yawRad);
    const sinYaw = Math.sin(yawRad);
    const cosPitch = Math.cos(pitchRad);
    const sinPitch = Math.sin(pitchRad);

    // Default forward = +inTrack (velocity direction)
    // Default up = +radial (away from Earth)
    // Default right = -crossTrack (negated for right-handed view matrix)

    // Step 1: Yaw rotation around radial axis — rotates forward from inTrack toward crossTrack
    const ftX = cosYaw * this.lvlhInTrack_[0] + sinYaw * this.lvlhCrossTrack_[0];
    const ftY = cosYaw * this.lvlhInTrack_[1] + sinYaw * this.lvlhCrossTrack_[1];
    const ftZ = cosYaw * this.lvlhInTrack_[2] + sinYaw * this.lvlhCrossTrack_[2];

    const rX = -(cosYaw * this.lvlhCrossTrack_[0] - sinYaw * this.lvlhInTrack_[0]);
    const rY = -(cosYaw * this.lvlhCrossTrack_[1] - sinYaw * this.lvlhInTrack_[1]);
    const rZ = -(cosYaw * this.lvlhCrossTrack_[2] - sinYaw * this.lvlhInTrack_[2]);

    // Step 2: Pitch rotation around right (cross-track) axis — tilts forward toward/away from radial
    const cfX = cosPitch * ftX + sinPitch * this.lvlhRadial_[0];
    const cfY = cosPitch * ftY + sinPitch * this.lvlhRadial_[1];
    const cfZ = cosPitch * ftZ + sinPitch * this.lvlhRadial_[2];

    const cuX = -sinPitch * ftX + cosPitch * this.lvlhRadial_[0];
    const cuY = -sinPitch * ftY + cosPitch * this.lvlhRadial_[1];
    const cuZ = -sinPitch * ftZ + cosPitch * this.lvlhRadial_[2];

    // Eye position = satellite position + worldShift (no distance offset)
    const worldShift = Scene.getInstance().worldShift;
    const eyeX = target.position.x + worldShift[0];
    const eyeY = target.position.y + worldShift[1];
    const eyeZ = target.position.z + worldShift[2];

    // Translation: dot products of basis with eye
    const tx = -(rX * eyeX + rY * eyeY + rZ * eyeZ);
    const ty = -(cfX * eyeX + cfY * eyeY + cfZ * eyeZ);
    const tz = -(cuX * eyeX + cuY * eyeY + cuZ * eyeZ);

    // Build view matrix — Row 0: right, Row 1: forward, Row 2: up (ECI convention, eciToOpenGl in pMatrix handles conversion)
    this.lvlhTempMatrix_[0] = rX;
    this.lvlhTempMatrix_[1] = cfX;
    this.lvlhTempMatrix_[2] = cuX;
    this.lvlhTempMatrix_[3] = 0;
    this.lvlhTempMatrix_[4] = rY;
    this.lvlhTempMatrix_[5] = cfY;
    this.lvlhTempMatrix_[6] = cuY;
    this.lvlhTempMatrix_[7] = 0;
    this.lvlhTempMatrix_[8] = rZ;
    this.lvlhTempMatrix_[9] = cfZ;
    this.lvlhTempMatrix_[10] = cuZ;
    this.lvlhTempMatrix_[11] = 0;
    this.lvlhTempMatrix_[12] = tx;
    this.lvlhTempMatrix_[13] = ty;
    this.lvlhTempMatrix_[14] = tz;
    this.lvlhTempMatrix_[15] = 1;

    // Apply local rotation in screen space, then combine with LVLH view
    mat4.rotateX(this.matrixWorldInverse, this.matrixWorldInverse, -this.state.localRotateCurrent.pitch);
    mat4.rotateY(this.matrixWorldInverse, this.matrixWorldInverse, -this.state.localRotateCurrent.roll);
    mat4.rotateZ(this.matrixWorldInverse, this.matrixWorldInverse, -this.state.localRotateCurrent.yaw);

    mat4.multiply(this.matrixWorldInverse, this.matrixWorldInverse, this.lvlhTempMatrix_);
  }

  /**
   * Fallback first-person view when velocity is zero. Uses lookAt with ECI-based orientation.
   */
  private drawSatelliteFirstPersonFallback_(target: Satellite | MissileObject | OemObject) {
    const worldShift = Scene.getInstance().worldShift;
    const sx = target.position.x + worldShift[0];
    const sy = target.position.y + worldShift[1];
    const sz = target.position.z + worldShift[2];

    const targetPositionTemp = vec3.fromValues(-sx, -sy, -sz);

    mat4.translate(this.matrixWorldInverse, this.matrixWorldInverse, targetPositionTemp);
    vec3.normalize(this.normUp_, targetPositionTemp);
    vec3.normalize(this.normForward_, [target.velocity.x, target.velocity.y, target.velocity.z]);
    vec3.transformQuat(this.normLeft_, this.normUp_, quat.fromValues(this.normForward_[0], this.normForward_[1], this.normForward_[2], 90 * DEG2RAD));
    const targetNextPosition = vec3.fromValues(sx + target.velocity.x, sy + target.velocity.y, sz + target.velocity.z);

    mat4.lookAt(this.matrixWorldInverse, targetNextPosition, targetPositionTemp, this.normUp_);

    mat4.translate(this.matrixWorldInverse, this.matrixWorldInverse, [sx, sy, sz]);

    mat4.rotate(this.matrixWorldInverse, this.matrixWorldInverse, this.state.fpsPitch * DEG2RAD, this.normLeft_);
    mat4.rotate(this.matrixWorldInverse, this.matrixWorldInverse, -this.state.fpsYaw * DEG2RAD, this.normUp_);

    mat4.translate(this.matrixWorldInverse, this.matrixWorldInverse, targetPositionTemp);
  }

  private drawPreValidate_(sensorPos?: { lat: number; lon: number; gmst: GreenwichMeanSiderealTime; x: number; y: number; z: number } | null) {
    if (
      Number.isNaN(this.state.camPitch) ||
      Number.isNaN(this.state.camYaw) ||
      Number.isNaN(this.state.camPitchTarget) ||
      Number.isNaN(this.state.camYawTarget) ||
      Number.isNaN(this.state.zoomLevel) ||
      Number.isNaN(this.state.zoomTarget)
    ) {
      try {
        errorManagerInstance.debug(`camPitch: ${this.state.camPitch}`);
        errorManagerInstance.debug(`camYaw: ${this.state.camYaw}`);
        errorManagerInstance.debug(`camPitchTarget: ${this.state.camPitchTarget}`);
        errorManagerInstance.debug(`camYawTarget: ${this.state.camYawTarget}`);
        errorManagerInstance.debug(`zoomLevel: ${this.state.zoomLevel}`);
        errorManagerInstance.debug(`zoomTarget: ${this.state.zoomTarget}`);
        errorManagerInstance.debug(`settingsManager.cameraMovementSpeed: ${settingsManager.cameraMovementSpeed}`);
      } catch {
        errorManagerInstance.info('Camera Math Error');
      }
      this.state.camPitch = <Radians>0.5;
      this.state.camYaw = <Radians>0.5;
      this.state.zoomLevel = 0.5;
      this.state.camPitchTarget = <Radians>0;
      this.state.camYawTarget = <Radians>0;
      this.state.zoomTarget = 0.5;
    }

    if (!sensorPos && (this.cameraType === CameraType.PLANETARIUM || this.cameraType === CameraType.ASTRONOMY)) {
      this.cameraType = CameraType.FIXED_TO_EARTH;
      errorManagerInstance.debug('A sensor should be selected first if this mode is allowed to be planetarium or astronmy.');
    }
  }

  /**
   * Drop any screen-pan offset and stop the arrow-key auto-pan. The arrows pan the screen in
   * FPS View; without this the offset (and a latched auto-pan) carried into the next camera.
   */
  private resetScreenPan_(): void {
    settingsManager.isAutoPanL = false;
    settingsManager.isAutoPanR = false;
    settingsManager.isAutoPanU = false;
    settingsManager.isAutoPanD = false;
    this.state.panCurrent.x = 0;
    this.state.panCurrent.y = 0;
    this.state.panCurrent.z = 0;
    this.state.panTarget.x = 0;
    this.state.panTarget.y = 0;
    this.state.panTarget.z = 0;
    this.state.panDif.x = 0;
    this.state.panDif.y = 0;
    this.state.panDif.z = 0;
    this.state.panSpeed = { x: 0, y: 0, z: 0 };
    this.state.panStartPosition = { x: 0, y: 0, z: 0 };
  }

  private resetFpsPos_(): void {
    this.state.fpsPitch = <Degrees>0;
    this.state.fpsYaw = <Degrees>0;
    this.state.fpsPos[0] = 0;

    // Move out from the center of the Earth in FPS Mode
    if (this.cameraType === CameraType.FPS) {
      this.state.fpsPos[1] = 25000;
    } else {
      this.state.fpsPos[1] = 0;
    }
    this.state.fpsPos[2] = 0;
  }

  private updateCameraSnapMode(dt: Milliseconds) {
    if (this.state.isAutoPitchYawToTarget) {
      this.state.camPitch =
        this.chaseSpeed_ === 1.0 ? this.state.camPitchTarget : <Radians>(this.state.camPitch + (this.state.camPitchTarget - this.state.camPitch) * this.chaseSpeed_ * dt);

      this.yawErr_ = normalizeAngle(<Radians>(this.state.camYawTarget - this.state.camYaw));
      this.state.camYaw = this.chaseSpeed_ === 1.0 ? this.state.camYawTarget : <Radians>(this.state.camYaw + this.yawErr_ * this.chaseSpeed_ * dt);
    }
  }

  private updateAstronomyLookAround_(dt: Milliseconds): void {
    // Update elevation and azimuth from mouse drag speeds
    // Yaw sign is flipped vs FPS because azimuth increases eastward (drag right = look right)
    this.state.fpsPitch = <Degrees>(this.state.fpsPitch - 20 * this.state.camPitchSpeed * dt);
    this.state.fpsYaw = <Degrees>(this.state.fpsYaw - 20 * this.state.camYawSpeed * dt);

    // Clamp elevation: slightly below horizon to just past zenith
    // Allow a few degrees past 90 so the ground plane clears the view at zenith
    if (this.state.fpsPitch > 95) {
      this.state.fpsPitch = <Degrees>95;
    }
    if (this.state.fpsPitch < -10) {
      this.state.fpsPitch = <Degrees>-10;
    }

    // Wrap azimuth into [0, 360)
    if (this.state.fpsYaw >= 360) {
      this.state.fpsYaw = <Degrees>(this.state.fpsYaw - 360);
    }
    if (this.state.fpsYaw < 0) {
      this.state.fpsYaw = <Degrees>(this.state.fpsYaw + 360);
    }

    // Handle numpad pitch/yaw rates
    const fpsTimeNow = <Milliseconds>Date.now();

    if (this.fpsLastTime_ !== 0) {
      const fpsElapsed = <Milliseconds>(fpsTimeNow - this.fpsLastTime_);

      this.state.fpsPitch = <Degrees>(this.state.fpsPitch + this.state.fpsPitchRate * fpsElapsed);
      this.state.fpsYaw = <Degrees>(this.state.fpsYaw + this.state.fpsRotateRate * fpsElapsed);
    }
    this.fpsLastTime_ = fpsTimeNow;
  }

  /*
   * This is intentionally complex to reduce object creation and GC
   * Splitting it into subfunctions would not be optimal
   */
  private updateFpsMovement_(dt: Milliseconds): void {
    this.state.fpsPitch = <Degrees>(this.state.fpsPitch - 20 * this.state.camPitchSpeed * dt);
    this.state.fpsYaw = <Degrees>(this.state.fpsYaw - 20 * this.state.camYawSpeed * dt);
    this.state.fpsRotate = <Degrees>(this.state.fpsRotate - 20 * this.state.camRotateSpeed * dt);

    this.clampFpsRotation_();

    const fpsTimeNow = <Milliseconds>Date.now();

    if (this.fpsLastTime_ !== 0) {
      const fpsElapsed = <Milliseconds>(fpsTimeNow - this.fpsLastTime_);

      this.applyFpsSpeedLocks_(fpsElapsed);

      if (this.cameraType === CameraType.FPS) {
        this.applyFpsPositionMovement_(fpsElapsed);
      }

      this.dampenFpsSpeeds_(fpsElapsed);

      this.state.fpsPitch = <Degrees>(this.state.fpsPitch + this.state.fpsPitchRate * fpsElapsed);
      this.state.fpsRotate = <Degrees>(this.state.fpsRotate + this.state.fpsRotateRate * fpsElapsed);
      this.state.fpsYaw = <Degrees>(this.state.fpsYaw + this.state.fpsYawRate * fpsElapsed);
    }
    this.fpsLastTime_ = fpsTimeNow;
  }

  /** Prevent over-rotation: clamp pitch to ±90 and wrap rotate/yaw to [0, 360). */
  private clampFpsRotation_(): void {
    if (this.state.fpsPitch > 90) {
      this.state.fpsPitch = <Degrees>90;
    }
    if (this.state.fpsPitch < -90) {
      this.state.fpsPitch = <Degrees>-90;
    }
    if (this.state.fpsRotate > 360) {
      this.state.fpsRotate = <Degrees>(this.state.fpsRotate - 360);
    }
    if (this.state.fpsRotate < 0) {
      this.state.fpsRotate = <Degrees>(this.state.fpsRotate + 360);
    }
    if (this.state.fpsYaw > 360) {
      this.state.fpsYaw = <Degrees>(this.state.fpsYaw - 360);
    }
    if (this.state.fpsYaw < 0) {
      this.state.fpsYaw = <Degrees>(this.state.fpsYaw + 360);
    }
  }

  /** Accelerate the locked movement speeds toward their max while a movement key is held. */
  private applyFpsSpeedLocks_(fpsElapsed: Milliseconds): void {
    if (this.state.isFPSForwardSpeedLock && this.state.fpsForwardSpeed < 0) {
      this.state.fpsForwardSpeed = Math.max(this.state.fpsForwardSpeed + Math.min(this.state.fpsForwardSpeed * -1.02 * fpsElapsed, -0.2), -settingsManager.fpsForwardSpeed);
    } else if (this.state.isFPSForwardSpeedLock && this.state.fpsForwardSpeed > 0) {
      this.state.fpsForwardSpeed = Math.min(this.state.fpsForwardSpeed + Math.max(this.state.fpsForwardSpeed * 1.02 * fpsElapsed, 0.2), settingsManager.fpsForwardSpeed);
    }

    if (this.state.isFPSSideSpeedLock && this.state.fpsSideSpeed < 0) {
      this.state.fpsSideSpeed = Math.max(this.state.fpsSideSpeed + Math.min(this.state.fpsSideSpeed * -1.02 * fpsElapsed, -0.2), -settingsManager.fpsSideSpeed);
    } else if (this.state.isFPSSideSpeedLock && this.state.fpsSideSpeed > 0) {
      this.state.fpsSideSpeed = Math.min(this.state.fpsSideSpeed + Math.max(this.state.fpsSideSpeed * 1.02 * fpsElapsed, 0.2), settingsManager.fpsSideSpeed);
    }

    if (this.state.isFPSVertSpeedLock && this.state.fpsVertSpeed < 0) {
      this.state.fpsVertSpeed = Math.max(this.state.fpsVertSpeed + Math.min(this.state.fpsVertSpeed * -1.02 * fpsElapsed, -0.2), -settingsManager.fpsVertSpeed);
    } else if (this.state.isFPSVertSpeedLock && this.state.fpsVertSpeed > 0) {
      this.state.fpsVertSpeed = Math.min(this.state.fpsVertSpeed + Math.max(this.state.fpsVertSpeed * 1.02 * fpsElapsed, 0.2), settingsManager.fpsVertSpeed);
    }
  }

  /** Translate the FPS position from the current forward/vertical/side speeds. */
  private applyFpsPositionMovement_(fpsElapsed: Milliseconds): void {
    if (this.state.fpsForwardSpeed !== 0 || this.state.fpsSideSpeed !== 0) {
      this.moveFpsPos_(this.state.fpsForwardSpeed * this.state.fpsRun * fpsElapsed, this.state.fpsSideSpeed * this.state.fpsRun * fpsElapsed);
    }
    if (this.state.fpsVertSpeed !== 0) {
      this.state.fpsPos[2] -= this.state.fpsVertSpeed * this.state.fpsRun * fpsElapsed;
    }
  }

  /** Move the FPS position by a distance along the view heading (forward) and across it (side). */
  private moveFpsPos_(forward: number, side: number): void {
    const yaw = this.state.fpsYaw * DEG2RAD;

    this.state.fpsPos[0] -= Math.sin(yaw) * forward + Math.cos(-yaw) * side;
    this.state.fpsPos[1] -= Math.cos(yaw) * forward + Math.sin(-yaw) * side;
    this.state.fpsPos[2] += Math.sin(this.state.fpsPitch * DEG2RAD) * forward;
  }

  /** Apply friction to unlocked speeds and snap near-zero speeds to zero. */
  private dampenFpsSpeeds_(fpsElapsed: Milliseconds): void {
    if (!this.state.isFPSForwardSpeedLock) {
      this.state.fpsForwardSpeed *= Math.min(0.98 * fpsElapsed, 0.98);
    }
    if (!this.state.isFPSSideSpeedLock) {
      this.state.fpsSideSpeed *= Math.min(0.98 * fpsElapsed, 0.98);
    }
    if (!this.state.isFPSVertSpeedLock) {
      this.state.fpsVertSpeed *= Math.min(0.98 * fpsElapsed, 0.98);
    }

    if (this.state.fpsForwardSpeed < 0.01 && this.state.fpsForwardSpeed > -0.01) {
      this.state.fpsForwardSpeed = 0;
    }
    if (this.state.fpsSideSpeed < 0.01 && this.state.fpsSideSpeed > -0.01) {
      this.state.fpsSideSpeed = 0;
    }
    if (this.state.fpsVertSpeed < 0.01 && this.state.fpsVertSpeed > -0.01) {
      this.state.fpsVertSpeed = 0;
    }
  }

  private isSatelliteCameraMode_(): boolean {
    return this.cameraType === CameraType.FIXED_TO_SAT_LVLH || this.cameraType === CameraType.FIXED_TO_SAT_ECI || this.cameraType === CameraType.SATELLITE_FIRST_PERSON;
  }

  private updateFtsRotation_(dt: number) {
    if (this.state.ftsRotateReset) {
      if (!this.isSatelliteCameraMode_()) {
        this.state.ftsRotateReset = false;
        this.state.ftsPitch = 0;
        this.state.camPitchSpeed = 0;
      }

      this.state.camYaw = normalizeAngle(this.state.camYaw);
      this.state.camPitch = normalizeAngle(this.state.camPitch);

      const marginOfError = 3;

      // For satellite camera modes, set the reset target orientation:
      // - LVLH: (0,0) = in-track aligned (looking along velocity)
      // - ECI: aimed at Earth so the satellite is between camera and Earth
      let targetPitch: Radians;
      let targetYaw: Radians;

      if (this.cameraType === CameraType.FIXED_TO_SAT_ECI) {
        const target = FocusTarget.getInstance().getPrimaryObject() as Satellite | null;

        if (target?.position) {
          const sx = target.position.x;
          const sy = target.position.y;
          const sz = target.position.z;

          // ECI camera pos = [dist*cos(p)*sin(y), -dist*cos(p)*cos(y), dist*sin(p)]
          // To place camera behind satellite (away from Earth): match normalize(satPos)*dist
          targetPitch = <Radians>Math.atan2(sz, Math.sqrt(sx * sx + sy * sy));
          targetYaw = <Radians>Math.atan2(sx, -sy);
        } else {
          targetPitch = <Radians>0;
          targetYaw = <Radians>0;
        }
      } else if (this.isSatelliteCameraMode_()) {
        targetPitch = <Radians>0;
        targetYaw = <Radians>0;
      } else {
        targetPitch = this.state.earthCenteredPitch;
        targetYaw = this.state.earthCenteredYaw;
      }

      // Use shortest angular path to determine direction (handles ±π wrap-around)
      const pitchDiff = normalizeAngle(<Radians>(targetPitch - this.state.camPitch));

      if (Math.abs(pitchDiff) <= marginOfError) {
        this.state.camPitch = targetPitch;
        this.state.camPitchSpeed = 0;
      } else {
        const upOrDown = pitchDiff > 0 ? 1 : -1;

        this.state.camPitchSpeed = (dt * upOrDown * settingsManager.cameraMovementSpeed) / 50;
      }

      const yawDiff = normalizeAngle(<Radians>(targetYaw - this.state.camYaw));

      if (Math.abs(yawDiff) <= marginOfError) {
        this.state.camYaw = targetYaw;
        this.state.camYawSpeed = 0;
      } else {
        const leftOrRight = yawDiff > 0 ? 1 : -1;

        this.state.camYawSpeed = (dt * leftOrRight * settingsManager.cameraMovementSpeed) / 50;
      }

      if (this.state.camYaw === targetYaw && this.state.camPitch === targetPitch) {
        this.state.ftsRotateReset = false;
      }
    }

    if (this.isSatelliteCameraMode_()) {
      // With satellite camera modes, no Earth-compensation needed — the frame moves with the satellite
      this.state.camPitch = normalizeAngle(this.state.camPitch);
      this.state.ftsPitch = this.state.camPitch;
      this.state.ftsYaw = this.state.camYaw;
    }
  }

  private updateLocalRotation_(dt: number) {
    if (!settingsManager.isLocalRotateEnabled) {
      return;
    }

    if (this.state.isLocalRotateYaw && this.cameraType === CameraType.FIXED_TO_EARTH && isNearGround(this.ground)) {
      // The vertical is the axis of the roll here.
      this.state.isLocalRotateYaw = false;
      this.state.isLocalRotateRoll = true;
    }

    if (!(this.state.isLocalRotateRoll || this.state.isLocalRotateYaw || this.state.isLocalRotateReset || this.state.isLocalRotateOverride)) {
      return;
    }

    this.state.localRotateTarget.pitch = normalizeAngle(this.state.localRotateTarget.pitch);
    this.state.localRotateTarget.yaw = normalizeAngle(this.state.localRotateTarget.yaw);
    this.state.localRotateTarget.roll = normalizeAngle(this.state.localRotateTarget.roll);
    this.state.localRotateCurrent.pitch = normalizeAngle(this.state.localRotateCurrent.pitch);
    this.state.localRotateCurrent.yaw = normalizeAngle(this.state.localRotateCurrent.yaw);
    this.state.localRotateCurrent.roll = normalizeAngle(this.state.localRotateCurrent.roll);

    // If user is actively moving
    if (this.state.isLocalRotateRoll || this.state.isLocalRotateYaw) {
      this.applyLocalRotateDrag_();
    }

    if (this.state.isLocalRotateOverride) {
      this.applyLocalRotateOverride_();
    }

    if (this.state.isLocalRotateReset) {
      this.applyLocalRotateResetTargets_();
    }

    this.integrateLocalRotate_(dt);

    if (this.state.isLocalRotateReset) {
      this.finalizeLocalRotateReset_();
    }
  }

  private applyLocalRotateDrag_(): void {
    this.state.localRotateDif.pitch = <Radians>(this.state.screenDragPoint[1] - this.state.mouseY);
    this.state.localRotateTarget.pitch = <Radians>(this.state.localRotateStartPosition.pitch + this.state.localRotateDif.pitch * -settingsManager.cameraMovementSpeed);
    this.state.localRotateSpeed.pitch = normalizeAngle(<Radians>(this.state.localRotateCurrent.pitch - this.state.localRotateTarget.pitch)) * -settingsManager.cameraMovementSpeed;

    if (this.state.isLocalRotateRoll) {
      this.state.localRotateDif.roll = <Radians>(this.state.screenDragPoint[0] - this.state.mouseX);
      this.state.localRotateTarget.roll = <Radians>(this.state.localRotateStartPosition.roll + this.state.localRotateDif.roll * settingsManager.cameraMovementSpeed);
      this.state.localRotateSpeed.roll = normalizeAngle(<Radians>(this.state.localRotateCurrent.roll - this.state.localRotateTarget.roll)) * -settingsManager.cameraMovementSpeed;
    }
    if (this.state.isLocalRotateYaw) {
      this.state.localRotateDif.yaw = <Radians>(this.state.screenDragPoint[0] - this.state.mouseX);
      this.state.localRotateTarget.yaw = <Radians>(this.state.localRotateStartPosition.yaw + this.state.localRotateDif.yaw * settingsManager.cameraMovementSpeed);
      this.state.localRotateSpeed.yaw = normalizeAngle(<Radians>(this.state.localRotateCurrent.yaw - this.state.localRotateTarget.yaw)) * -settingsManager.cameraMovementSpeed;
    }
  }

  private applyLocalRotateOverride_(): void {
    this.state.localRotateTarget.pitch = <Radians>(this.state.localRotateStartPosition.pitch + this.state.localRotateDif.pitch * -settingsManager.cameraMovementSpeed);
    this.state.localRotateSpeed.pitch = normalizeAngle(<Radians>(this.state.localRotateCurrent.pitch - this.state.localRotateTarget.pitch)) * -settingsManager.cameraMovementSpeed;
    this.state.localRotateTarget.yaw = <Radians>(this.state.localRotateStartPosition.yaw + this.state.localRotateDif.yaw * settingsManager.cameraMovementSpeed);
    this.state.localRotateSpeed.yaw = normalizeAngle(<Radians>(this.state.localRotateCurrent.yaw - this.state.localRotateTarget.yaw)) * -settingsManager.cameraMovementSpeed;
  }

  private applyLocalRotateResetTargets_(): void {
    this.state.localRotateTarget.pitch = <Radians>0;
    this.state.localRotateTarget.roll = <Radians>0;
    this.state.localRotateTarget.yaw = <Radians>0;
    this.state.localRotateDif.pitch = <Radians>-this.state.localRotateCurrent.pitch;
    this.state.localRotateDif.roll = <Radians>-this.state.localRotateCurrent.roll;
    this.state.localRotateDif.yaw = <Radians>-this.state.localRotateCurrent.yaw;
  }

  private integrateLocalRotate_(dt: number): void {
    const resetModifier = this.state.isLocalRotateReset ? 750 : 1;

    this.state.localRotateSpeed.pitch -= this.state.localRotateSpeed.pitch * dt * this.localRotateMovementSpeed_;
    this.state.localRotateCurrent.pitch = <Radians>(this.state.localRotateCurrent.pitch + resetModifier * this.localRotateMovementSpeed_ * this.state.localRotateDif.pitch);

    if (this.state.isLocalRotateRoll || this.state.isLocalRotateReset) {
      this.state.localRotateSpeed.roll -= this.state.localRotateSpeed.roll * dt * this.localRotateMovementSpeed_;
      this.state.localRotateCurrent.roll = <Radians>(this.state.localRotateCurrent.roll + resetModifier * this.localRotateMovementSpeed_ * this.state.localRotateDif.roll);
    }

    if (this.state.isLocalRotateYaw || this.state.isLocalRotateReset || this.state.isLocalRotateOverride) {
      const localYawDiff = normalizeAngle(<Radians>(this.state.localRotateTarget.yaw - this.state.localRotateCurrent.yaw));
      const leftOrRight = localYawDiff > 0 ? 1 : -1;

      this.state.localRotateSpeed.yaw += leftOrRight * this.state.localRotateSpeed.yaw * dt * this.localRotateMovementSpeed_;
      this.state.localRotateCurrent.yaw = <Radians>(this.state.localRotateCurrent.yaw + resetModifier * this.localRotateMovementSpeed_ * this.state.localRotateDif.yaw);
    }
  }

  /** True when -limit < value < limit. */
  private static isWithinLimit_(value: number, limit: number): boolean {
    return value > -limit && value < limit;
  }

  private finalizeLocalRotateReset_(): void {
    if (Camera.isWithinLimit_(this.state.localRotateCurrent.pitch, 0.001)) {
      this.state.localRotateCurrent.pitch = <Radians>0;
    }
    if (Camera.isWithinLimit_(this.state.localRotateCurrent.roll, 0.001)) {
      this.state.localRotateCurrent.roll = <Radians>0;
    }
    if (Camera.isWithinLimit_(this.state.localRotateCurrent.yaw, 0.001)) {
      this.state.localRotateCurrent.yaw = <Radians>0;
    }
    if (this.state.localRotateCurrent.pitch === 0 && this.state.localRotateCurrent.roll === 0 && this.state.localRotateCurrent.yaw === <Radians>0) {
      this.state.isLocalRotateReset = false;
    }
  }

  private updatePan_(dt: number) {
    // FPS View keeps its entry pose. A reset latched by the mode we came from (Astronomy and Planetarium call
    // resetRotation() on exit, before cameraType is FPS) would otherwise glide fpsPos to the origin, inside the Earth.
    if (this.cameraType === CameraType.FPS) {
      this.state.isPanReset = false;
    }

    if (this.state.isScreenPan || this.state.isWorldPan || this.state.isPanReset) {
      // If user is actively moving
      if (this.state.isScreenPan || this.state.isWorldPan) {
        this.applyPanDrag_();
      }

      this.state.resetPan();

      this.integratePan_(dt);

      if (this.state.isPanReset) {
        this.finalizePanReset_();
      }
    }

    this.applyAutoPan_(dt);
  }

  private applyPanDrag_(): void {
    this.state.camPitchSpeed = 0;
    this.state.camYawSpeed = 0;
    this.state.panDif.x = this.state.screenDragPoint[0] - this.state.mouseX;
    this.state.panDif.y = this.state.screenDragPoint[1] - this.state.mouseY;
    this.state.panDif.z = this.state.screenDragPoint[1] - this.state.mouseY;

    /*
     * Scale the drag down. This used to be gated on "a satellite is selected", but the check
     * compared the numeric selectedSat with the string '-1' and so always passed: every pan
     * has shipped at this rate. Kept unconditional so panning with nothing selected does not
     * suddenly become 30x faster.
     */
    this.state.panDif.x /= 30;
    this.state.panDif.y /= 30;
    this.state.panDif.z /= 30;

    this.state.panTarget.x = this.state.panStartPosition.x + this.state.panDif.x * this.panMovementSpeed_ * this.state.zoomLevel;
    if (this.state.isWorldPan) {
      this.state.panTarget.y = this.state.panStartPosition.y + this.state.panDif.y * this.panMovementSpeed_ * this.state.zoomLevel;
    }
    if (this.state.isScreenPan) {
      this.state.panTarget.z = this.state.panStartPosition.z + this.state.panDif.z * this.panMovementSpeed_ * this.state.zoomLevel;
    }
  }

  private integratePan_(dt: number): void {
    const panResetModifier = this.state.isPanReset ? 0.5 : 1;

    // X is X no matter what
    this.state.panSpeed.x = (this.state.panCurrent.x - this.state.panTarget.x) * this.panMovementSpeed_ * this.state.zoomLevel;
    this.state.panSpeed.x -= this.state.panSpeed.x * dt * this.panMovementSpeed_ * this.state.zoomLevel;
    this.state.panCurrent.x += panResetModifier * this.panMovementSpeed_ * this.state.panDif.x;
    // If we are moving like an FPS then the drag moves along the FPS forward and side vectors
    if (this.state.isWorldPan) {
      const step = panResetModifier * this.panMovementSpeed_;

      // panDif is start minus mouse, so x is negated: a drag right strafes right and a drag up moves forward
      this.moveFpsPos_(step * this.state.panDif.y, -step * this.state.panDif.x);
    }
    // If we are moving the screen then Z is always up and Y is not relevant
    if (this.state.isScreenPan || this.state.isPanReset) {
      this.state.panSpeed.z = (this.state.panCurrent.z - this.state.panTarget.z) * this.panMovementSpeed_ * this.state.zoomLevel;
      this.state.panSpeed.z -= this.state.panSpeed.z * dt * this.panMovementSpeed_ * this.state.zoomLevel;
      this.state.panCurrent.z -= panResetModifier * this.panMovementSpeed_ * this.state.panDif.z;
    }
  }

  private finalizePanReset_(): void {
    this.state.fpsPos[0] -= this.state.fpsPos[0] / 25;
    this.state.fpsPos[1] -= this.state.fpsPos[1] / 25;
    this.state.fpsPos[2] -= this.state.fpsPos[2] / 25;

    this.zeroNearOriginPan_();

    if (this.isPanAtOrigin_()) {
      this.state.isPanReset = false;
    }
  }

  private zeroNearOriginPan_(): void {
    if (Camera.isWithinLimit_(this.state.panCurrent.x, 0.5)) {
      this.state.panCurrent.x = 0;
    }
    if (Camera.isWithinLimit_(this.state.panCurrent.y, 0.5)) {
      this.state.panCurrent.y = 0;
    }
    if (Camera.isWithinLimit_(this.state.panCurrent.z, 0.5)) {
      this.state.panCurrent.z = 0;
    }
    if (Camera.isWithinLimit_(this.state.fpsPos[0], 0.5)) {
      this.state.fpsPos[0] = 0;
    }
    if (Camera.isWithinLimit_(this.state.fpsPos[1], 0.5)) {
      this.state.fpsPos[1] = 0;
    }
    if (Camera.isWithinLimit_(this.state.fpsPos[2], 0.5)) {
      this.state.fpsPos[2] = 0;
    }
  }

  private isPanAtOrigin_(): boolean {
    return (
      this.state.panCurrent.x === 0 &&
      this.state.panCurrent.y === 0 &&
      this.state.panCurrent.z === 0 &&
      this.state.fpsPos[0] === 0 &&
      this.state.fpsPos[1] === 0 &&
      this.state.fpsPos[2] === 0
    );
  }

  private applyAutoPan_(dt: number): void {
    if (settingsManager.isAutoPanD) {
      this.state.panCurrent.z += settingsManager.autoPanSpeed * dt;
    }
    if (settingsManager.isAutoPanU) {
      this.state.panCurrent.z -= settingsManager.autoPanSpeed * dt;
    }
    if (settingsManager.isAutoPanL) {
      this.state.panCurrent.x += settingsManager.autoPanSpeed * dt;
    }
    if (settingsManager.isAutoPanR) {
      this.state.panCurrent.x -= settingsManager.autoPanSpeed * dt;
    }
  }

  /**
   * Rotates a screen-space drag delta into the camera's unrolled frame so pitch/yaw follow what
   * the user sees when the view is rolled (e.g. after a two-finger twist). Positive roll rotates
   * the rendered image counterclockwise, so drag input must be rotated the opposite way before it
   * drives pitch/yaw.
   */
  private screenDragToCameraFrame_(dx: number, dy: number): { dx: number; dy: number } {
    const roll = this.state.localRotateCurrent.roll;

    if (roll === 0) {
      return { dx, dy };
    }

    const cos = Math.cos(roll);
    const sin = Math.sin(roll);

    return {
      dx: dx * cos - dy * sin,
      dy: dx * sin + dy * cos,
    };
  }

  private updatePitchYawSpeeds_(dt: Milliseconds) {
    if (this.state.isDragging) {
      // Delegate to plugin camera mode (e.g. flat map, polar view) if registered
      if (this.getModeDelegate_(this.cameraType)?.handleDrag(this)) {
        return;
      }

      /*
       * Disable Raycasting for Performance
       * dragTarget = getEarthScreenPoint(mouseX, mouseY)
       * if (Number.isNaN(dragTarget[0]) || Number.isNaN(dragTarget[1]) || Number.isNaN(dragTarget[2]) ||
       * Number.isNaN(dragPoint[0]) || Number.isNaN(dragPoint[1]) || Number.isNaN(dragPoint[2]) ||
       */
      if (
        !this.isRayCastingEarth_ ||
        this.cameraType === CameraType.FPS ||
        this.cameraType === CameraType.SATELLITE_FIRST_PERSON ||
        this.cameraType === CameraType.ASTRONOMY ||
        this.cameraType === CameraType.PLANETARIUM ||
        settingsManager.isMobileModeEnabled
      ) {
        // random screen drag, expressed in the unrolled camera frame so it tracks the screen
        const { dx: xDif, dy: yDif } = this.screenDragToCameraFrame_(this.state.screenDragPoint[0] - this.state.mouseX, this.state.screenDragPoint[1] - this.state.mouseY);
        const turn = settingsManager.cameraMovementSpeed * groundDragScale(this.ground, settingsManager.cameraMovementSpeed);
        const yawTarget = <Radians>(this.state.dragStartYaw + xDif * turn);
        const pitchTarget = <Radians>(this.state.dragStartPitch + yDif * -turn);

        this.state.camPitchSpeed = normalizeAngle(<Radians>(this.state.camPitch - pitchTarget)) * -settingsManager.cameraMovementSpeed;
        this.state.camYawSpeed = normalizeAngle(<Radians>(this.state.camYaw - yawTarget)) * -settingsManager.cameraMovementSpeed;
        /*
         * NOTE: this could be used for motion blur
         * this.camPitchAccel = this.camPitchSpeedLast - this.camPitchSpeed;
         * this.camYawAccel = this.camYawSpeedLast - this.camYawSpeed;
         * this.camPitchSpeedLast = this.camPitchSpeed * 1;
         * this.camYawSpeedLast = this.camYawSpeed * 1;
         */
      } else {
        /*
         * this is how we handle a raycast that hit the earth to make it feel like you are grabbing onto the surface
         * of the earth instead of the screen
         */
        /*
         * // earth surface point drag
         * // dragPointR = Math.sqrt(dragPoint[0] * dragPoint[0] + dragPoint[1] * dragPoint[1]);
         * // dragTargetR = Math.sqrt(dragTarget[0] * dragTarget[0] + dragTarget[1] * dragTarget[1]);
         * // dragPointLon = Math.atan2(dragPoint[1], dragPoint[0]);
         * // dragTargetLon = Math.atan2(dragTarget[1], dragTarget[0]);
         * // dragPointLat = Math.atan2(dragPoint[2], dragPointR);
         * // dragTargetLat = Math.atan2(dragTarget[2], dragTargetR);
         * // pitchDif = dragPointLat - dragTargetLat;
         * // yawDif = normalizeAngle(dragPointLon - dragTargetLon);
         * // this.camPitchSpeed = pitchDif * settingsManager.cameraMovementSpeed;
         * // this.camYawSpeed = yawDif * settingsManager.cameraMovementSpeed;
         */
      }
      // Track frame-to-frame velocity (EMA) for momentum on release
      if (this.state.hasPrevDragPos && dt > 0) {
        const dx = (this.state.prevDragX - this.state.mouseX) / dt;
        const dy = (this.state.prevDragY - this.state.mouseY) / dt;
        const alpha = 1 - Math.exp(-dt / 60); // ~60ms time constant

        this.state.dragVelocityX += (dx - this.state.dragVelocityX) * alpha;
        this.state.dragVelocityY += (dy - this.state.dragVelocityY) * alpha;
      }
      this.state.prevDragX = this.state.mouseX;
      this.state.prevDragY = this.state.mouseY;
      this.state.hasPrevDragPos = true;
      this.wasDragging_ = true;

      this.state.isAutoPitchYawToTarget = false;
    } else {
      // On first frame after drag release, override momentum with EMA velocity (touch only)
      if (this.wasDragging_) {
        this.wasDragging_ = false;
        if (settingsManager.isMobileModeEnabled) {
          // Momentum gets the same roll compensation as the drag itself, or a fling
          // on a rolled view would coast off in the wrong direction
          const { dx, dy } = this.screenDragToCameraFrame_(this.state.dragVelocityX, this.state.dragVelocityY);

          const turn = settingsManager.cameraMovementSpeed * groundDragScale(this.ground, settingsManager.cameraMovementSpeed);

          this.state.camYawSpeed = dx * turn;
          this.state.camPitchSpeed = -dy * turn;
        }
        this.state.hasPrevDragPos = false;
        this.state.dragVelocityX = 0;
        this.state.dragVelocityY = 0;
      }

      // Frame-rate independent exponential decay for momentum
      const damping = settingsManager.isMobileModeEnabled ? settingsManager.touchMomentumDamping : settingsManager.momentumDamping;
      const decayMultiplier = damping ** dt;

      this.state.camPitchSpeed *= decayMultiplier;
      this.state.camYawSpeed *= decayMultiplier;
    }
  }

  /**
   * Zoom Changing
   *
   * this code might be better if applied directly to the shader versus a multiplier effect
   */
  private updateZoom_(dt: number) {
    if (this.state.zoomLevel !== this.state.zoomTarget) {
      this.updateSatShaderSizes();
    }

    const cameraDistance = this.getDistFromEarth();

    if (settingsManager.maxZoomDistance < 2e6) {
      // Scale minSize smoothly from 5.5 down to 3 as cameraDistance increases
      const minSizeMax = 5.5;
      const minSizeMin = 3.0;
      const startDist = 140000;
      const endDist = 280000;

      if (cameraDistance <= startDist) {
        this.satShaderSizes.minSize = minSizeMax;
      } else if (cameraDistance >= endDist) {
        this.satShaderSizes.minSize = minSizeMin;
      } else {
        const t = (cameraDistance - startDist) / (endDist - startDist); // 0..1

        this.satShaderSizes.minSize = minSizeMax + (minSizeMin - minSizeMax) * t;
      }
    }

    if (settingsManager.isAutoZoomIn || settingsManager.isAutoZoomOut) {
      if (settingsManager.isAutoZoomIn) {
        this.state.zoomTarget -= dt * settingsManager.autoZoomSpeed;
      }
      if (settingsManager.isAutoZoomOut) {
        this.state.zoomTarget += dt * settingsManager.autoZoomSpeed;
      }
    }

    // Frame-rate independent exponential zoom interpolation
    // Exact solution to dz/dt = -rate * (z - target)
    const remaining = this.state.zoomTarget - this.state.zoomLevel;

    this.state.zoomLevel += remaining * (1 - Math.exp(-settingsManager.zoomSpeed * dt));

    if (!this.state.isAutoPitchYawToTarget) {
      // Snap on actual camera distance rather than zoom-level delta. The exponential zoom curve is
      // extremely compressed near an object, so a fixed zoom-level epsilon (1e-4) maps to a
      // km-scale position pop when close - which breaks smooth approach to a satellite. Threshold
      // is 1 m, scaled up to 0.001% of the current distance so far-field snapping stays responsive.
      const curDist = this.calcDistanceBasedOnZoom(this.state.zoomLevel);
      const tgtDist = this.calcDistanceBasedOnZoom(this.state.zoomTarget);
      const snapThreshold = this.ground ? Math.max(1e-6, (curDist - settingsManager.minZoomDistance) * 1e-5) : Math.max(0.001, curDist * 1e-5);

      if (Math.abs(curDist - tgtDist) < snapThreshold) {
        this.state.zoomLevel = this.state.zoomTarget;
      } else if ((this.state.zoomLevel > this.state.zoomTarget && !this.state.isZoomIn) || (this.state.zoomLevel < this.state.zoomTarget && this.state.isZoomIn)) {
        this.state.zoomTarget = this.state.zoomLevel; // If we change direction then consider us at the target
      }
    }

    // Clamp Zoom between 0 and 1
    this.state.zoomLevel = this.state.zoomLevel > 1 ? 1 : this.state.zoomLevel;
    this.state.zoomLevel = this.state.zoomLevel < 0.0001 ? 0.0001 : this.state.zoomLevel;
    if (this.ground) {
      // Below this the steps of the zoom are millimeters, and it would take many to get away from the ground.
      this.state.zoomLevel = Math.max(this.state.zoomLevel, LEAST_GROUND_ZOOM);
      this.state.zoomTarget = Math.max(this.state.zoomTarget, LEAST_GROUND_ZOOM);
    }

    /*
     * Try to stay out of the center body.
     *
     * The distance measured has to be the one the camera is actually orbiting. `getDistFromEarth()`
     * is Earth-relative, which is what this rule wants for the Earth view and for a satellite orbit
     * (the world shift sits on the satellite there, so the Earth distance is the only meaningful
     * one). Centered on anything else it compares an interplanetary number against that body's
     * radius, so it never fires on purpose - only by accident, on the first frame after a recenter
     * while the world shift has not been re-based yet and the Earth distance momentarily reads ~0.
     * That is what shoved a freshly focused deep-space probe (a 1 m placeholder `RADIUS` under a
     * 30 km Earth-scale margin) out by 0.001 of zoom: a 50 m framing settled at 134 m.
     *
     * Centered on another body, the distance to it is exactly what the zoom curve encodes, and the
     * keep-out is that body's own extent - `zoomFloorRadiusKm`, the long axis for an irregular
     * shape. No margin is added: every non-Earth view already floors its zoom at 1.2x the radius
     * (planets-core `surfaceZoomFloor`), so this can only ever catch a real dive into the mesh and
     * can never fight the user's zoom near a small moon.
     */
    if (this.cameraType === CameraType.FIXED_TO_EARTH || this.cameraType === CameraType.FIXED_TO_SAT_LVLH) {
      const centerBody = ServiceLocator.getScene().getBodyById(settingsManager.centerBody) as { RADIUS?: number; zoomFloorRadiusKm?: number } | null;
      const isEarthRelative = this.cameraType === CameraType.FIXED_TO_SAT_LVLH || settingsManager.centerBody === SolarBody.Earth;
      const isInsideCenterBody = isEarthRelative
        ? this.getDistFromEarth() < (centerBody?.RADIUS ?? RADIUS_OF_EARTH) + 30
        : // Drawn ground has valleys, and its plugin keeps the camera above it.
          !this.ground && this.calcDistanceBasedOnZoom() < (centerBody?.zoomFloorRadiusKm ?? centerBody?.RADIUS ?? RADIUS_OF_EARTH);

      if (isInsideCenterBody) {
        this.state.zoomTarget = this.state.zoomLevel + 0.001;
      }
    }
  }

  updateSatShaderSizes() {
    if (this.state.zoomLevel > settingsManager.satShader.largeObjectMaxZoom) {
      this.satShaderSizes.maxSize = settingsManager.satShader.maxAllowedSize * 1.5;
    } else if (this.state.zoomLevel < settingsManager.satShader.largeObjectMinZoom) {
      this.satShaderSizes.maxSize = settingsManager.satShader.maxAllowedSize / 3;
    } else {
      this.satShaderSizes.maxSize = settingsManager.satShader.maxAllowedSize;
    }
  }

  /**
   * Resolves the object a camera transition should anchor its "from" endpoint to. Returns null
   * for the no-sat sentinel or any object lacking a real position, so the transition falls back
   * to a fixed ECI endpoint (the historical behavior) for Earth-centered starts.
   */
  private static getTransitionAnchor_(obj?: { id?: number; position?: { x: number; y: number; z: number } } | null): TransitionAnchor | null {
    if (!obj || obj.id === -1 || !obj.position || typeof obj.position.x !== 'number') {
      return null;
    }

    return obj as TransitionAnchor;
  }

  private isSatelliteFocusedMode_(type: CameraType): boolean {
    return type === CameraType.FIXED_TO_SAT_ECI || type === CameraType.FIXED_TO_SAT_LVLH || type === CameraType.SATELLITE_FIRST_PERSON;
  }

  /**
   * Set the field of view immediately, including the lerp target.
   * Writing camera.fov alone is not enough — updateFovLerp_() pulls the value
   * back toward fovTarget_ on every update, so callers that need a stable FOV
   * (e.g. offscreen capture) must go through this method.
   */
  setFieldOfView(fov: Radians): void {
    this.fov = fov;
    this.fovTarget_ = fov;
  }

  private updateFovLerp_(dt: Milliseconds): void {
    if (this.fovTarget_ === null) {
      this.fovTarget_ = this.fov;
      this.fovDefault_ = this.fov;
    }

    const current = this.fov;
    const diff = this.fovTarget_ - current;

    if (Math.abs(diff) < 0.0001) {
      if (current !== this.fovTarget_) {
        this.fov = this.fovTarget_;
      }

      return;
    }

    const alpha = 1 - Math.exp((-settingsManager.fieldOfViewLerpSpeed * dt) / 1000);

    this.fov = (current + diff * alpha) as Radians;
  }

  static calculatePMatrix(surface: DrawingSize, camera?: Camera | null): mat4 {
    const depthConfig = DepthManager.getConfig();
    const pMatrix = mat4.create();
    const fov = camera?.fov ?? settingsManager.fieldOfView;
    const aspect = camera ? camera.getAspectRatio(surface) : surface.drawingBufferWidth / surface.drawingBufferHeight;

    mat4.perspective(pMatrix, fov, aspect, depthConfig.near, depthConfig.far);

    // This converts everything from 3D space to ECI (z and y planes are swapped)
    const eciToOpenGlMat: mat4 = [1, 0, 0, 0, 0, 0, -1, 0, 0, 1, 0, 0, 0, 0, 0, 1];

    mat4.mul(pMatrix, pMatrix, eciToOpenGlMat); // pMat = pMat * ecioglMat

    const [shiftX, shiftY] = camera?.viewShift_ ?? [0, 0];

    if (shiftX !== 0 || shiftY !== 0) {
      // The picture is 2 units wide and high, and w is the last row.
      for (let c = 0; c < 16; c += 4) {
        pMatrix[c] += 2 * shiftX * pMatrix[c + 3];
        pMatrix[c + 1] += 2 * shiftY * pMatrix[c + 3];
      }
    }

    return pMatrix;
  }
}
