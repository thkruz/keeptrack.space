/**
 * stk-ephemeris-format.ts is the pure STK .e ephemeris writer shared by the
 * catalog-management export and the Pro STK file handler (public plugin API).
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

import { withBrandComment } from './branding';

/** One ephemeris sample for the STK writer: offset from the scenario epoch + state. */
export interface StkEphemerisRow {
  /** Seconds from the ScenarioEpoch. */
  offsetSec: number;
  position: { x: number; y: number; z: number };
  /** Required unless the export is position-only. */
  velocity?: { x: number; y: number; z: number };
}

/** Header fields for {@link formatStkEphemeris}; all but the epoch have STK-typical defaults. */
export interface StkEphemerisExportOptions {
  scenarioEpoch: Date;
  /** STK CoordinateSystem keyword. @default 'TEME' */
  coordinateSystem?: string;
  /** STK CentralBody keyword. @default 'Earth' */
  centralBody?: string;
  /** STK InterpolationMethod keyword. @default 'Lagrange' */
  interpolationMethod?: string;
  /** STK InterpolationOrder keyword. @default 7 */
  interpolationOrder?: number;
  /**
   * Write EphemerisTimePos (positions only) instead of EphemerisTimePosVel. Use it when the
   * source had no velocities, so estimated values are never passed off as supplied data.
   */
  positionOnly?: boolean;
  /** Lines written as STK `#` comments after the version line. */
  comments?: string[];
}

/** Format a Date as an STK epoch string: "DD Mon YYYY HH:MM:SS.sss" (UTC). */
export function formatStkEpoch(date: Date): string {
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const day = date.getUTCDate().toString().padStart(2, '0');
  const mon = months[date.getUTCMonth()];
  const year = date.getUTCFullYear();
  const hrs = date.getUTCHours().toString().padStart(2, '0');
  const min = date.getUTCMinutes().toString().padStart(2, '0');
  const sec = date.getUTCSeconds().toString().padStart(2, '0');
  const ms = date.getUTCMilliseconds().toString().padStart(3, '0');

  return `${day} ${mon} ${year} ${hrs}:${min}:${sec}.${ms}`;
}

/** Build the full text of an STK .e (EphemerisTimePosVel or EphemerisTimePos, EpSec) file. */
export function formatStkEphemeris(rows: StkEphemerisRow[], opts: StkEphemerisExportOptions): string {
  const positionOnly = opts.positionOnly ?? false;
  const dataLines = rows.map((r) => {
    const pos = `${r.offsetSec.toFixed(6)}  ${r.position.x.toFixed(6)}  ${r.position.y.toFixed(6)}  ${r.position.z.toFixed(6)}`;

    if (positionOnly) {
      return pos;
    }
    if (!r.velocity) {
      throw new Error('formatStkEphemeris: a row without velocity needs positionOnly');
    }

    return `${pos}  ${r.velocity.x.toFixed(6)}  ${r.velocity.y.toFixed(6)}  ${r.velocity.z.toFixed(6)}`;
  });

  return [
    'stk.v.11.0',
    ...withBrandComment(opts.comments).map((comment) => `# ${comment.replace(/[\r\n]+/gu, ' ')}`),
    'BEGIN Ephemeris',
    `NumberOfEphemerisPoints ${rows.length}`,
    `ScenarioEpoch ${formatStkEpoch(opts.scenarioEpoch)}`,
    `InterpolationMethod ${opts.interpolationMethod ?? 'Lagrange'}`,
    `InterpolationOrder ${opts.interpolationOrder ?? 7}`,
    `CentralBody ${opts.centralBody ?? 'Earth'}`,
    `CoordinateSystem ${opts.coordinateSystem ?? 'TEME'}`,
    'DistanceUnit Kilometers',
    positionOnly ? 'EphemerisTimePos' : 'EphemerisTimePosVel',
    '',
    ...dataLines,
    '',
    'END Ephemeris',
  ].join('\n');
}
