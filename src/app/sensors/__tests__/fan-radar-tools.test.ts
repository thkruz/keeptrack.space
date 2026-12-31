import { sensors } from '@app/app/data/catalogs/sensors';
import { SensorMath, TearrType } from '@app/app/sensors/sensor-math';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { SatMath } from '@app/engine/math/sat-math';
import type { DetailedSensor } from '@app/engine/sensors/DetailedSensor';
import { LookAnglesPlugin } from '@app/plugins/sensor/look-angles-plugin';
import { MultiSensorLookAnglesPlugin } from '@app/plugins/sensor/multi-sensor-look-angles-plugin';
import { SatelliteTimeline } from '@app/plugins/timeline-satellite/satellite-timeline';
import { SensorTimeline } from '@app/plugins/timeline-sensor/sensor-timeline';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { type Degrees, type Kilometers, Satellite, type TleLine1, type TleLine2 } from 'ootk';
import { vi } from 'vitest';

/*
 * The tools that list or draw passes, over the thin fan radars at their ordinary 30 second interval, against a plain
 * search of every second. fan-radar-passes.test.ts does the same for the shared searches.
 */
const START = new Date('2026-10-27T12:00:00Z');
const DAY_S = 86400;
const INTERVAL = 30;
const TLE1 = '1 90001U 26001A   26300.50000000  .00000000  00000-0  00000-0 0  9990' as TleLine1;
const TLE2 = '2 90001  97.6000 310.0000 0010000  20.0000 100.0000 15.05000000    10' as TleLine2;
const fans = (Object.entries(sensors) as [string, DetailedSensor][]).filter(([, s]) => (s.fovParams?.minorHalfAngle ?? 90) < 10);
const makeSat = () => new Satellite({ id: 0, tle1: TLE1, tle2: TLE2 });

/** Seconds from the start at which each contact begins, and the last second it is in view. */
const contactsOf = (sensor: DetailedSensor, lengthSec = DAY_S): { start: number; end: number }[] => {
  const { satrec } = makeSat();
  const contacts: { start: number; end: number }[] = [];
  let wasIn = false;

  for (let t = 0; t < lengthSec; t++) {
    const rae = SatMath.getRae(new Date(START.getTime() + t * 1000), satrec, sensor) as { az: Degrees; el: Degrees; rng: Kilometers };
    const isIn = SatMath.checkIsInView(sensor, rae);

    if (isIn && !wasIn) {
      contacts.push({ start: t, end: t });
    } else if (isIn) {
      contacts[contacts.length - 1].end = t;
    }
    wasIn = isIn;
  }

  return contacts;
};

// biome-ignore lint/suspicious/noExplicitAny: the searches are private methods, called without building the menus
const call = (cls: unknown, method: string, self: object, ...args: unknown[]): any =>
  (cls as any).prototype[method].call(Object.assign(Object.create((cls as any).prototype), self), ...args);

