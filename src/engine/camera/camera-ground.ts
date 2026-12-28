/**
 * /////////////////////////////////////////////////////////////////////////////
 *
 * https://keeptrack.space
 *
 * @Copyright (C) 2026 Kruczek Labs LLC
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

import type { Kilometers } from '@ootk/src/main';
import type { Camera } from './camera';
import { CameraType } from './camera-type';

/** Below this part of a body's radius a drag follows the ground, not the whole body. Also the lowest height without a ground. */
const NEAR_GROUND = 0.2;
/** Makes drags slow down a little faster than the height does. */
const DRAG_POWER = 1.3;
/** Ground that one pixel of a drag covers at the least (km), so that the camera can move on when it looks at the horizon. */
const SLOWEST_DRAG = 2e-5;

/** Zoom at the closest distance to a ground: some decimeters above it with the usual limits */
export const LEAST_GROUND_ZOOM = 0.003;

/** The ground under a camera that is close to a body. A plugin that draws such ground sets it before every frame. */
export interface GroundUnderCamera {
  /** Camera above the ground (km) */
  height: number;
  /** Radius of the body (km) */
  radius: number;
  /** Height of the drawn ground over that radius (km) in a direction from the middle of the body, in axes of the scene, of length 1 */
  heightAt?(x: number, y: number, z: number): number;
}

type Place = ArrayLike<number>;

/** No ground is this much higher or lower than the radius of its body (km). */
const TALLEST = 12;
/** First step (km) of the search for ground in the way, and how much longer each step is */
const FIRST_STEP = 0.002;
const STEP_GROWS = 1.02;
/** Dots are drawn closer to the camera by this part of the distance, at most this far (km). */
const DOT_PULL = 0.001;
const DOT_PULL_MOST = 50;

/** True when a body is in the way between the camera and a dot. Places from the middle of the body, in axes of the scene (km). */
export const isBehindBody = (eye: Place, dot: Place, { radius, heightAt }: Pick<GroundUnderCamera, 'radius' | 'heightAt'>): boolean => {
  if (Math.hypot(dot[0], dot[1], dot[2]) < radius / 2) {
    return false; // The dot of the body itself
  }
  const way = [dot[0] - eye[0], dot[1] - eye[1], dot[2] - eye[2]];
  const distance = Math.hypot(...way);
  const [x, y, z] = way.map((part) => part / distance);
  const end = distance - Math.min(distance * DOT_PULL, DOT_PULL_MOST);
  const closest = Math.min(end, Math.max(0, -(eye[0] * x + eye[1] * y + eye[2] * z)));
  const outAt = (t: number) => Math.hypot(eye[0] + x * t, eye[1] + y * t, eye[2] + z * t);

  if (!heightAt) {
    return outAt(closest) < radius;
  }
  if (outAt(closest) > radius + TALLEST) {
    return false;
  }
  if (outAt(closest) < radius - TALLEST) {
    return true;
  }
  for (let t = FIRST_STEP, step = FIRST_STEP; t < end; t += step, step *= STEP_GROWS) {
    const out = outAt(t);

    if (t > closest && out > radius + TALLEST) {
      return false;
    }
    if (out < radius + TALLEST && out < radius + heightAt((eye[0] + x * t) / out, (eye[1] + y * t) / out, (eye[2] + z * t) / out)) {
      return true;
    }
  }

  return false;
};

/** How far a drag turns the camera around a body, as a part of the usual speed. `speed`: usual angle for one pixel. */
export const groundDragScale = (ground: GroundUnderCamera | null, speed: number): number => {
  if (!ground || !(speed > 0)) {
    return 1;
  }
  const slowest = SLOWEST_DRAG / (ground.radius * speed);

  return Math.min(1, Math.max(slowest, (Math.max(ground.height, 0) / (ground.radius * NEAR_GROUND)) ** DRAG_POWER));
};

/** Close to the ground, looking around turns the camera about the vertical, so that the horizon stays level. */
export const isNearGround = (ground: GroundUnderCamera | null): boolean => ground !== null && ground.height < ground.radius * NEAR_GROUND;

