/**
 * Camera commands for one-off writes the commands in `./camera` do not cover (Plugin API 2.0, v14 decision 2). Each
 * names an operation a plugin performs today by writing camera state fields; per-frame driving goes through
 * `registerCameraMode` / `registerCameraInputSource` (`./camera-modes`) instead.
 */

import type { Camera } from '@app/engine/camera/camera';
import { CameraType } from '@app/engine/camera/camera-type';
import { ServiceLocator } from '@app/engine/core/service-locator';
import type { Degrees, Kilometers, Radians } from '@ootk/src/main';

const camera_ = (): Camera => {
  const camera = ServiceLocator.getMainCamera();

  if (!camera) {
    throw new Error('The camera is not available yet: call camera functions from init() hooks or later.');
  }

  return camera;
};

const requireFinite_ = (fn: string, values: Readonly<Record<string, number>>): void => {
  for (const [name, value] of Object.entries(values)) {
    if (typeof value !== 'number' || !Number.isFinite(value)) {
      throw new RangeError(`${fn}: ${name} must be a finite number, got ${String(value)}`);
    }
  }
};

/**
 * Point the first-person look direction (ground and first-person views) and stop any rotation momentum, so the view
 * stays where it was put. Degrees: pitch is elevation, yaw is azimuth.
 */
export function setCameraLookDirection(pitch: Degrees, yaw: Degrees): void {
  requireFinite_('setCameraLookDirection', { pitch, yaw });
  const state = camera_().state;

  state.fpsPitch = pitch;
  state.fpsYaw = yaw;
  state.camPitchSpeed = 0;
  state.camYawSpeed = 0;
}

/** Release the held movement modifiers (Shift run, slow modifier), e.g. when a modal takes the keyboard. */
export function releaseCameraSpeedModifiers(): void {
  const state = camera_().state;

  state.speedModifier = 1;
  state.fpsRun = 1;
}

/**
 * Set how far the camera stays from the followed object in satellite views, km. Clamped to the camera's distance
 * limits, as the zoom controls are.
 */
export function setCameraFollowDistance(distance: Kilometers): void {
  requireFinite_('setCameraFollowDistance', { distance });
  if (distance <= 0) {
    throw new RangeError(`setCameraFollowDistance: distance must be positive, got ${String(distance)}`);
  }
  const camera = camera_();

  camera.state.camDistBuffer = distance;
  // An explicit follow command also works when automatic selection focus is disabled.
  if (camera.cameraType === CameraType.FIXED_TO_SAT_LVLH || camera.cameraType === CameraType.FIXED_TO_SAT_ECI) {
    camera.state.camZoomSnappedOnSat = true;
    camera.state.camAngleSnappedOnSat = false;
    camera.state.ftsRotateReset = false;
  }
}

/**
 * Freeze the view on screen before the centre body changes, so the camera blends to the new body instead of jumping.
 * Call it right before `updateCameraSettings({ centerBody })`.
 */
export function beginCenterBodyTransition(): void {
  camera_().beginCenterBodyTransition();
}

/**
 * Go to the follow distance of the selected object at the next frame instead of easing there. The easing falls behind an
 * object that moves fast relative to the center body, so an arrival can end too far away.
 */
export function jumpToFollowDistance(): void {
  camera_().jumpToFollowDistance();
}

/**
 * Move the picture on the screen without turning the camera, for example to center a scene above a bottom panel. `x` and
 * `y` are shares of the picture's width and height, from -1 to 1; positive is right and up. It stays until you set it
 * again, so set it back to `(0, 0)` when your panel closes. It has no effect in the flat map.
 */
export function setCameraViewShift(x: number, y: number): void {
  requireFinite_('setCameraViewShift', { x, y });
  if (Math.abs(x) > 1 || Math.abs(y) > 1) {
    throw new RangeError(`setCameraViewShift: x and y must be between -1 and 1, got ${String(x)}, ${String(y)}`);
  }
  camera_().setViewShift(x, y);
}

/** Drop any pan offset at once (no easing), so the view is centred on the centre body again. */
export function clearCameraPan(): void {
  const state = camera_().state;

  state.panCurrent = { x: 0, y: 0, z: 0 };
}

/**
 * Jump to an orientation and zoom immediately (no easing): current and target values are both set and auto-pan
 * stops. Use for restoring a saved view without the camera visibly flying there. Radians; zoom 0 to 1.
 */
export function snapCameraView(pitch: Radians, yaw: Radians, zoom: number): void {
  requireFinite_('snapCameraView', { pitch, yaw, zoom });
  if (zoom < 0 || zoom > 1) {
    throw new RangeError(`snapCameraView: zoom must be between 0 and 1, got ${String(zoom)}`);
  }
  const camera = camera_();
  const state = camera.state;

  state.isAutoPitchYawToTarget = false;
  // A turn that was still running would carry the view past the angles it was given.
  state.camPitchSpeed = 0;
  state.camYawSpeed = 0;
  state.camPitch = pitch;
  state.camYaw = yaw;
  state.camPitchTarget = pitch;
  state.camYawTarget = yaw;
  state.earthCenteredPitch = pitch;
  state.earthCenteredYaw = yaw;
  state.zoomLevel = zoom;
  state.zoomTarget = zoom;
}

/**
 * Run `fn` and then put the orientation target back as it was (pitch and yaw targets, Earth-centred angles,
 * whether the camera was easing toward them, and auto-rotate). For actions such as selecting a sensor that would otherwise swing the
 * view. Returns what `fn` returns; the orientation is restored even when `fn` throws.
 */
export function holdCameraOrientation<T>(fn: () => T): T {
  const state = ServiceLocator.getMainCamera()?.state;

  if (!state) {
    return fn();
  }
  const camPitchTarget = state.camPitchTarget;
  const camYawTarget = state.camYawTarget;
  const earthCenteredPitch = state.earthCenteredPitch;
  const earthCenteredYaw = state.earthCenteredYaw;
  const isAutoPitchYawToTarget = state.isAutoPitchYawToTarget;
  const isAutoRotate = state.isAutoRotate;

  try {
    return fn();
  } finally {
    state.camPitchTarget = camPitchTarget;
    state.camYawTarget = camYawTarget;
    state.earthCenteredPitch = earthCenteredPitch;
    state.earthCenteredYaw = earthCenteredYaw;
    state.isAutoPitchYawToTarget = isAutoPitchYawToTarget;
    state.isAutoRotate = isAutoRotate;
  }
}

declare const cameraStateTokenBrand_: unique symbol;

/** Opaque handle to a full camera state saved by {@link saveCameraState}. Carries no readable data. */
export interface CameraStateToken {
  readonly [cameraStateTokenBrand_]: true;
}

const savedStates_ = new WeakMap<CameraStateToken, unknown>();

/**
 * Save the complete camera state (position, momentum, modifiers) for a temporary takeover such as a capture, to be
 * put back with {@link restoreCameraState}. Prefer `getCameraViewSnapshot()` when only the view matters.
 */
export function saveCameraState(): CameraStateToken {
  const token = Object.freeze({}) as unknown as CameraStateToken;

  savedStates_.set(token, structuredClone(camera_().state));

  return token;
}

/** Put back a state saved with {@link saveCameraState}. A token can be restored more than once. */
export function restoreCameraState(token: CameraStateToken): void {
  const saved = savedStates_.get(token);

  if (saved === undefined) {
    throw new TypeError('restoreCameraState: not a token from saveCameraState()');
  }
  Object.assign(camera_().state, structuredClone(saved));
}
