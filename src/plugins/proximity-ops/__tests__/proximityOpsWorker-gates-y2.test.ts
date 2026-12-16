import { CatalogSource } from '@ootk/src/main';
import { vi } from 'vitest';

// const-enum values (erased at compile time)
const IN = { START: 0, CANCEL: 1 } as const;
const OUT = { PROGRESS: 0, COMPLETE: 1, ERROR: 2 } as const;

// Two LEO element sets in the same inclination/RAAN bin so surveyLeo_ screens a non-empty bin.
const TLE1_A = '1 25544U 98067A   24001.50000000  .00000000  00000-0  00000-0 0  9991';
const TLE2_A = '2 25544  51.6400  90.0000 0001000   0.0000   0.0000 15.50000000    01';
const TLE1_B = '1 25545U 98067B   24001.50000000  .00000000  00000-0  00000-0 0  9992';
const TLE2_B = '2 25545  51.6400  90.0000 0001000   0.0000   0.5000 15.50000000    02';

const proxSat = (id: number, sccNum: string, tle1: string, tle2: string) => ({
  id,
  sccNum,
  name: `LEO-${sccNum}`,
  tle1,
  tle2,
  source: CatalogSource.CELESTRAK,
  altId: '',
});

const message = (runId: number) => ({
  typ: IN.START,
  runId,
  mode: 'ava-leo',
  sats: [proxSat(1, '25544', TLE1_A, TLE2_A), proxSat(2, '25545', TLE1_B, TLE2_B)],
  params: {
    maxDis: 1000,
    maxVel: 10,
    durationSec: 600,
    baseTimeMs: Date.UTC(2024, 0, 1, 12, 0, 0),
    stepSeconds: 60,
    refineToleranceMs: 500,
  },
});

interface Posted {
  typ?: number;
  runId?: number;
  done?: number;
  total?: number;
  events?: unknown[];
}

let posted: Posted[] = [];

const handler = () => globalThis.onmessage as unknown as (m: { data: unknown }) => Promise<void>;

describe('proximityOpsWorker surveyLeo_ gates y2', () => {
  beforeEach(async () => {
    posted = [];
    globalThis.postMessage = vi.fn((payload: Posted) => {
      posted.push(payload);
    }) as unknown as typeof globalThis.postMessage;
    await import('@app/plugins/proximity-ops/proximityOpsWorker');
    posted = [];
  });

  it('screens the satellites sharing a plane bin and completes with an events array', async () => {
    const run = handler()({ data: message(21) });

    await vi.runAllTimersAsync();
    await run;

    const progress = posted.filter((p) => p.typ === OUT.PROGRESS && p.runId === 21);
    const complete = posted.find((p) => p.typ === OUT.COMPLETE && p.runId === 21);

    expect(progress.length).toBeGreaterThan(1);
    expect(progress.at(-1)).toMatchObject({ done: progress.at(-1)!.total });
    expect(complete).toBeDefined();
    expect(Array.isArray(complete!.events)).toBe(true);
  });

  it('stops walking inclination rows once CANCEL arrives', async () => {
    const run = handler()({ data: message(22) });

    handler()({ data: { typ: IN.CANCEL, runId: 22 } });

    await vi.runAllTimersAsync();
    await run;

    const progress = posted.filter((p) => p.typ === OUT.PROGRESS && p.runId === 22);

    expect(progress.length).toBeLessThan(2);
    expect(posted.find((p) => p.typ === OUT.COMPLETE && p.runId === 22)).toBeUndefined();
  });
});
