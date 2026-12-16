/**
 * TEARR (time, elevation, azimuth, range, plus the sub-satellite point) for one satellite from one sensor.
 *
 * The position and look-angle math is ootk's (`SpaceObject.lla` and `SpaceObject.rae`); the field-of-view test is the
 * app's own (`SatMath.checkIsInView`: the sensor's sector or cone, then its horizon mask), so the result agrees with the
 * readout the app shows for the selected sensor. Replaces the deprecated `SensorMath.getTearr` and `getTearData`.
 */
import type { TearrData } from '@app/app/sensors/sensor-math';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { SatMath } from '@app/engine/math/sat-math';
import type { DetailedSensor } from '@app/engine/sensors/DetailedSensor';
import type { SpaceObject } from '@ootk/src/main';

/**
 * Compute TEARR for `sat` as seen from `sensor` at `date` (default: the simulation clock, or now before the clock
 * exists). Pure: it reads no selection state and writes nothing.
 *
 * When the object cannot be propagated to `date` the look angles are `null`, `inView` is `false` and the
 * sub-satellite point is left out. Throws `TypeError` for a missing satellite or sensor and `RangeError` for an
 * invalid date.
 */
export function computeTearr(sat: SpaceObject, sensor: DetailedSensor, date?: Date): TearrData {
  if (!sat || typeof sat.rae !== 'function') {
    throw new TypeError('computeTearr: sat must be a space object');
  }
  if (!sensor || typeof sensor.llaAt !== 'function') {
    throw new TypeError('computeTearr: sensor must be a sensor');
  }
  const when = date ?? ServiceLocator.getTimeManager()?.simulationTimeObj ?? new Date();

  if (Number.isNaN(when.getTime())) {
    throw new RangeError('computeTearr: date is not a valid time');
  }

  const tearr: TearrData = { objName: sat.name, time: when.toISOString(), az: null, el: null, rng: null, inView: false };
  const lla = sat.lla(when);
  const rae = sat.rae(sensor, when);

  if (lla) {
    tearr.lat = lla.lat;
    tearr.lon = lla.lon;
    tearr.alt = lla.alt;
  }
  if (rae) {
    tearr.az = rae.az;
    tearr.el = rae.el;
    tearr.rng = rae.rng;
    tearr.inView = SatMath.checkIsInView(sensor, rae);
  }

  return tearr;
}
