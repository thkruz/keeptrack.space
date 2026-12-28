/**
 * The camera close to the ground of a planet or moon, for first-party plugins that draw such ground. Exported from
 * `@keeptrack/plugin-api/internal`: it is not part of the community plugin contract.
 */

import type { GroundUnderCamera } from '@app/engine/camera/camera';
import { moveZoomFloor } from '@app/engine/camera/camera-ground';
import { CameraType } from '@app/engine/camera/camera-type';
import type { SolarBody } from '@app/engine/core/interfaces';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { settingsManager } from '@app/settings/settings';

/** Where the camera is, in numbers that are exact enough to stand on the ground. Lengths in km, angles in radians. */
export interface GroundCamera {
  /** Around the body */
  pitch: number;
  yaw: number;
  /** From the middle of the body */
  distance: number;
  pan: readonly [number, number, number];
  /** 0 looks straight down, a quarter turn looks at the horizon. */
  tilt: number;
  heading: number;
  /** Turns of the body about x, then y, then z */
  rotation: readonly number[];
  /** Column-major. Of the camera that is being drawn. */
  view: ArrayLike<number>;
  projection: ArrayLike<number>;
}

/** Null unless one view orbits this body, without a flight between two bodies. */
export function readGroundCamera(id: SolarBody): GroundCamera | null {
  const scene = ServiceLocator.getScene();
  const camera = ServiceLocator.getMainCamera();
  const body = scene?.isCenteredOn(id) ? scene.getBodyById(id) : null;

  if (
    !camera ||
    !body ||
    !('rotation' in body) ||
    camera.cameraType !== CameraType.FIXED_TO_EARTH ||
    camera.transition.isActive ||
    ServiceLocator.getViewportManager()?.isMultiViewActive()
  ) {
    return null;
  }
  const { state } = camera;

  return {
    pitch: state.earthCenteredPitch,
    yaw: state.earthCenteredYaw,
    distance: camera.calcDistanceBasedOnZoom(),
    pan: [state.panCurrent.x, state.panCurrent.y, state.panCurrent.z],
    tilt: state.localRotateCurrent.pitch,
    heading: state.localRotateCurrent.roll,
    rotation: body.rotation,
    view: camera.matrixWorldInverse,
    projection: camera.projectionMatrix,
  };
}

/** Turns the camera around the body, also in the middle of a drag, and changes how far it is tilted up from straight down. */
export function turnGroundCamera({ pitch = 0, yaw = 0, tilt = 0 }: { pitch?: number; yaw?: number; tilt?: number }): void {
  const { state } = ServiceLocator.getMainCamera();

  for (const name of ['camPitch', 'earthCenteredPitch', 'dragStartPitch'] as const) {
    (state[name] as number) += pitch;
  }
  for (const name of ['camYaw', 'earthCenteredYaw', 'dragStartYaw'] as const) {
    (state[name] as number) += yaw;
  }
  (state.localRotateCurrent.pitch as number) += tilt;
}

/** Takes back up to `tilt` of an earlier turn up from straight down, and never tilts the other way. */
export function untiltGroundCamera(tilt: number): void {
  const state = ServiceLocator.getMainCamera()?.state;

  if (state) {
    (state.localRotateCurrent.pitch as number) -= Math.min(tilt, Math.max(0, state.localRotateCurrent.pitch));
  }
}

/** Tells the camera about the ground that is drawn below it, or null when there is none. */
export function setGroundUnderCamera(ground: GroundUnderCamera | null): void {
  const camera = ServiceLocator.getMainCamera();

  if (camera) {
    camera.ground = ground;
  }
}

/**
 * Tells the picture smoothing exactly where the camera is over ground that is drawn in this frame. Without it the smoothing
 * mixes in older frames that do not fit. `eye`: from the middle of the body, in axes that turn with it (km). `turn`: from those
 * axes to the scene, row by row.
 */
export function setDrawnGround(ground: { eye: readonly number[]; turn: readonly number[] }): void {
  ServiceLocator.getMainCamera().drawnGround = ground;
}

/** Most layers that a picture with layers can have on this graphics card */
export function mostPictureLayers(): number {
  const { gl } = ServiceLocator.getRenderer();

  return gl.getParameter(gl.MAX_ARRAY_TEXTURE_LAYERS) as number;
}

/** Moves the closest distance of the zoom (km). The camera stays in place, or else goes up and down with the limit. */
export function setZoomFloor(floor: number, isCameraKept: boolean): void {
  if (!(floor > 0) || floor >= settingsManager.maxZoomDistance) {
    throw new RangeError(`setZoomFloor: ${floor} km is not below the farthest distance`);
  }
  moveZoomFloor(ServiceLocator.getMainCamera(), settingsManager as { minZoomDistance: number }, floor, isCameraKept);
}
