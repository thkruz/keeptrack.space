/**
 * Main camera: a read-only view and the commands that move it (Plugin API 2.0, v14 decision 2).
 *
 * The view keeps the Camera member names plugins already read (`cameraType`, `state.mouseX`, `state.zoomTarget`),
 * so migrating a read is a receiver swap: `keepTrackApi.getMainCamera().state.mouseX` becomes
 * `getCamera().state.mouseX`. Values are primitives, fresh copies, or `ReadonlyMat4Value` views of the live
 * matrices (no copy per frame; the type forbids writes).
 *
 * Commands delegate to the Camera methods the app uses (`setCameraType`, `changeZoom`, `camSnap`, `lookAtLatLon`,
 * ...), keeping their validation: an out-of-range zoom or camera type throws, as it does for built-in callers.
 *
 * Not covered here, on purpose: the per-frame controller state that camera-mode plugins drive (gamepad speeds, FPS
 * pitch and yaw rates, flat-map and polar-view pan and zoom, projection overrides). Those plugins implement a camera
 * mode and stay on the internal surface until a mode-delegate contract exists.
 */

import type { Camera } from '@app/engine/camera/camera';
import { type CameraArrival, type CameraMoveTarget, CameraType } from '@app/engine/camera/camera-type';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { EventBus as HostEventBus } from '@app/engine/events/event-bus';
import { EventBusEvent } from '@app/engine/events/event-bus-events';
import type { Degrees, Kilometers, Radians } from '@ootk/src/main';
import { PluginApiUnavailableError } from './catalog-commands';
import type { ReadonlyMat4Value, ReadonlyVec3Value, Vec3Value } from './math-types';
import { requireFinite, requireInRange, requireValidDate } from './validate';

export type { CameraArrival, CameraMoveTarget };

/** Read-only camera motion state (the `state` member of the main camera). */
export interface CameraStateView {
  /** Pointer position over the canvas, CSS pixels. */
  readonly mouseX: number;
  readonly mouseY: number;
  /** True while the user drags the globe. */
  readonly isDragging: boolean;
  /** Where the current drag started, CSS pixels, as a new tuple. */
  readonly screenDragPoint: readonly [number, number];
  /** Current zoom, 0 (closest) to 1 (farthest). */
  readonly zoomLevel: number;
  /** Zoom the camera is easing toward, 0 to 1. */
  readonly zoomTarget: number;
  readonly camPitch: Radians;
  readonly camYaw: Radians;
  readonly camPitchTarget: Radians;
  readonly camYawTarget: Radians;
  readonly earthCenteredPitch: Radians;
  readonly earthCenteredYaw: Radians;
  /** First-person view orientation. */
  readonly fpsPitch: Degrees;
  readonly fpsYaw: Degrees;
  /** Distance kept from a snapped-to satellite, km. */
  readonly camDistBuffer: Kilometers;
  /** The closest the camera may get to the followed object, km: grows with the size of its 3D model. */
  readonly effectiveMinDistanceFromTarget: Kilometers;
  readonly isAutoRotate: boolean;
  /** True while the camera eases toward camPitchTarget/camYawTarget. */
  readonly isAutoPitchYawToTarget: boolean;
}

