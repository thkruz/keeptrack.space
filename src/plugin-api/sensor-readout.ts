/**
 * The current TEARR readout: the look angles of the selected object from the primary sensor that the sensor info box
 * and the beam and range readouts show. Plugins that compute it for objects the app cannot propagate (missiles,
 * custom trajectories) publish it with {@link setCurrentTearr}; everyone reads it with {@link getCurrentTearr}.
 */
import type { TearrData } from '@app/app/sensors/sensor-math';
import { ServiceLocator } from '@app/engine/core/service-locator';

const isNumberOrNull_ = (value: unknown): boolean => value === null || value === undefined || typeof value === 'number';

/**
 * The current TEARR readout as a frozen copy, or `null` before the sensor manager exists. Values are whatever the
 * last publisher wrote: the app for satellites, a plugin for the objects it owns.
 */
export function getCurrentTearr(): Readonly<TearrData> | null {
  const sensorManager = ServiceLocator.getSensorManager();

  if (!sensorManager) {
    return null;
  }

  return Object.freeze({ ...sensorManager.currentTEARR });
}

/**
 * Publish `tearr` as the current readout (a copy is stored). Returns `false`, and stores nothing, before the sensor
 * manager exists. Throws `TypeError` when `tearr` is not an object, `time` is not a string, or `az`, `el` or `rng`
 * is neither a number nor `null`. No event is emitted: the readouts read the value on their next update.
 */
export function setCurrentTearr(tearr: TearrData): boolean {
  if (!tearr || typeof tearr !== 'object') {
    throw new TypeError('setCurrentTearr: tearr must be an object');
  }
  if (typeof tearr.time !== 'string') {
    throw new TypeError('setCurrentTearr: tearr.time must be a string');
  }
  if (!isNumberOrNull_(tearr.az) || !isNumberOrNull_(tearr.el) || !isNumberOrNull_(tearr.rng)) {
    throw new TypeError('setCurrentTearr: az, el and rng must be numbers or null');
  }
  const sensorManager = ServiceLocator.getSensorManager();

  if (!sensorManager) {
    return false;
  }
  sensorManager.currentTEARR = { ...tearr };

  return true;
}
