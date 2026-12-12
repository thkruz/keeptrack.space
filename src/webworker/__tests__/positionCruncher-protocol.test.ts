import { getWorkerState, isPropagationScheduled, onmessageProcessing, PositionCruncherIncomingMsg } from '@app/webworker/positionCruncher';
import { vi } from 'vitest';

// PosCruncherMsgType is a const enum (erased); use literal values.
const MSG = {
  OBJ_DATA: 0,
  OFFSET: 1,
  SAT_EDIT: 2,
  SAT_EDIT_BATCH: 9,
  PAUSE: 10,
} as const;

const TLE1 = '1 25544U 98067A   08264.51782528 -.00002182  00000-0 -11606-4 0  2927';
const TLE2 = '2 25544  51.6416 247.4627 0006703 130.5360 325.0288 15.72125391563537';
// Same orbit with a different mean anomaly: propagates to a clearly different position.
const TLE2_MOVED = '2 25544  51.6416 247.4627 0006703 130.5360 125.0288 15.72125391563537';

type Posted = { satPos?: Float32Array; seqNum?: number; badObjectId?: number };

const send = (data: Record<string, unknown>) => onmessageProcessing({ data } as unknown as PositionCruncherIncomingMsg);
const catalog = (seqNum?: number, tle2 = TLE2) => ({
  typ: MSG.OBJ_DATA,
  dat: JSON.stringify([{ tle1: TLE1, tle2, active: true }]),
  fieldOfViewSetLength: 0,
  seqNum,
});

/**
 * Race scenarios from the catalog-swap retrospective, replayed on the worker side with fake timers and
 * hand-ordered messages (no real timing).
 */
