import type { DetailedSensor } from '@app/engine/sensors/DetailedSensor';
import { angularVelocityOfEarth, DEG2RAD, type Degrees, earthGravityParam, type Kilometers, type Radians } from 'ootk';
import { RADIUS_OF_EARTH } from '../../engine/utils/constants';

/*
 * How far a pass search may jump ahead while a satellite is out of a sensor's view. Every pass search that samples the
 * look angles can use it: whole steps skipped this way cannot contain a sample in view.
 */

/** maxAngle: the widest Earth-central angle at which the satellite can be in view. maxRate: the fastest it can shrink. */
export type VisibilityReach = { maxAngle: Radians; maxRate: number };

/**
 * Bounds for the jump. maxAngle: the largest Earth-central angle between site and satellite at which the satellite can
 * be above the sensor's lowest elevation (taken at apogee, where that angle is widest). maxRate: the fastest that angle
 * can shrink (satellite angular rate at perigee plus Earth rotation, with a 10% margin).
 */
export const visibilityReach = (orbit: { semiMajorAxis: number; eccentricity: number }, sensor: DetailedSensor): VisibilityReach => {
  const siteRadius = RADIUS_OF_EARTH + sensor.alt;
  // A fan radar can reach lower than its display limits
  const lowestEl = (sensor.fovParams ? (sensor.fovParams.minElevation ?? 0) : Math.min(sensor.minEl, sensor.minEl2 ?? sensor.minEl)) * DEG2RAD;
  const a = orbit.semiMajorAxis;
  const e = orbit.eccentricity;
  const apogeeRadius = a * (1 + e);
  const perigeeRadius = a * (1 - e);
  const maxAngle = Math.acos(Math.min(1, (siteRadius * Math.cos(lowestEl)) / apogeeRadius)) - lowestEl;
  const angularMomentum = Math.sqrt(earthGravityParam * a * (1 - e * e));
  const maxRate = (angularMomentum / (perigeeRadius * perigeeRadius) + angularVelocityOfEarth) * 1.1;

  return { maxAngle: maxAngle as Radians, maxRate };
};

/**
 * Lower bound on the seconds before an out-of-view satellite could enter the sensor's view: the Earth-central angle
 * it must still close (less a 2 degree margin for the spherical Earth used here) divided by the fastest closing rate.
 * Azimuth and range limits only shrink the view, so ignoring them keeps the bound safe for every FOV shape.
 */
export const secondsUntilPossibleView = (rae: { rng: Kilometers; el: Degrees }, sensor: DetailedSensor, reach: VisibilityReach): number => {
  if (!rae.rng) {
    return 0;
  }
  const siteRadius = RADIUS_OF_EARTH + sensor.alt;
  const elRad = rae.el * DEG2RAD;
  const up = siteRadius + rae.rng * Math.sin(elRad);
  const satRadius = Math.sqrt(siteRadius * siteRadius + rae.rng * rae.rng + 2 * siteRadius * rae.rng * Math.sin(elRad));
  const centralAngle = Math.acos(Math.max(-1, Math.min(1, up / satRadius)));
  const angleToClose = centralAngle - reach.maxAngle - 2 * DEG2RAD;

  // An orbit without usable elements gives NaN, which compares false: no jump
  return angleToClose > 0 ? angleToClose / reach.maxRate : 0;
};
