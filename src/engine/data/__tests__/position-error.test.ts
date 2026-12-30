import { elementSetDay, positionErrorKm, positionErrorRank } from '@app/engine/data/position-error';
import { formatPositionErrorKm, getPositionError, setMeasuredPositionErrors } from '@app/engine/data/satellite-position-error';
import { Satellite } from '@ootk/src/main';
import { defaultSat } from '@test/environment/apiMocks';

const leo = (ageDays: number) => ({ ageDays, perigee: 500, apogee: 510, bstar: 1e-4, isPayload: false });

describe('positionErrorKm', () => {
  it('grows with the age of the orbit data, modeled and measured', () => {
    const ages = [0, 0.5, 1, 3, 7, 30];
    const modeled = ages.map((age) => positionErrorKm(leo(age)));
    const measured = ages.map((age) => positionErrorKm(leo(age), 0.4, 0.5));

    for (const values of [modeled, measured]) {
      expect(values.every((km) => Number.isFinite(km) && km > 0)).toBe(true);
      expect(values).toEqual([...values].sort((a, b) => a - b));
    }
  });

  it('is the measured value at the usual age of the data, and nears the model when the data is much older', () => {
    const distance = (age: number) => Math.abs(Math.log(positionErrorKm(leo(age), 3, 0.5) / positionErrorKm(leo(age))));

    expect(positionErrorKm(leo(0.5), 3, 0.5)).toBeCloseTo(3, 6);
    expect(distance(2)).toBeLessThan(distance(0.5));
    expect(distance(30)).toBeLessThan(distance(2));
  });

  it.each([
    [0, 0.5],
    [Number.NaN, 0.5],
    [2, 0],
    [2, undefined],
  ])('stays modeled for a measured value of %s with an interval of %s', (rss, interval) => {
    expect(positionErrorKm(leo(2), rss, interval)).toBe(positionErrorKm(leo(2)));
  });

  it('is not known without an age', () => {
    expect(positionErrorKm(leo(Number.NaN), 2, 0.5)).toBeNaN();
  });
});

describe('elementSetDay', () => {
  it('gives the age across a new year, a leap year and the change of century', () => {
    expect(elementSetDay(27, 1.5) - elementSetDay(26, 365.5)).toBeCloseTo(1, 9);
    expect(elementSetDay(25, 1) - elementSetDay(24, 366)).toBeCloseTo(1, 9);
    expect(elementSetDay(0, 1) - elementSetDay(99, 365)).toBeCloseTo(1, 9);
  });
});

describe('positionErrorRank', () => {
  it.each([
    [1, 9, 2],
    [1.01, 9, 1],
    [10, 9, 1],
    [10.1, 9, 0],
    [0.1, 7, 2],
    [0.1, 6, 1],
    [0.1, 0, 1],
    [50, 0, 0],
    [Number.NaN, 9, -1],
  ])('ranks %s km from a source with score %s as %s', (km, score, rank) => {
    expect(positionErrorRank(km, score)).toBe(rank);
  });
});

describe('getPositionError', () => {
  const sat = new Satellite({ ...defaultSat, id: 0 });
  const epoch = sat.toTle().epoch.toDateTime();
  const after = (days: number) => new Date(epoch.getTime() + days * 86_400_000);

  afterEach(() => setMeasuredPositionErrors(null));

  it('says whether the value was modeled or measured', () => {
    expect(getPositionError(sat, after(1))).toMatchObject({ basis: 'modeled', ageDays: expect.closeTo(1, 3) });
    setMeasuredPositionErrors((obj) => (obj === sat ? { rss: 4, intervalDays: 1 } : null));
    expect(getPositionError(sat, after(1))).toMatchObject({ basis: 'measured', km: expect.closeTo(4, 2) });
  });

  it('drops a band as the data ages', () => {
    const rank = (days: number) => ['low', 'medium', 'high'].indexOf(getPositionError(sat, after(days))!.band);

    expect(rank(60)).toBe(0);
    expect(rank(0.1)).toBeGreaterThan(rank(60));
  });

  it.each([undefined, '', '1 25544U'])('is null for an element set line of %s', (tle1) => {
    expect(getPositionError(Object.assign(new Satellite({ ...defaultSat, id: 0 }), { tle1 }), after(1))).toBeNull();
  });
});

describe('formatPositionErrorKm', () => {
  it.each([
    [0.4567, '0.46 km'],
    [0.0123, '0.012 km'],
    [3.14, '3.1 km'],
    [87.6, '88 km'],
    [6543, '6,500 km'],
  ])('writes %s as %s', (km, text) => {
    expect(formatPositionErrorKm(km)).toBe(text);
  });
});