/** Read-only view of the main camera. Live: each read reflects the camera at that moment. */
export interface CameraView {
  readonly cameraType: CameraType;
  /** Vertical field of view, radians. */
  readonly fov: Radians;
  /** The field of view the camera is easing toward. Equal to `fov` once it has settled; read this, not `fov`, to remember a value to restore later. */
  readonly fovTarget: Radians;
  readonly state: CameraStateView;
  /** Live projection matrix of the frame being drawn. Do not keep it across frames; copy it with `mat4.clone`. */
  readonly projectionMatrix: ReadonlyMat4Value;
  /** Live view matrix of the frame being drawn. */
  readonly matrixWorldInverse: ReadonlyMat4Value;
  /** Flat-map pan east-west, km (0 when the flat map is not in use). */
  readonly flatMapPanX: number;
  /** Flat-map pan north-south, km. */
  readonly flatMapPanY: number;
  /** Flat-map zoom: 1 shows the whole Earth. */
  readonly flatMapZoom: number;
  /** Camera position relative to `origin` (default the world origin), km, as a new vector. */
  readonly getCamPos: (origin?: ReadonlyVec3Value) => Vec3Value;
  /** Camera position in Earth-centred coordinates (+Z north), km, as a new vector. */
  readonly getCamPosEarthCentered: () => Vec3Value;
  /** Distance from the Earth's centre, km. */
  readonly getDistFromEarth: () => Kilometers;
  /** Distance from the centre at zoom level `zoom` (default the current zoom), km. */
  readonly calcDistanceBasedOnZoom: (zoom?: number) => Kilometers;
  /** Width over height of the camera's viewport. */
  readonly getAspectRatio: () => number;
  /** True when a camera mode (built-in or registered with `registerCameraMode`) drives `type`. */
  readonly hasModeDelegate: (type: CameraType) => boolean;
}

/** A saved camera view: plain, frozen data. Restore it with {@link restoreCameraView}. */
export interface CameraViewSnapshot {
  readonly cameraType: CameraType;
  readonly zoomTarget: number;
  readonly camPitchTarget: Radians;
  readonly camYawTarget: Radians;
}

const manager_ = (): Camera => {
  const camera = ServiceLocator.getMainCamera();

  if (!camera) {
    throw new PluginApiUnavailableError('The camera is not available yet: call camera functions from init() hooks or later.');
  }

  return camera;
};

const stateView_: CameraStateView = Object.freeze({
  get mouseX() {
    return manager_().state.mouseX;
  },
  get mouseY() {
    return manager_().state.mouseY;
  },
  get isDragging() {
    return manager_().state.isDragging;
  },
  get screenDragPoint() {
    const p = manager_().state.screenDragPoint;

    return Object.freeze([p[0], p[1]] as [number, number]);
  },
  get zoomLevel() {
    return manager_().state.zoomLevel;
  },
  get zoomTarget() {
    return manager_().state.zoomTarget;
  },
  get camPitch() {
    return manager_().state.camPitch;
  },
  get camYaw() {
    return manager_().state.camYaw;
  },
  get camPitchTarget() {
    return manager_().state.camPitchTarget;
  },
  get camYawTarget() {
    return manager_().state.camYawTarget;
  },
  get earthCenteredPitch() {
    return manager_().state.earthCenteredPitch;
  },
  get earthCenteredYaw() {
    return manager_().state.earthCenteredYaw;
  },
  get fpsPitch() {
    return manager_().state.fpsPitch;
  },
  get fpsYaw() {
    return manager_().state.fpsYaw;
  },
  get camDistBuffer() {
    return manager_().state.camDistBuffer;
  },
  get effectiveMinDistanceFromTarget() {
    return manager_().state.effectiveMinDistanceFromTarget;
  },
  get isAutoRotate() {
    return manager_().state.isAutoRotate;
  },
  get isAutoPitchYawToTarget() {
    return manager_().state.isAutoPitchYawToTarget;
  },
});

const cameraView_: CameraView = Object.freeze({
  get cameraType() {
    return manager_().cameraType;
  },
  get fov() {
    return manager_().fov;
  },
  get fovTarget() {
    return manager_().fovTarget;
  },
  state: stateView_,
  get projectionMatrix(): ReadonlyMat4Value {
    return manager_().projectionMatrix;
  },
  get matrixWorldInverse(): ReadonlyMat4Value {
    return manager_().matrixWorldInverse;
  },
  get flatMapPanX() {
    return manager_().flatMapPanX;
  },
  get flatMapPanY() {
    return manager_().flatMapPanY;
  },
  get flatMapZoom() {
    return manager_().flatMapZoom;
  },
  getCamPos: (origin?: ReadonlyVec3Value) => (origin ? manager_().getCamPos(origin as unknown as number[]) : manager_().getCamPos()),
  getCamPosEarthCentered: () => manager_().getCamPosEarthCentered(),
  getDistFromEarth: () => manager_().getDistFromEarth(),
  calcDistanceBasedOnZoom: (zoom?: number) => manager_().calcDistanceBasedOnZoom(zoom),
  getAspectRatio: () => {
    const renderer = ServiceLocator.getRenderer();
    const surface = renderer?.graphics;

    if (!surface) {
      throw new PluginApiUnavailableError('The renderer is not ready, so the camera has no viewport yet.');
    }

    return manager_().getAspectRatio(surface);
  },
  hasModeDelegate: (type: CameraType) => manager_().hasModeDelegate(type),
});

