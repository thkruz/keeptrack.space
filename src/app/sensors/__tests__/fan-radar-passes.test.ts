import { BestPassDeps, findPassesForSat } from '@app/app/analysis/best-pass-calculator';
import { sensors } from '@app/app/data/catalogs/sensors';
import { SensorMath } from '@app/app/sensors/sensor-math';
import { ServiceLocator } from '@app/engine/core/service-locator';
import type { DetailedSensor } from '@app/engine/sensors/DetailedSensor';
import { workerCheckIsInViewMasked, workerGetRae } from '@app/webworker/shared/pass-worker-helpers';
import { Degrees, Kilometers, Sgp4 } from 'ootk';
import { vi } from 'vitest';

/*
 * A radar with thin fans sees one overflight as short separate contacts, minutes apart. The reference is a plain
 * sample of every 2 seconds: each run of in-view samples is one contact.
 */
const T0 = Date.UTC(2026, 9, 27, 12, 0, 0);
const STEP = 2;
const DAYS = 1;
// Near-polar orbit at about 1000 km
const satrec = Sgp4.createSatrec('1 90001U 26001A   26300.50000000  .00000000  00000-0  00000-0 0  9990', '2 90001  87.0000 200.0000 0005000  90.0000   0.0000 13.50000000    10');

type Contact = { start: number; samples: number };

const contactsOf = (sensor: DetailedSensor): Contact[] => {
  const contacts: Contact[] = [];
  let wasIn = false;

  for (let t = 0; t < DAYS * 86400; t += STEP) {
    const { az, el, rng } = workerGetRae(new Date(T0 + t * 1000), satrec, sensor) as { az: Degrees; el: Degrees; rng: Kilometers };
    const isIn = sensor.isRaeInFov(az, el, rng);

    if (isIn && !wasIn) {
      contacts.push({ start: t, samples: 0 });
    }
    if (isIn) {
      contacts[contacts.length - 1].samples++;
    }
    wasIn = isIn;
  }

  return contacts;
};

const deps: BestPassDeps = {
  baseTimeMs: T0,
  getRae: workerGetRae,
  checkIsInView: workerCheckIsInViewMasked,
  sunEciKm: () => ({ x: 0 as Kilometers, y: 0 as Kilometers, z: 0 as Kilometers }),
};

describe('contacts with the fan radars', () => {
  const fans = (Object.entries(sensors) as [string, DetailedSensor][]).filter(([, s]) => s.fovParams);
  const reference = new Map(fans.map(([name, sensor]) => [name, contactsOf(sensor)]));

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('includes overflights with a second contact within 20 minutes', () => {
    const second = [...reference.values()].flatMap((list) => list.filter((c, i) => i > 0 && c.start - list[i - 1].start < 1200));

    expect(fans.length).toBeGreaterThan(5);
    expect(second.length).toBeGreaterThanOrEqual(3);
  });

  it.each(fans)('the next pass list has every contact (%s)', (name, sensor) => {
    vi.spyOn(ServiceLocator, 'getSensorManager').mockReturnValue({ verifySensors: (s: DetailedSensor[]) => s } as never);
    vi.spyOn(ServiceLocator, 'getTimeManager').mockReturnValue({ getOffsetTimeObj: (ms: number) => new Date(T0 + ms) } as never);
    const listed = SensorMath.nextNpasses({ satrec } as never, [sensor], DAYS, STEP, 500).map((d) => (d.getTime() - T0) / 1000);
    const expected = reference.get(name) as Contact[];

    expect(listed).toHaveLength(expected.length);
    // The list refines each rise to within the step before the first in-view sample
    listed.forEach((t, i) => {
      expect(Math.abs(t - expected[i].start)).toBeLessThanOrEqual(STEP);
    });
  });

  it.each(fans)('Best Pass has every contact longer than one sample (%s)', (name, sensor) => {
    const { passes } = findPassesForSat('90001', satrec, sensor, { lengthDays: DAYS, intervalSec: STEP, maxResults: 500 }, deps);
    const listed = passes.map((p) => ((p.START_DTG as number) - T0) / 1000);
    const expected = (reference.get(name) as Contact[]).filter((c) => c.samples > 1 && c.start > 0);

    expect(listed).toHaveLength(expected.length);
    listed.forEach((t, i) => {
      expect(Math.abs(t - expected[i].start)).toBeLessThanOrEqual(STEP);
    });
  });
});