describe('positionCruncher protocol (catalog swap races)', () => {
  const wallClock = Date.UTC(2008, 8, 20, 12, 0, 0);
  let posted: Posted[] = [];

  /** Freezes time (propRate 0) and runs the one immediate cycle that follows, returning its first position. */
  const cycleAtFixedTime = (): Float32Array => {
    posted = [];
    send({ typ: MSG.OFFSET, staticOffset: 0, dynamicOffsetEpoch: wallClock, propRate: 0 });
    vi.advanceTimersByTime(1);

    return posted.at(-1)!.satPos!;
  };

  beforeAll(() => {
    vi.useFakeTimers({ now: wallClock });
    globalThis.postMessage = vi.fn((payload: Posted) => {
      posted.push(payload);
    }) as unknown as typeof globalThis.postMessage;
  });

  beforeEach(() => {
    posted = [];
  });

  afterAll(() => {
    send({ typ: MSG.PAUSE, isPaused: false });
    vi.clearAllTimers();
    vi.useRealTimers();
  });

  it('reports an explicit lifecycle state: AWAITING_CATALOG, RUNNING, PAUSED, RUNNING', () => {
    // Module state is shared across the file, so this test must run first. A fresh worker has no catalog.
    expect(getWorkerState()).toBe('AWAITING_CATALOG');
    expect(isPropagationScheduled()).toBe(false);

    send(catalog(1));
    expect(getWorkerState()).toBe('RUNNING');

    send({ typ: MSG.PAUSE, isPaused: true });
    expect(getWorkerState()).toBe('PAUSED');

    send({ typ: MSG.PAUSE, isPaused: false });
    expect(getWorkerState()).toBe('RUNNING');
  });

  it('posts the new catalog synchronously on a swap instead of waiting for the pending timer', () => {
    send(catalog(2));
    posted = [];

    send(catalog(3));

    expect(posted).toHaveLength(1);
    expect(posted[0].seqNum).toBe(3);
    // Exactly one loop survives: a single cycle per interval afterwards.
    vi.advanceTimersByTime(1000);
    expect(posted).toHaveLength(2);
    expect(posted.every((p) => p.seqNum === 3)).toBe(true);
  });

  it('echoes the catalog seqNum on every cycle so the main thread can drop stale output', () => {
    send(catalog(4));
    posted = [];
    vi.advanceTimersByTime(3000);

    expect(posted.length).toBeGreaterThan(0);
    expect(posted.every((p) => p.seqNum === 4)).toBe(true);
  });

  it('drops an OBJ_DATA that arrives out of order (older than the loaded catalog)', () => {
    send(catalog(6));
    const before = cycleAtFixedTime().slice();

    posted = [];
    send(catalog(5, TLE2_MOVED));

    expect(posted).toHaveLength(0);
    expect(cycleAtFixedTime()).toEqual(before);
    expect(posted.every((p) => p.seqNum === 6)).toBe(true);
  });

  it('accepts a repeated OBJ_DATA with the same seqNum and one without a seqNum', () => {
    send(catalog(7));
    posted = [];
    send(catalog(7));
    send(catalog(undefined));

    expect(posted).toHaveLength(2);
  });

  it('drops a SAT_EDIT tagged for a previous catalog, and applies a current one', () => {
    send(catalog(9));
    const original = cycleAtFixedTime().slice();

    // In-flight edit made against catalog 8 arrives after catalog 9 loaded.
    send({ typ: MSG.SAT_EDIT, id: 0, tle1: TLE1, tle2: TLE2_MOVED, active: true, seqNum: 8 });
    expect(cycleAtFixedTime()).toEqual(original);

    send({ typ: MSG.SAT_EDIT, id: 0, tle1: TLE1, tle2: TLE2_MOVED, active: true, seqNum: 9 });
    expect(cycleAtFixedTime()).not.toEqual(original);
  });

  it('drops a stale SAT_EDIT_BATCH but applies an untagged one', () => {
    send(catalog(11));
    const original = cycleAtFixedTime().slice();

    send({ typ: MSG.SAT_EDIT_BATCH, ids: [0], tle1s: [TLE1], tle2s: [TLE2_MOVED], seqNum: 10 });
    expect(cycleAtFixedTime()).toEqual(original);

    send({ typ: MSG.SAT_EDIT_BATCH, ids: [0], tle1s: [TLE1], tle2s: [TLE2_MOVED] });
    expect(cycleAtFixedTime()).not.toEqual(original);
  });

  it('applies a SAT_EDIT before any catalog arrives to nothing (no object to edit) without throwing', () => {
    // Edits aimed at ids outside the current catalog are discarded by the bounds guard.
    expect(() => send({ typ: MSG.SAT_EDIT, id: 5000, tle1: TLE1, tle2: TLE2_MOVED, active: true, seqNum: 11 })).not.toThrow();
  });

  it('a swap while paused posts the new catalog once and stays parked', () => {
    send(catalog(12));
    send({ typ: MSG.PAUSE, isPaused: true });
    posted = [];

    send(catalog(13));

    expect(posted).toHaveLength(1);
    expect(posted[0].seqNum).toBe(13);
    expect(getWorkerState()).toBe('PAUSED');
    expect(isPropagationScheduled()).toBe(false);

    vi.advanceTimersByTime(5000);
    expect(posted).toHaveLength(1);

    send({ typ: MSG.PAUSE, isPaused: false });
  });

  it('a time message queued ahead of a swap does not delay or duplicate the swap cycle', () => {
    send(catalog(14));
    posted = [];

    // parse() sends OFFSET (via timeManager.synchronize) right before OBJ_DATA.
    send({ typ: MSG.OFFSET, staticOffset: 0, dynamicOffsetEpoch: wallClock, propRate: 1 });
    send(catalog(15));

    // The swap cycle runs synchronously with the new seqNum; the OFFSET's pending 0 ms cycle was replaced.
    expect(posted).toHaveLength(1);
    expect(posted[0].seqNum).toBe(15);
    vi.advanceTimersByTime(1);
    expect(posted).toHaveLength(1);
  });
});