describe('tools over the fan radars', () => {
  const reference = new Map<string, { start: number; end: number }[]>();
  const secondsOf = (d: Date | string) => (new Date(typeof d === 'string' ? `${d.replace(' ', 'T').replace('Z', '')}Z` : d).getTime() - START.getTime()) / 1000;

  beforeEach(() => {
    setupStandardEnvironment();
    vi.spyOn(ServiceLocator.getTimeManager(), 'getOffsetTimeObj').mockImplementation((ms: number) => new Date(START.getTime() + ms));
    fans.forEach(([name, sensor]) => {
      if (!reference.has(name)) {
        reference.set(name, contactsOf(sensor));
      }
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('has contacts shorter than the interval to find', () => {
    expect([...reference.values()].flat().filter((c) => c.end - c.start < INTERVAL).length).toBeGreaterThanOrEqual(5);
  });

  it.each(fans)('the satellite timeline (%s)', (name, sensor) => {
    const row = { passes: [] as { start: Date; end: Date }[] };

    call(SatelliteTimeline, 'findPasses_', { lengthOfLookAngles_: 24, angleCalculationInterval_: INTERVAL }, makeSat(), sensor, row);
    expect(row.passes.map((p) => secondsOf(p.start))).toEqual(reference.get(name)!.map((c) => c.start));
  });

  // No built-in fan radar gets a step that does not divide the window, but an interval typed by hand can be one
  it.each([7, 11, 13])('the satellite timeline keeps a pass that is in view when the window ends (interval %s s)', (interval) => {
    const windowSec = 6 * 3600;
    const sensor = sensors.CODSFS;
    const contact = contactsOf(sensor).find((c) => c.start > windowSec && c.end - c.start > 200)!;
    const base = START.getTime() + (contact.start + 100 - windowSec) * 1000; // The window ends 100 seconds into the contact
    const row = { passes: [] as { start: Date; end: Date }[] };

    expect(windowSec % interval).not.toBe(0);
    vi.spyOn(ServiceLocator.getTimeManager(), 'getOffsetTimeObj').mockImplementation((ms: number) => new Date(base + ms));
    call(SatelliteTimeline, 'findPasses_', { lengthOfLookAngles_: 6, angleCalculationInterval_: interval }, makeSat(), sensor, row);
    const last = row.passes[row.passes.length - 1];

    expect(Math.abs(secondsOf(last.start) - contact.start)).toBeLessThanOrEqual(interval);
    expect(contact.start + 100 - secondsOf(last.end)).toBeLessThanOrEqual(interval);
  });

  it.each([false, true].flatMap((detailed) => fans.map(([name, sensor]) => [name, detailed, sensor] as const)))(
    'the sensor timeline (%s, detailed plot %s)',
    (name, detailedPlot, sensor) => {
      const lists = [0, 1, 2, 3].map(() => ({ sensor, passes: [] as { start: Date; end: Date }[] }));
      const self = { angleCalculationInterval_: INTERVAL, useWeather: false, detailedPlot, customSites_: [] };

      call(SensorTimeline, 'scanSensorWindow_', self, sensor, makeSat(), START, new Date(START.getTime() + DAY_S * 1000), null, ...lists);
      expect(lists[1].passes.map((p) => secondsOf(p.start))).toEqual(reference.get(name)!.map((c) => c.start));
    }
  );

  it.each(fans)('Multi-Site Look Angles (%s)', (name, sensor) => {
    const sat = makeSat();
    const rows: { time: string }[] = [];
    const options = { isOemSat: false, satrec: sat.satrec, maxSeconds: DAY_S, orbitalPeriod: sat.period, isHighOrbit: false };

    call(MultiSensorLookAnglesPlugin, 'scanSensor_', { angleCalculationInterval_: INTERVAL }, sat, sensor, options, rows);
    expect(rows.map((r) => secondsOf(r.time))).toEqual(reference.get(name)!.map((c) => c.start));
  });

  it.each(fans)('Look Angles lists every contact at the chosen interval (%s)', (name, sensor) => {
    const rows: { time: string }[] = call(LookAnglesPlugin, 'getLooksForSensor_', { isRiseSetOnly_: false }, makeSat(), sensor, false, DAY_S, INTERVAL);
    const times = rows.map((r) => secondsOf(r.time));
    const starts = times.filter((t, i) => i === 0 || t - times[i - 1] > 2);

    expect(starts).toEqual(reference.get(name)!.map((c) => c.start));
  });

  it.each(fans)('Look Angles lists the rise and set of every contact without testing every second of the day (%s)', (name, sensor) => {
    const sampled = vi.spyOn(SensorMath, 'getTearData');
    const rows: { time: string; type: TearrType }[] = call(
      LookAnglesPlugin,
      'getLooksForSensor_',
      { isRiseSetOnly_: true, addInProgressRow_: () => {} },
      makeSat(),
      sensor,
      false,
      DAY_S,
      1
    );
    const timesOf = (type: TearrType) => rows.filter((r) => r.type === type).map((r) => secondsOf(r.time));

    expect(timesOf(TearrType.RISE)).toEqual(reference.get(name)!.map((c) => c.start));
    expect(timesOf(TearrType.SET)).toEqual(reference.get(name)!.map((c) => c.end));
    expect(sampled.mock.calls.length).toBeLessThan(DAY_S / 10);
  });

  it.each(fans)('the field of view prediction has the first contact, watched or not (%s)', async (name, sensor) => {
    const posted: { typ?: number; minutesToEntry?: Float32Array }[] = [];
    const postMessageWas = globalThis.postMessage;

    globalThis.postMessage = ((payload: object) => posted.push(payload)) as never;
    await import('@app/webworker/fovPredictionWorker');
    const { onmessage } = globalThis as unknown as { onmessage: (m: { data: unknown }) => void };
    const tle = { tle1: TLE1, tle2: TLE2, active: true };

    onmessage({
      data: { typ: 0, catalogJson: JSON.stringify([tle, tle]), sensors: [sensor], priorityIndices: [0], simTimeMs: START.getTime(), maxLookaheadMin: 1440, sweepStepMin: 1 },
    });
    await vi.runAllTimersAsync();
    globalThis.postMessage = postMessageWas;
    const minutes = posted.find((m) => m.typ === 0)?.minutesToEntry as Float32Array;
    const first = reference.get(name)![0];

    expect(minutes).toHaveLength(2);
    minutes.forEach((m) => {
      if (first) {
        expect(Math.abs(m * 60 - first.start)).toBeLessThanOrEqual(1);
      } else {
        expect(m).toBe(Infinity);
      }
    });
  });
});
