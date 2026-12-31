import type { DetailedSensor } from '@app/engine/sensors/DetailedSensor';
import { angularVelocityOfEarth, boresightFrameFromAzElRoll, DEG2RAD, type Degrees, earthGravityParam, type FieldOfView, type Kilometers, type Radians } from 'ootk';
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

/** A fan with a half-width up to this many degrees can be crossed between two samples of an ordinary pass search. */
const NARROW_HALF_WIDTH_DEG = 10;
/** Added to a fan's half-width, so that rounding cannot turn the time to reach it into a jump over it. */
const FAN_MARGIN_DEG = 0.1;
/** Km/s; faster than anything in Earth orbit. Used when the orbit is not known. */
const FASTEST_ORBIT_SPEED = 11.2;
/** Km; nothing in orbit comes closer to a site than this. */
const CLOSEST_RANGE_KM = 100;

/** One thin fan: the unit normal (east, north, up) of the plane it lies in, and its half-width in radians. */
type Fan = { normal: { x: number; y: number; z: number }; halfWidth: number; minRange: number; maxRange: number };

/** Kept per field of view: a sensor that is edited gets a new one. */
const fansByFov = new WeakMap<object, Fan[]>();

const fansOf = (sensor: DetailedSensor): Fan[] => {
  if (!sensor.fovParams) {
    return [];
  }
  const built = sensor.getSensor?.() as { fieldOfView: FieldOfView; faceFovs?: FieldOfView[] } | undefined;

  if (!built) {
    return [];
  }
  let fans = fansByFov.get(built);

  if (!fans) {
    // A radar with several faces has one fan for each
    fans = (built.faceFovs ?? [built.fieldOfView]).map((fov) => ({
      normal: boresightFrameFromAzElRoll((fov.boresightAz * DEG2RAD) as Radians, (fov.boresightEl * DEG2RAD) as Radians, (fov.rollAngle * DEG2RAD) as Radians).v,
      halfWidth: fov.minorHalfAngle * DEG2RAD,
      minRange: fov.minRange,
      maxRange: fov.maxRange,
    }));
    fansByFov.set(built, fans);
  }

  return fans;
};

/** How a pass search samples one satellite over one sensor. */
export interface PassSearch {
  /** Seconds between samples. */
  step: number;
  /** The sensor looks through a thin fan: every contact is short, and one overflight can have several. */
  isFan: boolean;
  /** Seconds to add to the time of a sample out of view, before the next step: whole steps that cannot be in view. */
  skipAfter(rae: { az?: number | null; el?: number | null; rng?: number | null }): number;
}

/**
 * Plans a pass search. A thin fan (the Space Fence, LeoLabs) is crossed in a few seconds, so it is sampled about once a
 * second whatever the interval; the time the satellite needs to reach the fan is skipped, which keeps that cheap.
 * Other sensors keep the interval that was asked for.
 *
 * @param satrec The orbit, or null for an object that has none (an ephemeris).
 */
export const planPassSearch = (satrec: { no: number; ecco: number } | null, sensor: DetailedSensor, intervalSec: number): PassSearch => {
  const fans = fansOf(sensor);
  const isFan = fans.length > 0 && fans.every((fan) => fan.halfWidth <= NARROW_HALF_WIDTH_DEG * DEG2RAD);
  const meanMotion = (satrec?.no ?? 0) / 60; // rad/s
  const orbit = meanMotion > 0 ? { semiMajorAxis: Math.cbrt(earthGravityParam / (meanMotion * meanMotion)), eccentricity: satrec?.ecco ?? 0 } : null;
  const reach = orbit ? visibilityReach(orbit, sensor) : null;
  const siteRadius = RADIUS_OF_EARTH + sensor.alt;
  let step = intervalSec;
  let speed = FASTEST_ORBIT_SPEED + 0.5;

  if (isFan) {
    let closest = CLOSEST_RANGE_KM;

    if (orbit) {
      const { semiMajorAxis: a, eccentricity: e } = orbit;

      // Speed at perigee, plus the most that the turning Earth can add, with a 5% margin
      speed = (Math.sqrt((earthGravityParam * (1 + e)) / (a * (1 - e))) + angularVelocityOfEarth * a * (1 + e)) * 1.05;
      closest = Math.max(closest, a * (1 - e) - siteRadius);
    }
    // Two samples or more across the full width, but never finer than a second
    const crossing = Math.min(...fans.map((fan) => (fan.halfWidth * Math.max(closest, fan.minRange)) / speed));

    step = Math.min(intervalSec, Math.max(1, Math.floor(crossing) || 1));
  }

  const secondsToFan = (az: number, el: number, rng: number): number => {
    const azRad = az * DEG2RAD;
    const elRad = el * DEG2RAD;
    const x = Math.cos(elRad) * Math.sin(azRad);
    const y = Math.cos(elRad) * Math.cos(azRad);
    const z = Math.sin(elRad);
    let soonest = Infinity;

    for (const { normal, halfWidth, maxRange } of fans) {
      const offPlane = Math.asin(Math.min(1, Math.abs(x * normal.x + y * normal.y + z * normal.z)));
      const angle = offPlane - halfWidth - FAN_MARGIN_DEG * DEG2RAD;
      // Flying straight at the site while turning: the angle that can be swept grows as the range shrinks
      const toPlane = angle > 0 ? (rng / speed) * (1 - Math.exp(-angle)) : 0;

      soonest = Math.min(soonest, Math.max(toPlane, (rng - maxRange) / speed));
    }

    return soonest;
  };

  return {
    step,
    isFan,
    skipAfter: ({ az, el, rng }) => {
      if (typeof el !== 'number' || typeof rng !== 'number' || !(rng > 0)) {
        return 0;
      }
      let seconds = reach ? secondsUntilPossibleView({ el: el as Degrees, rng: rng as Kilometers }, sensor, reach) : 0;

      if (isFan && typeof az === 'number') {
        seconds = Math.max(seconds, secondsToFan(az, el, rng));
      }

      return seconds > 0 && Number.isFinite(seconds) ? Math.floor(seconds / step) * step : 0;
    },
  };
};
