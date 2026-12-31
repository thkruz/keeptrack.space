import { BestPassDeps, findPassesForSat } from '@app/app/analysis/best-pass-calculator';
import { sensors } from '@app/app/data/catalogs/sensors';
import { SensorMath } from '@app/app/sensors/sensor-math';
import { ServiceLocator } from '@app/engine/core/service-locator';
import type { DetailedSensor } from '@app/engine/sensors/DetailedSensor';
import { workerCheckIsInViewMasked, workerGetRae } from '@app/webworker/shared/pass-worker-helpers';
import { Degrees, Kilometers, type SatelliteRecord, Sgp4 } from 'ootk';
import { vi } from 'vitest';

/*
 * A radar with thin fans sees one overflight as short separate contacts, minutes apart, each a few seconds long. The
 * reference is a plain sample of every second: each run of in-view samples is one contact. Every search has to find the
 * same contacts at its ordinary interval of 30 seconds.
 */
const T0 = Date.UTC(2026, 9, 27, 12, 0, 0);
const INTERVAL = 30;
const DAYS = 1;
const ORBITS = {
  'polar, 1,000 km': ['87.0000 200.0000 0005000  90.0000   0.0000 13.50000000    10', '90001'],
  'station, 400 km': ['51.6000  40.0000 0005000  90.0000   0.0000 15.50000000    10', '90002'],
  'sun-synchronous, 550 km': ['97.6000 310.0000 0010000  20.0000 100.0000 15.05000000    10', '90003'],
  'eccentric, 12 hours': ['63.4000 120.0000 7200000 270.0000  10.0000  2.00600000    10', '90004'],
};
const satrecs = Object.fromEntries(
  Object.entries(ORBITS).map(([name, [elements, id]]) => [name, Sgp4.createSatrec(`1 ${id}U 26001A   26300.50000000  .00000000  00000-0  00000-0 0  9990`, `2 ${id}  ${elements}`)])
);

type Contact = { start: number; end: number };

const contactsOf = (satrec: SatelliteRecord, sensor: DetailedSensor): Contact[] => {
  const contacts: Contact[] = [];
  let wasIn = false;

  for (let t = 0; t < DAYS * 86400; t++) {
    const { az, el, rng } = workerGetRae(new Date(T0 + t * 1000), satrec, sensor) as { az: Degrees; el: Degrees; rng: Kilometers };
    const isIn = sensor.isRaeInFov(az, el, rng);

    if (isIn && !wasIn) {
      contacts.push({ start: t, end: t });
    }
    if (isIn) {
      contacts[contacts.length - 1].end = t;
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

const fans = (Object.entries(sensors) as [string, DetailedSensor][]).filter(([, s]) => (s.fovParams?.minorHalfAngle ?? 90) < 10);

/** The times (s from T0) are the starts of the reference contacts, to within the second before each first sample. */
const expectStarts = (times: number[], expected: Contact[]) => {
  expect(times).toHaveLength(expected.length);
  times.forEach((t, i) => {
    expect(Math.abs(t - expected[i].start)).toBeLessThanOrEqual(1);
  });
};

describe.each(Object.entries(satrecs))('contacts with the fan radars (%s)', (_orbit, satrec) => {
  const reference = new Map(fans.map(([name, sensor]) => [name, contactsOf(satrec, sensor)]));
  const secondsOf = (d: Date) => (d.getTime() - T0) / 1000;

  beforeEach(() => {
    const time = { getOffsetTimeObj: (ms: number) => new Date(T0 + ms) };

    vi.spyOn(ServiceLocator, 'getSensorManager').mockReturnValue({ verifySensors: (s: DetailedSensor[]) => s } as never);
    vi.spyOn(ServiceLocator, 'getTimeManager').mockReturnValue(time as never);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('has contacts shorter than the interval to find', () => {
    const all = [...reference.values()].flat();

    expect(fans.length).toBeGreaterThan(5);
    expect(all.filter((c) => c.end - c.start < INTERVAL).length).toBeGreaterThanOrEqual(1);
  });

  it.each(fans)('the next pass list has every contact (%s)', (name, sensor) => {
    const listed = SensorMath.nextNpasses({ satrec } as never, [sensor], DAYS, INTERVAL, 500).map(secondsOf);

    expectStarts(listed, reference.get(name) as Contact[]);
  });

  it.each(fans)('the next pass is the first contact (%s)', (name, sensor) => {
    const first = (reference.get(name) as Contact[])[0];
    const text = SensorMath.nextpass({ satrec } as never, [sensor], DAYS, INTERVAL);

    if (first) {
      expect(Math.abs(secondsOf(new Date(`${text.replace(' ', 'T').replace('Z', '')}Z`)) - first.start)).toBeLessThanOrEqual(1);
    } else {
      expect(Number.isNaN(Date.parse(text))).toBe(true);
    }
  });

  it.each(fans)('Best Pass has every contact (%s)', (name, sensor) => {
    const { passes } = findPassesForSat('90001', satrec, sensor, { lengthDays: DAYS, intervalSec: INTERVAL, maxResults: 500 }, deps);
    const expected = (reference.get(name) as Contact[]).filter((c) => c.start > 0);

    expectStarts(
      passes.map((p) => ((p.START_DTG as number) - T0) / 1000),
      expected
    );
    // The peak belongs to this contact, however short it is
    passes.forEach((p) => {
      expect(Number(p.MAXIMUM_ELEVATION)).toBeGreaterThan(0);
      expect(p.TIME_IN_COVERAGE_SECONDS as number).toBeGreaterThan(0);
    });
  });

  it('the look angles are not computed every second', () => {
    let samples = 0;
    const counted: BestPassDeps = {
      ...deps,
      getRae: (...args) => {
        samples++;

        return workerGetRae(...args);
      },
    };

    fans.forEach(([, sensor]) => findPassesForSat('90001', satrec, sensor, { lengthDays: DAYS, intervalSec: INTERVAL, maxResults: 500 }, counted));
    // An ordinary search takes 2,880 samples a day for each sensor
    expect(samples / fans.length).toBeLessThan(2880);
  });
});
