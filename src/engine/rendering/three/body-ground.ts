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

import { type Disposable, toDisposable } from '@app/engine/core/disposable';
import type { SolarBody } from '@app/engine/core/interfaces';
import type { SceneryLayer } from './scenery-layer';
import type { SceneryPart } from './scenery-types';

/**
 * Draws the ground of a body close up in place of the smooth ball. `part` is what the ball would have been drawn from: its
 * maps, light and place. Returns false when the ball must be drawn, for example from far away.
 */
export type BodyGround = (part: SceneryPart, scenery: SceneryLayer) => boolean;

const grounds = new Map<SolarBody, BodyGround>();

export const registerBodyGround = (body: SolarBody, ground: BodyGround): Disposable => {
  grounds.set(body, ground);

  return toDisposable(() => {
    if (grounds.get(body) === ground) {
      grounds.delete(body);
    }
  });
};

export const bodyGroundOf = (body: SolarBody): BodyGround | null => grounds.get(body) ?? null;