/** True where the ground is in the picture and not the sky. `x` and `y`: from -1 to 1, up is positive. */
export const isGroundAt = ({ ground, state, projectionMatrix }: Camera, x: number, y: number): boolean => {
  if (!ground) {
    return false;
  }
  const [right, up, tilt] = [x / projectionMatrix[0], y / projectionMatrix[5], state.localRotateCurrent.pitch];
  // Between this place in the picture and straight down
  const down = (Math.cos(tilt) - up * Math.sin(tilt)) / Math.hypot(right, up, 1);
  const sine = ground.radius / (ground.radius + Math.max(0, ground.height));

  return down > Math.sqrt(1 - sine * sine);
};

/**
 * Moves the closest distance of the zoom. `isDistanceKept`: the camera stays where it is. Otherwise it keeps its height above
 * the closest distance, and so goes up and down with the ground.
 */
export const moveZoomFloor = (camera: Camera, settings: { minZoomDistance: number }, floor: number, isDistanceKept: boolean): void => {
  const { state } = camera;
  const distance = camera.calcDistanceBasedOnZoom(state.zoomLevel);
  const target = camera.calcDistanceBasedOnZoom(state.zoomTarget);

  settings.minZoomDistance = floor;
  if (isDistanceKept) {
    const zoomAt = (km: number) => Math.min(1, Math.max(1e-4, camera.getZoomFromDistance(Math.max(km, floor) as Kilometers)));

    // The target first: setting it can depend on the level.
    state.zoomTarget = zoomAt(target);
    state.zoomLevel = zoomAt(distance);
  }
};

/** Below the first height (km) the camera moves over the ground like a person who looks around. Above the second it orbits again. */
const WALK_BELOW = 40;
const WALK_ENDS = 48;
/** Speed over the ground (km/s): a part of the height each second, and never slower than a brisk walk */
const SPEED_PER_HEIGHT = 0.8;
const SLOWEST_WALK = 0.003;
const RUN_FACTOR = 4;
/** Time (ms) to reach the speed, so that keys do not jerk the picture */
const SPEED_UP_MS = 90;
/** Zoom that Q and E add each millisecond, as a part of the zoom */
const CLIMB = 4e-4;
/** Turn of the view for each pixel of the mouse, as a part of what a pixel of the picture covers */
const MOUSE_SPEED = 1.5;
/** Straight down is 0, and a quarter turn is the horizon. */
const HIGHEST_LOOK = 2.6;

type WalkAxis = 'ahead' | 'aside' | 'up';

const WALK_KEYS: Readonly<Record<string, readonly [WalkAxis, 1 | -1]>> = {
  W: ['ahead', 1],
  S: ['ahead', -1],
  D: ['aside', 1],
  A: ['aside', -1],
  E: ['up', 1],
  Q: ['up', -1],
  ArrowUp: ['ahead', 1],
  ArrowDown: ['ahead', -1],
  ArrowRight: ['aside', 1],
  ArrowLeft: ['aside', -1],
};

/**
 * Moves the camera close to drawn ground, as in a first-person game. A click gives the mouse to the view: moving it looks around,
 * without a button, until Escape. Where the browser keeps the pointer, the mouse looks the same way while the button is down.
 * W A S D and the arrow keys move over the ground relative to the view, and E and Q go up and down. A finger drags the view.
 */
export class GroundWalk {
  isOn = false;
  private readonly held_ = new Set<string>();
  private ahead_ = 0;
  private aside_ = 0;
  private pointer_: [number, number] | null = null;
  private canvas_: HTMLCanvasElement | null = null;
  private moved_: [number, number] = [0, 0];
  /** A finger drags the view itself, so it goes the other way. */
  isTouch = false;

  /** The mouse looks around, and there is no pointer on the page. */
  get hasMouse(): boolean {
    return this.canvas_ !== null && document.pointerLockElement === this.canvas_;
  }

  /** Asks for the mouse. The browser can say no, for example just after Escape. */
  takeMouse(canvas: HTMLCanvasElement): void {
    if (!this.isOn || this.hasMouse) {
      return;
    }
    if (!this.canvas_) {
      document.addEventListener('mousemove', (evt) => this.look_(evt));
    }
    this.canvas_ = canvas;
    this.moved_ = [0, 0];
    // Older browsers return nothing.
    (canvas.requestPointerLock?.() as Promise<void> | undefined)?.catch(() => {
      // The drag still looks around.
    });
  }

  private look_({ movementX, movementY }: MouseEvent): void {
    // Some browsers report one very large step when they move the hidden pointer back to the middle.
    if (this.hasMouse && Math.hypot(movementX, movementY) < globalThis.innerHeight / 2) {
      this.moved_[0] += movementX;
      this.moved_[1] += movementY;
    }
  }

