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
}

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
