import { vi } from 'vitest';

// const-enum values (erased at compile time)
const IN = { INIT: 0, UPDATE_TIME: 1, CANCEL: 2 } as const;
const OUT = { FULL_SWEEP_COMPLETE: 0, INCREMENTAL_UPDATE: 1, PROGRESS: 2, PRIORITY_SWEEP_COMPLETE: 3 } as const;

const TLE1 = '1 25544U 98067A   08264.51782528 -.00002182  00000-0 -11606-4 0  2927';
const TLE2 = '2 25544  51.6416 247.4627 0006703 130.5360 325.0288 15.72125391563537';

let posted: { typ?: number; minutesToEntry?: Float32Array }[] = [];

const loadWorker = async () => {
  await import('@app/webworker/fovPredictionWorker');
};

const dispatch = (data: Record<string, unknown>) => {
  (globalThis.onmessage as (m: { data: unknown }) => void)({ data });
};

describe('fovPredictionWorker', () => {
  beforeEach(() => {
    posted = [];
    globalThis.postMessage = vi.fn((payload: { typ?: number }) => {
      posted.push(payload);
    }) as unknown as typeof globalThis.postMessage;
  });

  it('posts "ready" on load and installs an onmessage handler', async () => {
    await loadWorker();

    expect(posted).toContainEqual('ready');
    expect(typeof globalThis.onmessage).toBe('function');
  });

  it('runs a full sweep on INIT and posts FULL_SWEEP_COMPLETE with minutesToEntry', async () => {
    await loadWorker();
    posted = [];

    dispatch({
      typ: IN.INIT,
      catalogJson: JSON.stringify([{ tle1: TLE1, tle2: TLE2, active: true }]),
      sensors: [],
      simTimeMs: Date.UTC(2008, 8, 20, 0, 0, 0),
      maxLookaheadMin: 120,
      sweepStepMin: 5,
    });

    // fullSweep yields via setTimeout(0) between batches — drive it to completion.
    await vi.runAllTimersAsync();

    const complete = posted.find((p) => p.typ === OUT.FULL_SWEEP_COMPLETE);

    expect(complete).toBeDefined();
    expect(complete!.minutesToEntry).toBeInstanceOf(Float32Array);
    expect(complete!.minutesToEntry!.length).toBe(1);
  });

  it('emits progressive INCREMENTAL_UPDATE snapshots during a multi-batch sweep', async () => {
    await loadWorker();
    posted = [];

    // > 16 batches (BATCH_SIZE 200) so at least one partial snapshot is emitted
    // before the final FULL_SWEEP_COMPLETE.
    const big = JSON.stringify(Array.from({ length: 3400 }, () => ({ tle1: TLE1, tle2: TLE2, active: true })));

    dispatch({
      typ: IN.INIT,
      catalogJson: big,
      sensors: [],
      simTimeMs: Date.UTC(2008, 8, 20, 0, 0, 0),
      maxLookaheadMin: 120,
      sweepStepMin: 30,
    });

    await vi.runAllTimersAsync();

    const partials = posted.filter((p) => p.typ === OUT.INCREMENTAL_UPDATE);
    const complete = posted.find((p) => p.typ === OUT.FULL_SWEEP_COMPLETE);

    expect(partials.length).toBeGreaterThan(0);
    expect(partials[0].minutesToEntry).toBeInstanceOf(Float32Array);
    expect(complete).toBeDefined();
    expect(complete!.minutesToEntry!.length).toBe(3400);
  });

  it('handles UPDATE_TIME and CANCEL without throwing', async () => {
    await loadWorker();

    expect(() => dispatch({ typ: IN.UPDATE_TIME, simTimeMs: Date.UTC(2008, 8, 20, 0, 30, 0) })).not.toThrow();
    expect(() => dispatch({ typ: IN.CANCEL })).not.toThrow();
  });
});

describe('fovPredictionWorker FOV detection and priority sweep', () => {
  const T0 = Date.UTC(2008, 8, 20, 12, 0, 0);
  const allSky = {
    objName: 'ALLSKY',
    lat: 10,
    lon: 20,
    alt: 0,
    type: 'Phased Array Radar',
    minAz: 0,
    maxAz: 360,
    minEl: -90,
    maxEl: 90,
    minRng: 0,
    maxRng: 1e7,
  };
  const tinyFov = { ...allSky, objName: 'TINY', minEl: 89, maxEl: 90, minRng: 0, maxRng: 1 };

  beforeEach(() => {
    posted = [];
    globalThis.postMessage = vi.fn((payload: { typ?: number }) => {
      posted.push(payload);
    }) as unknown as typeof globalThis.postMessage;
  });

  const init = async (extra: Record<string, unknown>) => {
    await loadWorker();
    posted = [];
    dispatch({
      typ: IN.INIT,
      catalogJson: JSON.stringify([{ tle1: TLE1, tle2: TLE2, active: true }, { tle1: TLE1, tle2: TLE2, active: true }, { active: true }]),
      simTimeMs: T0,
      maxLookaheadMin: 10,
      sweepStepMin: 5,
      ...extra,
    });
  };

  it('finds an entry at minute 0 for a sensor whose FOV covers the sky and reports a window-end exit', async () => {
    await init({ sensors: [allSky] });
    await vi.runAllTimersAsync();

    const complete = posted.find((p) => p.typ === OUT.FULL_SWEEP_COMPLETE)!;

    expect(Array.from(complete.minutesToEntry!.slice(0, 2))).toEqual([0, 0]);
    expect(complete.minutesToEntry![2]).toBe(Infinity);
  });

  it('reports no entry when no sensor FOV contains the satellite', async () => {
    await init({ sensors: [tinyFov, null] });
    await vi.runAllTimersAsync();

    const complete = posted.find((p) => p.typ === OUT.FULL_SWEEP_COMPLETE)!;

    expect(Array.from(complete.minutesToEntry!)).toEqual([Infinity, Infinity, Infinity]);
  });

  it('posts a PRIORITY_SWEEP_COMPLETE with fine-swept watchlist entries, ignoring out-of-range indices', async () => {
    await init({ sensors: [allSky], priorityIndices: [1, -1, 99] });
    await vi.runAllTimersAsync();

    const priority = posted.find((p) => p.typ === OUT.PRIORITY_SWEEP_COMPLETE)!;

    expect(priority).toBeDefined();
    expect(priority.minutesToEntry![1]).toBe(0);
    expect(priority.minutesToEntry![0]).toBe(Infinity);
    expect(posted.findIndex((p) => p.typ === OUT.PRIORITY_SWEEP_COMPLETE)).toBeLessThan(posted.findIndex((p) => p.typ === OUT.FULL_SWEEP_COMPLETE));
  });

  it('skips the priority sweep message when there are no priority indices', async () => {
    await init({ sensors: [allSky] });
    await vi.runAllTimersAsync();

    expect(posted.some((p) => p.typ === OUT.PRIORITY_SWEEP_COMPLETE)).toBe(false);
  });

  it('stops without a priority message when cancelled before the sweep body runs', async () => {
    await init({ sensors: [allSky], priorityIndices: [0] });
    dispatch({ typ: IN.CANCEL });
    await vi.runAllTimersAsync();

    expect(posted.some((p) => p.typ === OUT.FULL_SWEEP_COMPLETE)).toBe(false);
  });
});
