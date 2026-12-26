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

import { DEG2RAD } from '@ootk/src/main';
import { Body, RotationAxis as rotationAxis } from 'astronomy-engine';
import { j2000ToTemeRotation } from './orbit-path-samples';

type Vec3 = [number, number, number];

/**
 * Attitude of a body from its IAU pole and prime meridian, as the X-Y-Z angles that `CelestialBody.update` applies
 * (rotateX, then rotateY, then rotateZ). The last angle turns about the body's own pole.
 *
 * The IAU definition: the body's +Z axis is the pole at (ra, dec), and its prime meridian is `spinDeg` east of the
 * point where its equator crosses the J2000 equator going north, which lies at right ascension ra + 90 deg.
 * Pole angles are J2000; the scene is TEME.
 */
export const poleToRotation = (raDeg: number, decDeg: number, spinDeg: number, simTime: Date): Vec3 => {
  const ra = raDeg * DEG2RAD;
  const dec = decDeg * DEG2RAD;
  const spin = spinDeg * DEG2RAD;
  const node: Vec3 = [-Math.sin(ra), Math.cos(ra), 0];
  const quarter: Vec3 = [-Math.sin(dec) * Math.cos(ra), -Math.sin(dec) * Math.sin(ra), Math.cos(dec)];
  const pole: Vec3 = [Math.cos(dec) * Math.cos(ra), Math.cos(dec) * Math.sin(ra), Math.sin(dec)];
  const primeMeridian = node.map((n, i) => n * Math.cos(spin) + quarter[i] * Math.sin(spin)) as Vec3;
  const east = node.map((n, i) => quarter[i] * Math.cos(spin) - n * Math.sin(spin)) as Vec3;

  const columns = j2000ToTemeRotation(simTime);
  const toTeme = (v: Vec3): Vec3 => [0, 1, 2].map((row) => v[0] * columns[0][row] + v[1] * columns[1][row] + v[2] * columns[2][row]) as Vec3;
  const x = toTeme(primeMeridian);
  const y = toTeme(east);
  const z = toTeme(pole);

  return [Math.atan2(-z[1], z[2]), Math.asin(Math.min(Math.max(z[0], -1), 1)), Math.atan2(-y[0], x[0])];
};

/** Attitude of a planet at `simTime`, for a texture with longitude 0 in the middle. */
export const planetRotation = (body: Body, simTime: Date): Vec3 => {
  const axis = rotationAxis(body, simTime);

  // astronomy-engine gives right ascension in hours.
  return poleToRotation(axis.ra * 15, axis.dec, axis.spin, simTime);
};

/** Pole and spin as the IAU publishes them (WGCCRE reports), degrees. */
export interface BodyAttitude {
  /** Right ascension and declination (J2000) of the pole that the body turns about counterclockwise. */
  poleRaDeg: number;
  poleDecDeg: number;
  /** Prime meridian angle W at J2000. */
  primeMeridianDeg: number;
  spinDegPerDay: number;
}

const MS_PER_DAY = 86400000;
/** J2000.0 epoch (2000-01-01 12:00 TT), the reference for every published spin element. */
const J2000_EPOCH_MS = Date.UTC(2000, 0, 1, 11, 58, 55, 816);

/** Attitude of a body at `simTime`, for a map with longitude 0 in the middle. */
export const attitudeAt = ({ poleRaDeg, poleDecDeg, primeMeridianDeg, spinDegPerDay }: BodyAttitude, simTime: Date): Vec3 =>
  poleToRotation(poleRaDeg, poleDecDeg, (primeMeridianDeg + (spinDegPerDay * (simTime.getTime() - J2000_EPOCH_MS)) / MS_PER_DAY) % 360, simTime);
