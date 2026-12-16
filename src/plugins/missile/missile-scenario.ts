/**
 * missile-scenario.ts saves and restores the missile simulation for a saved scenario. The missile plugin exposes
 * it as its public API (`captureMissiles`, `restoreMissiles`), so scenario code never reaches missile-manager.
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
 */

import { keepTrackApi, replaceCatalogObject } from '@keeptrack/plugin-api';
import { MissileObject } from '@keeptrack/plugin-api/catalog';
import type { Degrees, Kilometers } from 'ootk';
import { missileManager } from './missile-manager';

/** One active missile as a plain record (the scenario file's `simulations.missiles[]`). */
export interface SavedMissile {
  name: string;
  desc: string;
  country: string;
  launchVehicle: string;
  latList: number[];
  lonList: number[];
  altList: number[];
  startTime: number;
  maxAlt: number;
  active: boolean;
}

/** Number of catalog slots a restore fills (the missile block's size). */
export const MISSILE_RESTORE_SLOT_COUNT = 500;

/** The active missiles as plain records; empty when none are in use. */
export function captureMissiles(): SavedMissile[] {
  if (!(missileManager.missilesInUse > 0)) {
    return [];
  }
  const missiles: SavedMissile[] = [];

  for (const missile of missileManager.missileArray) {
    if (missile?.active) {
      missiles.push({
        name: missile.name,
        desc: missile.desc,
        country: missile.country,
        launchVehicle: missile.launchVehicle,
        latList: [...missile.latList] as number[],
        lonList: [...missile.lonList] as number[],
        altList: [...missile.altList] as number[],
        startTime: missile.startTime,
        maxAlt: missile.maxAlt,
        active: missile.active,
      });
    }
  }

  return missiles;
}

/**
 * Replace the missiles with saved ones. Each is written into its catalog slot, seeded, sent to the position
 * cruncher and given an orbit buffer, so it reads as active at once. Returns the names that found no free slot.
 * Does nothing (and clears nothing) for an empty list.
 */
export function restoreMissiles(saved: readonly SavedMissile[]): string[] {
  if (saved.length === 0) {
    return [];
  }
  const catalogManager = keepTrackApi.getCatalogManager();
  const orbitManager = keepTrackApi.getOrbitManager();
  const skipped: string[] = [];

  missileManager.clearMissiles();
  // Missile slots are the last MISSILE_RESTORE_SLOT_COUNT entries before missileSats.
  const slotBase = Math.max(0, catalogManager.missileSats - MISSILE_RESTORE_SLOT_COUNT);

  for (let i = 0; i < saved.length; i++) {
    const m = saved[i];

    if (i >= MISSILE_RESTORE_SLOT_COUNT) {
      skipped.push(m.name);
      continue;
    }
    const missileId = slotBase + i;
    const missileObj = new MissileObject({
      id: missileId,
      name: m.name,
      active: m.active,
      desc: m.desc,
      latList: m.latList as Degrees[],
      lonList: m.lonList as Degrees[],
      altList: m.altList as Kilometers[],
      timeList: [],
      startTime: m.startTime,
      maxAlt: m.maxAlt,
      country: m.country,
      launchVehicle: m.launchVehicle,
    });

    missileManager.missileArray[i] = missileObj;
    // Also seeds the initial position, so the missile is not read as decayed before the cruncher's first cycle.
    replaceCatalogObject(missileId, missileObj);
    catalogManager.satCruncherThread.sendNewMissile({
      id: missileObj.id,
      active: missileObj.active,
      type: missileObj.type,
      latList: missileObj.latList,
      lonList: missileObj.lonList,
      altList: missileObj.altList,
      startTime: missileObj.startTime,
    });
    orbitManager.updateOrbitBuffer(missileId, missileObj);
    missileManager.missilesInUse = Math.max(missileManager.missilesInUse, i + 1);
  }
  // In worker mode the colour worker still holds the catalog snapshot taken at init; rebuild it.
  keepTrackApi.getColorSchemeManager().notifyObjectsChanged();

  return skipped;
}