  /** True when the key now belongs to this. */
  press(key: string): boolean {
    if (!this.isOn || !(key in WALK_KEYS)) {
      return false;
    }
    this.held_.add(key);

    return true;
  }

  release(key: string): void {
    this.held_.delete(key);
  }

  /** False when the camera moves in the usual way. `viewHeight` in the units of the pointer. */
  update(camera: Camera, dt: number, viewHeight: number): boolean {
    const { ground, state } = camera;

    this.isOn = ground !== null && camera.cameraType === CameraType.FIXED_TO_EARTH && ground.height < (this.isOn ? WALK_ENDS : WALK_BELOW);
    if (!this.isOn || !ground) {
      this.held_.clear();
      this.ahead_ = 0;
      this.aside_ = 0;
      this.pointer_ = null;
      if (this.hasMouse) {
        document.exitPointerLock();
      }

      return false;
    }
    state.camPitchSpeed = 0;
    state.camYawSpeed = 0;
    const dragged = this.dragged_(camera);
    const [x, y] = this.hasMouse ? this.moved_ : dragged;
    const angle = (camera.fov / viewHeight) * (this.isTouch ? -1 : MOUSE_SPEED);

    this.moved_ = [0, 0];
    (state.localRotateCurrent.roll as number) += x * angle;
    (state.localRotateCurrent.pitch as number) = Math.min(HIGHEST_LOOK, Math.max(0, state.localRotateCurrent.pitch - y * angle));
    this.useKeys_(camera, dt, Math.max(ground.height, SLOWEST_WALK), ground.radius);

    return true;
  }

  /** Pixels since the last frame while the left button or a finger is down */
  private dragged_({ state }: Camera): [number, number] {
    const last = state.isDragging ? this.pointer_ : null;

    this.pointer_ = state.isDragging ? [state.mouseX, state.mouseY] : null;
    if (state.isDragging) {
      // An orbit that takes over in the middle of the drag starts from here.
      state.screenDragPoint = [state.mouseX, state.mouseY];
      state.dragStartPitch = state.camPitch;
      state.dragStartYaw = state.camYaw;
      state.isAutoPitchYawToTarget = false;
    }

    return last ? [state.mouseX - last[0], state.mouseY - last[1]] : [0, 0];
  }

  private useKeys_(camera: Camera, dt: number, height: number, radius: number): void {
    const { state } = camera;
    const push = { ahead: 0, aside: 0, up: 0 };

    if (!document.hasFocus()) {
      // The page does not hear about a key that is let go in another window.
      this.held_.clear();
    }
    for (const key of this.held_) {
      const [axis, sign] = WALK_KEYS[key];

      push[axis] += sign;
    }
    const isFast = state.speedModifier > 1;
    const speed = (Math.max(SLOWEST_WALK, height * SPEED_PER_HEIGHT) * (isFast ? RUN_FACTOR : 1)) / Math.max(1, Math.hypot(push.ahead, push.aside));
    const share = 1 - Math.exp(-dt / SPEED_UP_MS);

    this.ahead_ += (push.ahead * speed - this.ahead_) * share;
    this.aside_ += (push.aside * speed - this.aside_) * share;
    if (Math.hypot(this.ahead_, this.aside_) > SLOWEST_WALK / 100) {
      moveOverGround(camera, (this.ahead_ * dt) / 1000, (this.aside_ * dt) / 1000, radius);
    }
    if (push.up !== 0) {
      state.isZoomIn = push.up < 0;
      (state.zoomTarget as number) += state.zoomLevel * push.up * CLIMB * dt * (isFast ? RUN_FACTOR : 1);
    }
  }
}

/** Moves an orbit camera over the ground, ahead and to the right of where it looks (km). The view keeps its direction. */
export const moveOverGround = ({ state }: Camera, ahead: number, aside: number, radius: number): void => {
  const heading = state.localRotateCurrent.roll;
  const east = ahead * Math.sin(heading) + aside * Math.cos(heading);
  const north = ahead * Math.cos(heading) - aside * Math.sin(heading);
  const yaw = east / (radius * Math.max(1e-3, Math.cos(state.camPitch)));

  (state.camPitch as number) += north / radius;
  (state.camYaw as number) += yaw;
  // North is another way after a step to the east.
  (state.localRotateCurrent.roll as number) += yaw * Math.sin(state.camPitch);
};
