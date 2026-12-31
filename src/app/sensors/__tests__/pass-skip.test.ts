import { sensors } from '@app/app/data/catalogs/sensors';
import { SensorMath } from '@app/app/sensors/sensor-math';
import { ServiceLocator } from '@app/engine/core/service-locator';
import type { DetailedSensor } from '@app/engine/sensors/DetailedSensor';
import { Sgp4 } from 'ootk';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/*
 * The pass list jumps ahead while a satellite cannot be in view. The same passes must come out as with every sample
 * checked, for a low orbit and for a very stretched one (its speed near perigee is what the jump has to respect).
 */
const T0 = Date.UTC(2026, 9, 27, 12);
const ORBITS = {
  low: '2 90001  87.0000 200.0000 0005000  90.0000   0.0000 13.50000000    10',
  stretched: '2 90001  63.4000 200.0000 7200000 270.0000   0.0000  2.00600000    10',
};

const realJump = SensorMath.secondsUntilPossibleView;
const jump = { on: true, seconds: 0 };

describe('jump ahead in the pass list', () => {
  beforeEach(() => {
    vi.spyOn(SensorMath, 'secondsUntilPossibleView').mockImplementation((...args) => {
      const seconds = jump.on ? realJump(...args) : 0;

      jump.seconds += seconds;

      return seconds;
    });
    vi.spyOn(ServiceLocator, 'getSensorManager').mockReturnValue({ verifySensors: (s: DetailedSensor[]) => s } as never);
    vi.spyOn(ServiceLocator, 'getTimeManager').mockReturnValue({ getOffsetTimeObj: (ms: number) => new Date(T0 + ms) } as never);
  });
  afterEach(() => vi.restoreAllMocks());

  it.each(Object.entries(ORBITS))('finds the same passes as a full search, %s orbit', (_name, line2) => {
    const satrec = Sgp4.createSatrec('1 90001U 26001A   26300.50000000  .00000000  00000-0  00000-0 0  9990', line2);
    const search = (sensor: DetailedSensor) => SensorMath.nextNpasses({ satrec } as never, [sensor], 0.5, 30, 100).map((time) => new Date(time).getTime());
    jump.seconds = 0;
    let passes = 0;
    let rows = 0;

    // Every fourth sensor covers each kind of site and keeps the test short
    for (const sensor of Object.values(sensors).filter((_s, i) => i % 4 === 0)) {
      jump.on = true;
      const jumped = search(sensor);

      jump.on = false;
      const full = search(sensor);

      expect(jumped, sensor.objName).toEqual(full);
      expect(full.every(Number.isFinite)).toBe(true);
      passes += full.length;
      rows++;
    }
    expect(jump.seconds, 'time jumped over').toBeGreaterThan(3600);
    expect(rows).toBeGreaterThan(20);
    expect(passes).toBeGreaterThan(20);
  });
});
