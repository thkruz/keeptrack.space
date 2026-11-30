import * as isThisNodeMod from '@app/engine/utils/isThisNode';
import { AzRangeMsgType, AzRangeOutMsgType } from '@app/webworker/az-range-heatmap-messages';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { type AzRangeCallbacks, AzRangeHeatmapThreadManager, type AzRangeParams } from '../az-range-heatmap-thread-manager';

class FakeWorker {
  static all: FakeWorker[] = [];
  onmessage: ((e: MessageEvent) => void) | null = null;
  onerror: ((e: ErrorEvent) => void) | null = null;
  postMessage = vi.fn();
  terminate = vi.fn();

  constructor(public url: string) {
    FakeWorker.all.push(this);
  }
}

const params = (tleCount: number): AzRangeParams => ({
  tleData: Array.from({ length: tleCount }, (_, i) => ({ tle1: 'a', tle2: 'b', sccNum: String(i) })),
  sensorLat: 1,
  sensorLon: 2,
  sensorAlt: 0,
  sensorMaxRng: 1000,
  startTimeMs: 0,
  durationSec: 60,
  stepSec: 5,
  elevationDeg: 10,
  marginDeg: 1,
  numAzBins: 1,
  numRngBins: 2,
  fovMinAz: 0,
  fovMaxAz: 360,
});

const callbacks = (): AzRangeCallbacks => ({ onPartial: vi.fn(), onResult: vi.fn(), onError: vi.fn() });

const result = (runId: number, bins: number[], sats: string[][]) =>
  ({
    data: { typ: AzRangeOutMsgType.RESULT, runId, bins: [bins], numAzBins: 1, numRngBins: 2, maxRng: 1000, binSatNums: [sats] },
  }) as unknown as MessageEvent;

describe('AzRangeHeatmapThreadManager worker fleet (browser path)', () => {
  const setup = (cores: number | undefined) => {
    vi.spyOn(isThisNodeMod, 'isThisNode').mockReturnValue(false);
    vi.stubGlobal('Worker', FakeWorker);
    vi.stubGlobal('navigator', { hardwareConcurrency: cores });
    FakeWorker.all = [];

    const mgr = new AzRangeHeatmapThreadManager([]);

    mgr.init();

    return mgr;
  };

  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('spawns one worker per core capped at 8', () => {
    setup(32);

    expect(FakeWorker.all).toHaveLength(8);
    expect(FakeWorker.all[0].url).toContain('azRangeHeatmapWorker.js');
  });

  it('spawns at least one worker and defaults to four when the core count is unknown', () => {
    setup(0);
    expect(FakeWorker.all).toHaveLength(1);

    setup(undefined);
    expect(FakeWorker.all).toHaveLength(4);
  });

  it('splits the TLE list across the fleet and posts one START per chunk', () => {
    const mgr = setup(2);
    const runId = mgr.start(params(4), callbacks());

    for (const w of FakeWorker.all) {
      expect(w.postMessage).toHaveBeenCalledTimes(1);
      const msg = w.postMessage.mock.calls[0][0];

      expect(msg.typ).toBe(AzRangeMsgType.START);
      expect(msg.runId).toBe(runId);
      expect(msg.tleData).toHaveLength(2);
    }
  });

  it('sums RESULT bins from every worker and reports once the last one finishes', () => {
    const mgr = setup(2);
    const cb = callbacks();
    const runId = mgr.start(params(4), cb);

    FakeWorker.all[0].onmessage!(result(runId, [0.25, 0], [['1'], []]));

    expect(cb.onResult).not.toHaveBeenCalled();

    FakeWorker.all[1].onmessage!(result(runId, [0.5, 1], [['2'], ['3']]));

    expect(cb.onResult).toHaveBeenCalledTimes(1);
    const merged = (cb.onResult as ReturnType<typeof vi.fn>).mock.calls[0][0];

    expect(merged.bins).toEqual([[0.75, 1]]);
    expect(merged.binSatNums).toEqual([[['1', '2'], ['3']]]);
    expect(merged.maxRng).toBe(1000);
  });

  it('forwards a worker error once and then ignores later messages', () => {
    const mgr = setup(2);
    const cb = callbacks();
    const runId = mgr.start(params(2), cb);

    FakeWorker.all[0].onerror!({ message: 'boom' } as ErrorEvent);
    FakeWorker.all[1].onerror!({ message: 'again' } as ErrorEvent);
    FakeWorker.all[0].onmessage!(result(runId, [1, 1], [[], []]));

    expect(cb.onError).toHaveBeenCalledTimes(1);
    expect(cb.onError).toHaveBeenCalledWith('boom');
    expect(cb.onResult).not.toHaveBeenCalled();
  });

  it('falls back to a generic message when the error has none', () => {
    const mgr = setup(1);
    const cb = callbacks();

    mgr.start(params(1), cb);
    FakeWorker.all[0].onerror!({ message: '' } as ErrorEvent);

    expect(cb.onError).toHaveBeenCalledWith('Worker error');
  });

  it('terminates every fleet worker', () => {
    const mgr = setup(3);

    mgr.terminate();

    expect(FakeWorker.all.every((w) => w.terminate.mock.calls.length === 1)).toBe(true);
  });
});
