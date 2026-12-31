/**
 * Shared worker-side look-angle and field-of-regard helpers for pass-finding
 * workers (best-pass, tip-and-cue). workerGetRae mirrors SatMath.getRae and
 * workerCheckIsInViewMasked mirrors SatMath.checkIsInView (box test plus horizon
 * mask); workerCheckIsInView is the box-only test without the mask. All run with
 * no DOM/ServiceLocator dependencies so they can execute inside a Web Worker.
 */

import { PassRae } from '@app/app/analysis/best-pass-calculator';
import { DetailedSensor } from '@app/engine/sensors/DetailedSensor';
import { isInSectorFace } from '@app/engine/sensors/sector-face';
import { Degrees, ecefRad2rae, eci2ecef, Kilometers, MILLISECONDS_TO_DAYS, MINUTES_PER_DAY, RaeVec3, SatelliteRecord, Sgp4, TemeVec3 } from '@ootk/src/main';
import { jday } from '../../engine/utils/transforms';

/**
 * Look angle of a satellite from a sensor. Mirrors SatMath.getRae:
 * propagate -> ECI -> ECEF -> RAE relative to the sensor's geodetic position.
 */
export function workerGetRae(now: Date, satrec: SatelliteRecord, sensor: DetailedSensor): PassRae {
  const j =
    jday(now.getUTCFullYear(), now.getUTCMonth() + 1, now.getUTCDate(), now.getUTCHours(), now.getUTCMinutes(), now.getUTCSeconds()) +
    now.getUTCMilliseconds() * MILLISECONDS_TO_DAYS;
  const gmst = Sgp4.gstime(j);
  const m = (j - satrec.jdsatepoch) * MINUTES_PER_DAY;

  let positionEci: TemeVec3 | undefined;

  try {
    positionEci = Sgp4.propagate(satrec, m).position as TemeVec3;
  } catch {
    return { az: null, el: null, rng: null };
  }

  if (!positionEci) {
    return { az: null, el: null, rng: null };
  }

  const positionEcf = eci2ecef(positionEci, gmst);
  const rae = ecefRad2rae(sensor.llaRad(), positionEcf) as RaeVec3<Kilometers, Degrees>;

  return { az: rae.az, el: rae.el, rng: rae.rng };
}

/** Field-of-regard test. Mirrors SatMath.checkIsInView, including the wrap-around azimuth case. */
export function workerCheckIsInView(sensor: DetailedSensor, rae: PassRae): boolean {
  const { az, el, rng } = rae;

  if (az === null || el === null || rng === null) {
    return false;
  }

  // A fan or cone radar is not a box: its azimuth and elevation limits are for display only
  if (sensor.fovParams && typeof sensor.isRaeInFov === 'function') {
    return sensor.isRaeInFov(az as Degrees, el as Degrees, rng as Kilometers);
  }

  return (
    isInSectorFace(az, el, rng, sensor.minAz, sensor.maxAz, sensor.minEl, sensor.maxEl, sensor.minRng, sensor.maxRng) ||
    isInSectorFace(
      az,
      el,
      rng,
      sensor.minAz2 as number,
      sensor.maxAz2 as number,
      sensor.minEl2 as number,
      sensor.maxEl2 as number,
      sensor.minRng2 as number,
      sensor.maxRng2 as number
    )
  );
}

/**
 * Field-of-regard test that also applies the sensor's azimuth-dependent horizon mask.
 * Mirrors SatMath.checkIsInView (sector box, then el >= mask(az)). Kept separate from
 * {@link workerCheckIsInView} (box only), which stays exported for callers that want no mask.
 */
export function workerCheckIsInViewMasked(sensor: DetailedSensor, rae: PassRae): boolean {
  if (!workerCheckIsInView(sensor, rae)) {
    return false;
  }

  if (rae.az === null || rae.el === null || typeof sensor.getMaskElevationAt !== 'function') {
    return true;
  }

  const maskEl = sensor.getMaskElevationAt(rae.az as Degrees);

  return maskEl === null || rae.el >= maskEl;
}