/**
 * The main camera, read-only (inside a render pass, the camera drawing that pass, as `ServiceLocator.getMainCamera()`
 * resolves it). Available once the renderer exists (before any plugin `init()`); reading a property earlier throws.
 */
export function getCamera(): CameraView {
  return cameraView_;
}

/** Switch camera mode. Validates the type (throws RangeError) and resets the first-person position, as the app does. */
export function setCameraMode(type: CameraType): void {
  manager_().setCameraType(type);
}

/**
 * Switch camera mode and tell listeners (the command palette, usage reports, onboarding) that the mode changed, as the
 * view picker does. `setCameraMode` changes the mode without the notice. Throws like `setCameraMode`.
 */
export function switchCameraMode(type: CameraType): void {
  manager_().setCameraType(type);
  HostEventBus.getInstance().emit(EventBusEvent.cameraTypeChanged, CameraType[type]);
}

/**
 * Return to a remembered camera mode, re-running the selection pipeline for satellite modes and falling back to
 * Earth view when the mode's prerequisite (selected satellite, sensor, Pro mode) is gone.
 */
export function restoreCameraMode(type: CameraType): void {
  manager_().restoreCameraType(type);
}

/** Ease the zoom to `zoom` (0 closest, 1 farthest). Throws on a value outside 0 to 1. */
export function setCameraZoom(zoom: number): void {
  requireInRange('setCameraZoom', 'zoom', zoom, 0, 1);
  manager_().changeZoom(zoom);
}

/** Ease the zoom to the level that puts the camera `distance` km from the centre body (ignored outside the limits). */
export function zoomCameraToDistance(distance: Kilometers): void {
  requireFinite('zoomCameraToDistance', 'distance', distance);
  manager_().snapZoomToDistance(distance);
}

/** Turn the camera to a pitch and yaw (radians) and ease there; the yaw is normalised. */
export function setCameraOrientation(pitch: Radians, yaw: Radians): void {
  requireFinite('setCameraOrientation', 'pitch', pitch);
  requireFinite('setCameraOrientation', 'yaw', yaw);
  manager_().camSnap(pitch, yaw);
}

/**
 * Look at a point on Earth, optionally setting the zoom (0 to 1). The longitude is turned into a view angle at `date`
 * (the Earth rotates, so the same longitude points a different way at different times); it defaults to the simulation
 * time.
 */
export function lookAtLatLon(lat: Degrees, lon: Degrees, zoom?: number, date?: Date): void {
  requireInRange('lookAtLatLon', 'lat', lat, -90, 90);
  requireFinite('lookAtLatLon', 'lon', lon);
  if (typeof zoom !== 'undefined') {
    requireInRange('lookAtLatLon', 'zoom', zoom, 0, 1);
  }
  if (typeof date !== 'undefined') {
    requireValidDate('lookAtLatLon', 'date', date);
  }
  manager_().lookAtLatLon(lat, lon, zoom, date);
}

/** Options for {@link moveCamera}. */
export interface MoveCameraOptions {
  /** How long the move takes, ms (0 to 10000; default 1500). 0 goes there at once. */
  readonly duration?: number;
}

/**
 * Move to a direction (radians) and a distance from the center body (km), and hold them: auto-rotate stops when a
 * direction is given. What `target` leaves out stays as it is. The promise always resolves: `'arrived'` when the camera
 * is there, `'interrupted'` when the user or another move took over. It never rejects.
 *
 * Called while the camera flies to another world, it sets where the flight ends and resolves when the flight does.
 * Throws {@link PluginApiUnavailableError} in a view that does not orbit the center body (a followed satellite, the
 * views from the ground).
 */
