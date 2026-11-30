import { findRpoPairs, RpoSearchParams } from '@app/plugins/proximity-ops/proximity-ops-core';
import { Satellite, TleLine1, TleLine2 } from '@ootk/src/main';

const PARENT_TLE1 = '1 25544U 98067A   08264.51782528 -.00002182  00000-0 -11606-4 0  2927';
const PARENT_TLE2 = '2 25544  51.6416 247.4627 0006703 130.5360 325.0288 15.72125391563537';
const EPOCH_MS = Date.UTC(2008, 8, 20, 12, 25, 40, 104);

const params: RpoSearchParams = {
  maxDis: 100,
  maxVel: 100,
  durationSec: 600,
  baseTimeMs: EPOCH_MS,
  stepSeconds: 60,
  refineToleranceMs: 500,
};

/** Orbit-gate stand-in: only the fields the all-vs-all pre-filter reads. */
const gateSat = (id: number, perigee: number, apogee: number, inclination: number): Satellite => ({ id, perigee, apogee, inclination }) as unknown as Satellite;

describe('findRpoPairs all-vs-all screening', () => {
  const baseDate = new Date(EPOCH_MS);

  it('records a pair it rejects on the apogee/perigee gap and reports nothing', () => {
    const low = gateSat(1, 400, 420, 51.6);
    const high = gateSat(2, 36000, 36100, 51.6);
    const satPairs: number[][] = [];

    expect(findRpoPairs([low, high], params, baseDate, true, satPairs)).toEqual([]);
    expect(satPairs).toEqual([[1, 2]]);
  });

  it('rejects the pair when the gap is the other way round (primary above secondary)', () => {
    const high = gateSat(1, 36000, 36100, 51.6);
    const low = gateSat(2, 400, 420, 51.6);
    const satPairs: number[][] = [];

    expect(findRpoPairs([high, low], params, baseDate, true, satPairs)).toEqual([]);
    expect(satPairs).toEqual([[1, 2]]);
  });

  it('rejects the pair when the inclinations differ by one degree or more', () => {
    const a = gateSat(1, 400, 420, 51.6);
    const b = gateSat(2, 400, 420, 52.6);
    const satPairs: number[][] = [];

    expect(findRpoPairs([a, b], params, baseDate, true, satPairs)).toEqual([]);
    expect(satPairs).toEqual([[1, 2]]);
  });

  it('rejects the pair when an inclination is NaN (a missing value must not pass the gate)', () => {
    const a = gateSat(1, 400, 420, Number.NaN);
    const b = gateSat(2, 400, 420, 51.6);
    const satPairs: number[][] = [];

    expect(findRpoPairs([a, b], params, baseDate, true, satPairs)).toEqual([]);
    expect(satPairs).toEqual([[1, 2]]);
  });

  it('skips a pair already recorded in either order without recording it again', () => {
    const a = gateSat(1, 400, 420, 51.6);
    const b = gateSat(2, 400, 420, 51.6);
    const forward: number[][] = [[1, 2]];
    const reversed: number[][] = [[2, 1]];

    expect(findRpoPairs([a, b], params, baseDate, true, forward)).toEqual([]);
    expect(findRpoPairs([a, b], params, baseDate, true, reversed)).toEqual([]);
    expect(forward).toEqual([[1, 2]]);
    expect(reversed).toEqual([[2, 1]]);
  });

  it('screens a pair that passes the gates and reports it with the two catalog numbers', () => {
    const first = new Satellite({ id: 3, name: 'ISS A', tle1: PARENT_TLE1 as TleLine1, tle2: PARENT_TLE2 as TleLine2 });
    const second = new Satellite({ id: 4, name: 'ISS B', tle1: PARENT_TLE1 as TleLine1, tle2: PARENT_TLE2 as TleLine2 });
    const satPairs: number[][] = [];
    const events = findRpoPairs([first, second], { ...params, maxDis: 1e6, maxVel: 1e6 }, baseDate, true, satPairs);

    expect(satPairs).toEqual([[3, 4]]);
    expect(events).toHaveLength(1);
    expect(events[0].sat1Id).toBe(3);
    expect(events[0].sat2Id).toBe(4);
    expect(events[0].pc).toBeNull();
  });

  it('screens only the first satellite against the rest when not all-vs-all, reporting progress', () => {
    const first = new Satellite({ id: 3, name: 'ISS A', tle1: PARENT_TLE1 as TleLine1, tle2: PARENT_TLE2 as TleLine2 });
    const second = new Satellite({ id: 4, name: 'ISS B', tle1: PARENT_TLE1 as TleLine1, tle2: PARENT_TLE2 as TleLine2 });
    const progress: [number, number][] = [];
    const events = findRpoPairs([first, second], { ...params, maxDis: 1e6, maxVel: 1e6 }, baseDate, false, undefined, (done, total) => progress.push([done, total]));

    expect(events).toHaveLength(1);
    expect(progress).toEqual([[1, 1]]);
  });
});
