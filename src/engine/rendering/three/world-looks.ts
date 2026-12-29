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
import { getSceneryLayer } from './scenery';
import type { SceneryLayer } from './scenery-layer';
import type { SceneryOptions, SceneryPart, SceneryValue } from './scenery-types';

/** A planet, moon or asteroid that is about to be drawn. */
export interface WorldToDraw {
  /** Name of the body, such as `Mars` */
  name: string;
  radiusKm: number;
  /** From the camera to the middle of the world, in radii: 1 is on the ground */
  cameraRadii: number;
  layer: 'ground' | 'clouds';
}

export interface WorldLook {
  /** Name given to `registerSceneryLook` */
  kind: string;
  /** Numbers that the look reads besides those of the engine. Always the same names for one kind. */
  values?: Readonly<Record<string, SceneryValue>>;
  /** Choices that make another shader. They stay the same for one world and kind. */
  choices?: SceneryOptions['choices'];
}

/** Runs in every frame for every world. Null keeps the look of the engine. */
export type WorldLookChooser = (world: WorldToDraw) => WorldLook | null;

interface Registration {
  choose: WorldLookChooser;
  /** Each look of a world has a shader of its own, kept under its own owner. */
  owners: Map<object, Map<string, object>>;
}

const LAYERS: Record<string, WorldToDraw['layer']> = { body: 'ground', clouds: 'clouds' };
const registrations: Registration[] = [];

/** Lets a plugin change how worlds are drawn. The newest plugin with a look for a world gets it. */
export const registerWorldLook = (choose: WorldLookChooser): Disposable => {
  const registration: Registration = { choose, owners: new Map() };

  registrations.unshift(registration);

  return toDisposable(() => {
    const index = registrations.indexOf(registration);

    if (index < 0) {
      return;
    }
    registrations.splice(index, 1);
    const scenery = getSceneryLayer();

    for (const owners of registration.owners.values()) {
      for (const owner of owners.values()) {
        scenery?.remove(owner);
      }
    }
  });
};

const ownerOf = ({ owners }: Registration, world: object, kind: string): object => {
  const looks = owners.get(world) ?? new Map<string, object>();
  const owner = looks.get(kind) ?? {};

  owners.set(world, looks.set(kind, owner));

  return owner;
};

/** Draws a world with the look of a plugin. False when no plugin has one, or while its shader is not ready: draw `part` then. */
export const drawWorldLook = (name: string, radiusKm: number, part: SceneryPart, scenery: SceneryLayer): boolean => {
  const layer = LAYERS[part.kind];

  if (!layer || registrations.length === 0) {
    return false;
  }
  const [x, y, z] = part.values.camera as number[];
  const world: WorldToDraw = { name, radiusKm, cameraRadii: Math.hypot(x, y, z) / radiusKm, layer };

  for (const registration of registrations) {
    const look = registration.choose(world);

    if (look) {
      const changed: SceneryPart = {
        ...part,
        owner: ownerOf(registration, part.owner, look.kind),
        kind: look.kind,
        options: { ...part.options, choices: look.choices },
        values: { ...part.values, ...look.values },
      };

      return scenery.prepare(changed) && scenery.add(changed);
    }
  }

  return false;
};