export function moveCamera(target: CameraMoveTarget, options: MoveCameraOptions = {}): Promise<CameraArrival> {
  const duration = options.duration ?? 1500;

  for (const name of ['pitch', 'yaw', 'distance'] as const) {
    if (target[name] !== undefined) {
      requireFinite('moveCamera', name, target[name]);
    }
  }
  if (target.distance !== undefined && target.distance <= 0) {
    throw new RangeError(`moveCamera: distance must be positive, got ${String(target.distance)}`);
  }
  requireInRange('moveCamera', 'duration', duration, 0, 10_000);
  const camera = manager_();

  if (!camera.canMove) {
    throw new PluginApiUnavailableError('moveCamera: this view does not orbit the center body; call setCameraMode(CameraType.FIXED_TO_EARTH) first.');
  }

  return camera.moveTo(target, duration);
}

/**
 * Resolves when the running flight (to a world or a satellite) or {@link moveCamera} ends, at once when there is none.
 * Always resolves, and never rejects: see {@link CameraArrival}. The easing of `setCameraZoom` and
 * `setCameraOrientation` is not waited for.
 */
export function whenCameraArrives(): Promise<CameraArrival> {
  return manager_().whenArrived();
}

/** Go to the end of whatever is moving the camera (a flight, a move, easing) at once. Its promises say `'arrived'`. */
export function finishCameraMove(): void {
  manager_().finishMove();
}

/** Stop easing toward an orientation target (hand the view back to the user before moving the selection). */
export function stopCameraAutoPan(): void {
  manager_().state.isAutoPitchYawToTarget = false;
}

/** Turn auto-rotation on or off; with no argument, toggle it (enabling a default direction when none is set). */
export function setCameraAutoRotate(isOn?: boolean): void {
  if (typeof isOn !== 'undefined' && typeof isOn !== 'boolean') {
    throw new TypeError('setCameraAutoRotate: isOn must be a boolean or omitted');
  }
  manager_().autoRotate(isOn);
}

/** Reset the camera roll and local rotation. */
export function resetCameraRotation(): void {
  manager_().resetRotation();
}

/** Set the vertical field of view, radians. */
export function setCameraFieldOfView(fov: Radians): void {
  requireFinite('setCameraFieldOfView', 'fov', fov);
  if (fov <= 0 || fov >= Math.PI) {
    throw new RangeError(`setCameraFieldOfView: fov must be between 0 and pi radians, exclusive (got ${fov})`);
  }
  manager_().setFieldOfView(fov);
}

/** A frozen copy of the current mode, zoom target and orientation target. */
export function getCameraViewSnapshot(): CameraViewSnapshot {
  const camera = manager_();

  return Object.freeze({
    cameraType: camera.cameraType,
    zoomTarget: camera.state.zoomTarget,
    camPitchTarget: camera.state.camPitchTarget,
    camYawTarget: camera.state.camYawTarget,
  });
}

/** Restore a view saved with {@link getCameraViewSnapshot}: mode, then orientation and zoom (validated as above). */
export function restoreCameraView(snapshot: CameraViewSnapshot): void {
  if (typeof snapshot !== 'object' || snapshot === null) {
    throw new TypeError('restoreCameraView: snapshot must come from getCameraViewSnapshot()');
  }
  requireFinite('restoreCameraView', 'snapshot.camPitchTarget', snapshot.camPitchTarget);
  requireFinite('restoreCameraView', 'snapshot.camYawTarget', snapshot.camYawTarget);
  requireInRange('restoreCameraView', 'snapshot.zoomTarget', snapshot.zoomTarget, 0, 1);
  const camera = manager_();

  if (camera.cameraType !== snapshot.cameraType) {
    camera.setCameraType(snapshot.cameraType);
  }
  camera.camSnap(snapshot.camPitchTarget, snapshot.camYawTarget);
  camera.changeZoom(snapshot.zoomTarget);
}
