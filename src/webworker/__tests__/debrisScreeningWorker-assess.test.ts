import { PropagationError, Tle } from '@ootk/src/main';
import { vi } from 'vitest';

const IN = { START_SCREENING: 0 } as const;
const OUT = { CHUNK: 1, COMPLETE: 2, ERROR: 3 } as const;

const checksum = (line: string): string => {
  let sum = 0;

  for (const ch of line.slice(0, 68)) {
    if (ch >= '0' && ch <= '9') {
      sum += parseInt(ch, 10);
    } else if (ch === '-') {
      sum += 1;
    }
  }

  return `${line.slice(0, 68)}${sum % 10}`;
};

const TLE1 = '1 25544U 98067A   08264.51782528 -.00002182  00000-0 -11606-4 0  2927';
const TLE2 = '2 25544  51.6416 247.4627 0006703 130.5360 325.0288 15.72125391563537';
// Same orbit, but 120 degrees of mean anomaly away: still in the coarse shell, far outside a 1 km box.
const FAR_TLE2 = checksum('2 25544  51.6416 247.4627 0006703 130.5360 085.0288 15.72125391563537');

// Distinct element set standing in for a decayed object; the test makes Tle.propagate throw for it.
const DECAYED_TLE2 = checksum('2 25544  51.6416 247.4627 0006703 130.5360 325.0288 15.72125392563537');

const T0 = Date.UTC(2008, 8, 20, 12, 0, 0);
const TEN_MIN = 10 * 60 * 1000;

interface Out {
  typ: number;
  results?: Array<{ secondaryId: string; missDistance: number; probabilityOfCollision: number | null; tcaMs: number }>;
  totalResults?: number;
}

let posted: Out[] = [];

const run = async (secondaries: Array<Record<string, unknown>>, box = 1) => {
  await import('@app/webworker/debrisScreeningWorker');
  posted = [];
  (globalThis.onmessage as (m: { data: unknown }) => void)({
    data: {
      typ: IN.START_SCREENING,
      runId: 1,
      primary: { tle1: TLE1, tle2: TLE2, name: 'PRIMARY', radius: 0.05 },
      secondaries,
      startTimeMs: T0,
      endTimeMs: T0 + TEN_MIN,
      searchStepSize: 60,
      uVal: box,
      vVal: box,
      wVal: box,
      batchSize: 10,
      covarianceConfidenceLevel: 1,
    },
  });

  return posted.filter((p) => p.typ === OUT.CHUNK).flatMap((p) => p.results ?? []);
};

const sec = (name: string, extra: Record<string, unknown> = {}) => ({ tle1: TLE1, tle2: TLE2, name, radius: 0.05, ...extra });

describe('debrisScreeningWorker assessCandidate_', () => {
  beforeEach(() => {
    globalThis.postMessage = vi.fn((payload: Out) => {
      posted.push(payload);
    }) as unknown as typeof globalThis.postMessage;
  });

  it('returns a result row for a co-located secondary inside the RIC box', async () => {
    const rows = await run([sec('TWIN')]);

    expect(rows).toHaveLength(1);
    expect(rows[0].secondaryId).toBe('TWIN');
    expect(rows[0].missDistance).toBeLessThan(1);
    expect(rows[0].tcaMs).toBeGreaterThanOrEqual(T0);
    expect(posted.find((p) => p.typ === OUT.COMPLETE)!.totalResults).toBe(1);
  });

  it('drops a secondary whose closest approach is outside the RIC box', async () => {
    const rows = await run([sec('FAR', { tle2: FAR_TLE2 })]);

    expect(rows).toEqual([]);
    expect(posted.find((p) => p.typ === OUT.COMPLETE)!.totalResults).toBe(0);
  });

  it('skips a secondary whose own window does not overlap the run window', async () => {
    const rows = await run([sec('LATE', { windowStartMs: T0 + 2 * TEN_MIN, windowEndMs: T0 + 3 * TEN_MIN })]);

    expect(rows).toEqual([]);
  });

  it('assesses an in-box secondary over its own window and keeps the row', async () => {
    const rows = await run([sec('OWNWIN', { windowStartMs: T0 + 60_000, windowEndMs: T0 + 5 * 60_000 })]);

    expect(rows).toHaveLength(1);
    expect(rows[0].secondaryId).toBe('OWNWIN');
    expect(rows[0].tcaMs).toBeGreaterThanOrEqual(T0 + 60_000 - 1000);
    expect(rows[0].tcaMs).toBeLessThanOrEqual(T0 + 5 * 60_000 + 1000);
  });

  it('skips the Pc pass for an out-of-box secondary with its own window', async () => {
    const rows = await run([sec('OWNFAR', { tle2: FAR_TLE2, windowStartMs: T0, windowEndMs: T0 + TEN_MIN })]);

    expect(rows).toEqual([]);
  });

  it('skips a decayed secondary (Tle.propagate throws PropagationError) without an error message', async () => {
    const original = Tle.prototype.propagate;
    const spy = vi.spyOn(Tle.prototype, 'propagate').mockImplementation(function (this: Tle, epoch) {
      if (this.line2 === DECAYED_TLE2) {
        throw new PropagationError('TLE propagation failed', epoch.toDateTime());
      }

      return original.call(this, epoch);
    });

    try {
      const rows = await run([sec('DECAYED', { tle2: DECAYED_TLE2 }), sec('TWIN')]);

      expect(rows.map((r) => r.secondaryId)).toEqual(['TWIN']);
      expect(spy).toHaveBeenCalled();
      expect(posted.some((p) => p.typ === OUT.ERROR)).toBe(false);
      expect(posted.find((p) => p.typ === OUT.COMPLETE)!.totalResults).toBe(1);
    } finally {
      spy.mockRestore();
    }
  });
});
