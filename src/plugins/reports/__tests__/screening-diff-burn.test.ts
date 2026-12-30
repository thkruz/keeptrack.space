import { buildScreeningCompareState } from '@app/plugins/reports/conjunction-report-core';
import { diffScreeningRuns, isSameScreeningWindow, WindowedRun } from '@app/plugins/reports/screening-diff';

const HOUR = 3600_000;
const CLOCK = Date.UTC(2026, 9, 22, 0);
const BURN = CLOCK + 3 * HOUR;
const env = {
  analysisEpoch: new Date(CLOCK),
  wallClock: new Date(CLOCK),
  appVersion: 'test',
  covarianceConfidenceLevel: 1,
  primaryHardBodyRadiusKm: 0.01,
  secondaryHardBodyRadiusKm: 0.005,
};

const event = (secondaryId: string, tcaMs: number) => ({
  secondaryId,
  tcaMs,
  missDistance: 0.5,
  radialDistance: 0.1,
  intrackDistance: 0.1,
  crosstrackDistance: 0.1,
  relativeVelocity: 1,
  probabilityOfCollision: 1e-3,
});
const run = (primaryId: string, startTimeMs: number, rows: WindowedRun['rows'] = [], requestedStartTimeMs?: number): WindowedRun => ({
  primaryId,
  startTimeMs,
  requestedStartTimeMs,
  endTimeMs: startTimeMs + 24 * HOUR,
  rows,
});

describe('comparing a parent with a copy whose window moved to the burn', () => {
  it('matches runs screened from the same clock before the burn', () => {
    expect(isSameScreeningWindow(run('1', CLOCK), run('90000', BURN, [], CLOCK))).toBe(true);
  });

  it('matches a moved copy run with a parent screened from the burn time', () => {
    expect(isSameScreeningWindow(run('1', BURN), run('90000', BURN, [], CLOCK))).toBe(true);
  });

  it('does not match a different clock or a burn past the parent window', () => {
    expect(isSameScreeningWindow(run('1', CLOCK - HOUR), run('90000', BURN, [], CLOCK))).toBe(false);
    expect(isSameScreeningWindow(run('1', CLOCK), run('90000', CLOCK + 30 * HOUR, [], CLOCK))).toBe(false);
  });

  it('compares only the times both screened', () => {
    const parent = run('1', CLOCK, [event('before', CLOCK + HOUR), event('both', BURN + HOUR)]);
    const copy = run('90000', BURN, [event('both', BURN + HOUR), event('after', CLOCK + 25 * HOUR)], CLOCK);
    const diff = diffScreeningRuns(parent, copy);

    expect(diff.isWindowMismatch).toBe(false);
    expect(diff.entries.map((e) => [e.secondaryId, e.status])).toEqual([['both', 'unchanged']]);
  });

  it('names an object that may not be new, because the other run kept only its approach before the burn', () => {
    const diff = diffScreeningRuns(run('1', CLOCK, [event('5', CLOCK + HOUR)]), run('90000', BURN, [event('5', BURN + HOUR), event('6', BURN + HOUR)], CLOCK));

    expect(diff.entries.map((e) => [e.secondaryId, e.status])).toEqual([
      ['5', 'introduced'],
      ['6', 'introduced'],
    ]);
    expect(diff.uncertainSecondaryIds).toEqual(['5']);
    expect(buildScreeningCompareState({ diff, env }).notes.join(' ')).toContain('Check these objects: 5.');
  });

  it('names an object that may not be gone, because the copy kept only its approach after the shared time', () => {
    const diff = diffScreeningRuns(run('1', CLOCK, [event('5', BURN + HOUR)]), run('90000', BURN, [event('5', CLOCK + 25 * HOUR)], CLOCK));

    expect(diff.entries.map((e) => e.status)).toEqual(['removed']);
    expect(diff.uncertainSecondaryIds).toEqual(['5']);
  });

  it('says from when it compares, and only when a start was moved', () => {
    const moved = diffScreeningRuns(run('1', CLOCK), run('90000', BURN, [], CLOCK));
    const plain = diffScreeningRuns(run('1', BURN), run('90000', BURN));

    expect(moved.comparedFromIso).toBe('2026-10-22T03:00:00.000Z');
    expect(buildScreeningCompareState({ diff: moved, env }).notes.join(' ')).toContain('from 2026-10-22 03:00:00 UTC');
    expect(plain.comparedFromIso).toBeUndefined();
    expect(buildScreeningCompareState({ diff: plain, env }).notes.join(' ')).not.toContain('last burn');
  });
});
