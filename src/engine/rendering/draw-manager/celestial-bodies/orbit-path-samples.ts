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

import { EpochUTC, J2000, Kilometers, KilometersPerSecond, Seconds, Vector3D } from '@ootk/src/main';

/** Columns of a rotation matrix. */
export type RotationColumns = [number, number, number][];

/**
 * Ephemeris positions computed per orbit ring; the drawn points in between are interpolated. The cubic misses a circle
 * by about 1e-7 of its radius (30 km for Mars). Computing all 8192 points of every ring froze the first planet view for
 * a second and a half.
 */
export const ORBIT_ANCHOR_COUNT = 129;

/**
 * Anchors for a path seen from another planet, which loops once per revolution of the faster of the two: Earth's year
 * seen from Mercury has four loops, and 129 anchors would miss it by thousands of kilometers.
 */
export const RELATIVE_ORBIT_ANCHOR_COUNT = 1025;

/** Instants at which the J2000-to-TEME rotation is computed for a decades-long trail. */
const ROTATION_ANCHOR_COUNT = 257;

/**
 * `count` rows spread evenly from the first to the last of `anchors` (evenly spaced, at least four), by cubic Lagrange
 * interpolation of every column. Rows that fall on an anchor equal it.
 */
export const interpolateRows = (anchors: readonly (readonly number[])[], count: number): number[][] => {
  const last = anchors.length - 1;
  const rows: number[][] = [];

  if (last < 3) {
    throw new Error('interpolateRows needs at least four anchors');
  }

  for (let i = 0; i < count; i++) {
    const at = (i * last) / Math.max(count - 1, 1);
    // The four anchors around the point; the ends reuse the outermost four.
    const first = Math.min(Math.max(Math.floor(at) - 1, 0), last - 3);
    const s = at - first;
    const w0 = -((s - 1) * (s - 2) * (s - 3)) / 6;
    const w1 = (s * (s - 2) * (s - 3)) / 2;
    const w2 = -(s * (s - 1) * (s - 3)) / 2;
    const w3 = (s * (s - 1) * (s - 2)) / 6;
    const [a, b, c, d] = [anchors[first], anchors[first + 1], anchors[first + 2], anchors[first + 3]];

    rows.push(a.map((value, k) => w0 * value + w1 * b[k] + w2 * c[k] + w3 * d[k]));
  }

  return rows;
};

/**
 * `count` points, `stepSeconds` apart, along a smooth path that `positionAt` computes. Null when it has no position for
 * some anchor (outside its ephemeris): the caller then has to ask for each point.
 */
export const sampleOrbitPath = (
  positionAt: (time: Date) => { x: number; y: number; z: number } | null | undefined,
  startSeconds: number,
  stepSeconds: number,
  count: number,
  anchorCount = ORBIT_ANCHOR_COUNT
): number[][] | null => {
  const anchors: number[][] = [];
  const span = stepSeconds * (count - 1);

  for (let i = 0; i < anchorCount; i++) {
    const position = positionAt(new Date((startSeconds + (span * i) / (anchorCount - 1)) * 1000));

    if (!position) {
      return null;
    }
    anchors.push([position.x, position.y, position.z]);
  }

  return interpolateRows(anchors, count);
};

/** Last rotation computed: every moon asks for the same instant in a frame, and precession/nutation is its largest cost. */
let lastRotationMs = Number.NaN;
let lastRotation: RotationColumns | null = null;

/**
 * Columns of the J2000-to-TEME rotation at `simTime`, obtained by converting the three basis vectors. Every further
 * point of that instant is then plain arithmetic.
 */
export const j2000ToTemeRotation = (simTime: Date): RotationColumns => {
  const ms = simTime.getTime();

  if (ms === lastRotationMs && lastRotation) {
    return lastRotation;
  }

  const epoch = new EpochUTC((ms / 1000) as Seconds);
  const zeroVelocity = new Vector3D(0 as KilometersPerSecond, 0 as KilometersPerSecond, 0 as KilometersPerSecond);
  const axis = (x: number, y: number, z: number): [number, number, number] => {
    const teme = new J2000(epoch, new Vector3D(x as Kilometers, y as Kilometers, z as Kilometers), zeroVelocity).toTEME().position;

    return [teme.x, teme.y, teme.z];
  };

  lastRotationMs = ms;
  lastRotation = [axis(1, 0, 0), axis(0, 1, 0), axis(0, 0, 1)];

  return lastRotation;
};

let trailKey = '';
let trailRotations: number[][] = [];

/**
 * The J2000-to-TEME rotation (nine numbers, column by column) at `count` instants from `startMs` to `endMs`. All trails
 * share one time grid, so the last table is kept.
 */
export const trailRotationTable = (startMs: number, endMs: number, count: number): number[][] => {
  const key = `${startMs}:${endMs}:${count}`;

  if (key !== trailKey) {
    const anchors = Array.from({ length: ROTATION_ANCHOR_COUNT }, (_unused, i) =>
      j2000ToTemeRotation(new Date(startMs + ((endMs - startMs) * i) / (ROTATION_ANCHOR_COUNT - 1))).flat()
    );

    trailRotations = interpolateRows(anchors, count);
    trailKey = key;
  }

  return trailRotations;
};
