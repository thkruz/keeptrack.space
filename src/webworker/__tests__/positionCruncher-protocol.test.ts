import { getWorkerState, isPropagationScheduled, onmessageProcessing, PositionCruncherIncomingMsg } from '@app/webworker/positionCruncher';
import { Sgp4 } from '@ootk/src/main';
import { vi } from 'vitest';

// PosCruncherMsgType is a const enum (erased); use literal values.
const MSG = {
  OBJ_DATA: 0,
  OFFSET: 1,
  SAT_EDIT: 2,
  NEW_MISSILE: 3,
  SENSOR: 4,
  UPDATE_MARKERS: 5,
  SUNLIGHT_VIEW: 6,
  SATELLITE_SELECTED: 7,
  CAMERA_DATA: 8,
  SAT_EDIT_BATCH: 9,
  PAUSE: 10,
} as const;

const TLE1 = '1 25544U 98067A   08264.51782528 -.00002182  00000-0 -11606-4 0  2927';
const TLE2 = '2 25544  51.6416 247.4627 0006703 130.5360 325.0288 15.72125391563537';
// Same orbit with a different mean anomaly: propagates to a clearly different position.
const TLE2_MOVED = '2 25544  51.6416 247.4627 0006703 130.5360 125.0288 15.72125391563537';

type Posted = { satPos?: Float32Array; satInView?: Int8Array; satInSun?: Int8Array; seqNum?: number; badObjectId?: number; badObjectIds?: number[] };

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

  it('ignores a SAT_EDIT for an id outside the catalog and leaves positions unchanged', () => {
    send(catalog(11));
    const original = cycleAtFixedTime().slice();

    send({ typ: MSG.SAT_EDIT, id: 5000, tle1: TLE1, tle2: TLE2_MOVED, active: true, seqNum: 11 });

    expect(cycleAtFixedTime()).toEqual(original);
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

  describe('observer and display messages survive a swap and never corrupt output', () => {
    it('SENSOR toggles the satInView array and SUNLIGHT_VIEW the satInSun array; non-boolean sunlight is ignored', () => {
      send(catalog(20));
      cycleAtFixedTime();
      expect(posted.at(-1)!.satInView).toHaveLength(0);
      expect(posted.at(-1)!.satInSun).toHaveLength(0);

      send({ typ: MSG.SUNLIGHT_VIEW, isSunlightView: true });
      send({ typ: MSG.SUNLIGHT_VIEW, isSunlightView: 'yes' });
      send({ typ: MSG.SENSOR, sensor: [undefined] });
      cycleAtFixedTime();
      expect(posted.at(-1)!.satInSun).toHaveLength(1);
      expect(posted.at(-1)!.satInView).toHaveLength(0);

      send({ typ: MSG.SUNLIGHT_VIEW, isSunlightView: false });
      send({ typ: MSG.SENSOR });
      cycleAtFixedTime();
      expect(posted.at(-1)!.satInSun).toHaveLength(0);
    });

    it('keeps sunlight view across a catalog swap and re-sizes the flag array to the new catalog', () => {
      send(catalog(21));
      send({ typ: MSG.SUNLIGHT_VIEW, isSunlightView: true });
      cycleAtFixedTime();
      expect(posted.at(-1)!.satInSun).toHaveLength(1);

      posted = [];
      send({
        typ: MSG.OBJ_DATA,
        dat: JSON.stringify([
          { tle1: TLE1, tle2: TLE2, active: true },
          { tle1: TLE1, tle2: TLE2_MOVED, active: true },
          { tle1: TLE1, tle2: TLE2, active: true },
        ]),
        fieldOfViewSetLength: 0,
        seqNum: 22,
      });

      expect(posted[0].seqNum).toBe(22);
      expect(posted[0].satInSun).toHaveLength(3);
      send({ typ: MSG.SUNLIGHT_VIEW, isSunlightView: false });
    });

    it('UPDATE_MARKERS, SATELLITE_SELECTED, CAMERA_DATA and an unknown type leave positions unchanged', () => {
      send(catalog(23));
      const original = cycleAtFixedTime().slice();

      send({ typ: MSG.UPDATE_MARKERS, fieldOfViewSetLength: 0, markerMode: 0 });
      send({ typ: MSG.UPDATE_MARKERS });
      send({ typ: MSG.SATELLITE_SELECTED, satelliteSelected: [-1] });
      send({ typ: MSG.SATELLITE_SELECTED });
      send({ typ: MSG.CAMERA_DATA, vpMatrix: new Float32Array(16), camPosEci: new Float32Array(3), isFrustumCullingEnabled: false });
      send({ typ: 999 });

      expect(cycleAtFixedTime()).toEqual(original);
    });

    it('NEW_MISSILE for an id outside the catalog is ignored; a stale one is dropped before it is looked at', () => {
      send(catalog(24));
      const original = cycleAtFixedTime().slice();

      send({ typ: MSG.NEW_MISSILE, id: 9000, active: true, latList: [], lonList: [], altList: [], startTime: 0, seqNum: 24 });
      send({ typ: MSG.NEW_MISSILE, id: 0, active: true, latList: [], lonList: [], altList: [], startTime: 0, seqNum: 23 });

      expect(cycleAtFixedTime()).toEqual(original);
    });
  });

  it('keeps the last tagged sequence when an untagged catalog is accepted, so older edits and catalogs stay stale', () => {
    send(catalog(200));
    send(catalog(undefined));
    posted = [];

    send(catalog(199, TLE2_MOVED));
    expect(posted).toHaveLength(0);

    const original = cycleAtFixedTime().slice();

    send({ typ: MSG.SAT_EDIT, id: 0, tle1: TLE1, tle2: TLE2_MOVED, active: true, seqNum: 199 });
    expect(cycleAtFixedTime()).toEqual(original);
    expect(posted.every((p) => p.seqNum === 200)).toBe(true);
  });

  it('tags the badObjectId it emits with the loaded catalog sequence, including after a swap', () => {
    const impossibleOrbit = { position: { x: 1, y: 0, z: 0 }, velocity: { x: 0, y: 0, z: 0 } };
    const spy = vi.spyOn(Sgp4, 'propagate').mockReturnValue(impossibleOrbit as never);

    try {
      send(catalog(300));
      expect(posted.filter((p) => p.badObjectId !== undefined).map((p) => p.seqNum)).toEqual([300]);

      posted = [];
      send(catalog(301));
      expect(posted.filter((p) => p.badObjectId !== undefined).map((p) => p.seqNum)).toEqual([301]);
    } finally {
      spy.mockRestore();
    }
  });

  it('reports multiple reentries once before the frame, including index zero', () => {
    const invalid = { position: { x: 1, y: 0, z: 0 }, velocity: { x: 0, y: 0, z: 0 } };
    const spy = vi.spyOn(Sgp4, 'propagate').mockReturnValue(invalid as never);

    try {
      const dat = JSON.stringify(new Array(3).fill({ tle1: TLE1, tle2: TLE2, active: true }));

      send({ ...catalog(302), dat });
      expect(posted).toHaveLength(2);
      expect(posted[0]).toEqual({ seqNum: 302, badObjectIds: [0, 1, 2] });
      expect(posted[1].satPos).toEqual(new Float32Array(9));
      expect(cycleAtFixedTime()).toEqual(new Float32Array(9));
      expect(posted).toHaveLength(1);
    } finally {
      spy.mockRestore();
    }
  });
});
