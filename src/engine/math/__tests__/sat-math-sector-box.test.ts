import { SatMath } from '@app/engine/math/sat-math';
import type { DetailedSensor } from '@app/engine/sensors/DetailedSensor';
import type { Degrees, Kilometers } from '@ootk/src/main';

/** A sensor with a primary face (az 10..50, el 5..80, rng 100..2000) and an optional second face. */
const makeSensor = (over: Record<string, unknown> = {}): DetailedSensor =>
  ({
    minAz: 10,
    maxAz: 50,
    minEl: 5,
    maxEl: 80,
    minRng: 100,
    maxRng: 2000,
    ...over,
  }) as unknown as DetailedSensor;

const SECOND = { minAz2: 200, maxAz2: 260, minEl2: 10, maxEl2: 60, minRng2: 500, maxRng2: 3000 };

const inView = (sensor: DetailedSensor, az: number, el: number, rng: number): boolean =>
  SatMath.checkIsInView(sensor, { az: az as Degrees, el: el as Degrees, rng: rng as Kilometers });

describe('SatMath.checkIsInView sector box', () => {
  it('accepts a point inside the primary face, including every boundary', () => {
    const s = makeSensor();

    expect(inView(s, 30, 40, 1000)).toBe(true);
    expect(inView(s, 10, 40, 1000)).toBe(true);
    expect(inView(s, 50, 40, 1000)).toBe(true);
    expect(inView(s, 30, 5, 1000)).toBe(true);
    expect(inView(s, 30, 80, 1000)).toBe(true);
    expect(inView(s, 30, 40, 100)).toBe(true);
    expect(inView(s, 30, 40, 2000)).toBe(true);
  });

  it('rejects a point just outside each primary-face limit when there is no second face', () => {
    const s = makeSensor();

    expect(inView(s, 9.9, 40, 1000)).toBe(false);
    expect(inView(s, 50.1, 40, 1000)).toBe(false);
    expect(inView(s, 30, 4.9, 1000)).toBe(false);
    expect(inView(s, 30, 80.1, 1000)).toBe(false);
    expect(inView(s, 30, 40, 99.9)).toBe(false);
    expect(inView(s, 30, 40, 2000.1)).toBe(false);
  });

  it('treats a primary window with min above max as running through north', () => {
    const s = makeSensor({ minAz: 330, maxAz: 30 });

    expect(inView(s, 340, 40, 1000)).toBe(true);
    expect(inView(s, 359, 40, 1000)).toBe(true);
    expect(inView(s, 0, 40, 1000)).toBe(true);
    expect(inView(s, 20, 40, 1000)).toBe(true);
    expect(inView(s, 30, 40, 1000)).toBe(true);
    expect(inView(s, 330, 40, 1000)).toBe(true);
    expect(inView(s, 180, 40, 1000)).toBe(false);
    expect(inView(s, 31, 40, 1000)).toBe(false);
    expect(inView(s, 329, 40, 1000)).toBe(false);
  });

  it('accepts a point inside the second face and rejects it just outside each second-face limit', () => {
    const s = makeSensor(SECOND);

    expect(inView(s, 230, 30, 1500)).toBe(true);
    expect(inView(s, 200, 10, 500)).toBe(true);
    expect(inView(s, 260, 60, 3000)).toBe(true);
    expect(inView(s, 199.9, 30, 1500)).toBe(false);
    expect(inView(s, 260.1, 30, 1500)).toBe(false);
    expect(inView(s, 230, 9.9, 1500)).toBe(false);
    expect(inView(s, 230, 60.1, 1500)).toBe(false);
    expect(inView(s, 230, 30, 499.9)).toBe(false);
    expect(inView(s, 230, 30, 3000.1)).toBe(false);
  });

  it('still accepts the primary face when a second face exists', () => {
    expect(inView(makeSensor(SECOND), 30, 40, 1000)).toBe(true);
  });

  it('treats a second window with min above max as running through north', () => {
    const s = makeSensor({ ...SECOND, minAz2: 340, maxAz2: 20 });

    expect(inView(s, 350, 30, 1500)).toBe(true);
    expect(inView(s, 5, 30, 1500)).toBe(true);
    expect(inView(s, 100, 30, 1500)).toBe(false);
  });

  it('rejects a point that fits the az window of one face and the el or range of the other', () => {
    const s = makeSensor(SECOND);

    // Primary azimuth with the second face's range floor
    expect(inView(s, 30, 40, 50)).toBe(false);
    // Second-face azimuth with an elevation only the primary face allows
    expect(inView(s, 230, 70, 1500)).toBe(false);
  });

  it('returns false when any coordinate is missing', () => {
    const s = makeSensor();

    expect(SatMath.checkIsInView(s, { az: null, el: 40 as Degrees, rng: 1000 as Kilometers })).toBe(false);
    expect(SatMath.checkIsInView(s, { az: 30 as Degrees, el: null, rng: 1000 as Kilometers })).toBe(false);
    expect(SatMath.checkIsInView(s, { az: 30 as Degrees, el: 40 as Degrees, rng: null })).toBe(false);
  });

  it('applies the horizon mask on top of the box when the sensor has one', () => {
    const s = makeSensor({ getMaskElevationAt: (az: number) => (az < 20 ? 30 : null) });

    expect(inView(s, 15, 25, 1000)).toBe(false);
    expect(inView(s, 15, 35, 1000)).toBe(true);
    // No mask value at this azimuth
    expect(inView(s, 30, 25, 1000)).toBe(true);
  });
});
