import { PosCruncherMsgType } from '@app/engine/threads/position-cruncher-messages';
import { getWorkerState, isPropagationScheduled, onmessageProcessing, PositionCruncherIncomingMsg } from '@app/webworker/positionCruncher';
import { Sgp4 } from '@ootk/src/main';
import { vi } from 'vitest';

const tle1 = '1 41866U 16071A   24001.50000000  .00000000  00000-0  00000-0 0  9991';
const tle2 = '2 41866   0.0200  90.0000 0001000   0.0000   0.0000  1.00270000    01';
const changed = tle2.replace('   0.0000  1.0027', '  90.0000  1.0027');
const send = (data: Record<string, unknown>) => onmessageProcessing({ data } as unknown as PositionCruncherIncomingMsg);

it('prepares only the first catalog, reuses exact elements once and propagates at the final simulation time', () => {
  const now = Date.UTC(2026, 11, 26);
  const post = vi.fn();
  const create = vi.spyOn(Sgp4, 'createSatrec');

  vi.useFakeTimers({ now });
  vi.stubGlobal('postMessage', post);
  try {
    const prepare = { typ: PosCruncherMsgType.PREPARE_TLES, tle1s: [tle1], tle2s: [tle2] };

    send({ ...prepare, tle2s: [] });
    expect(create).not.toHaveBeenCalled();
    send(prepare);
    expect(getWorkerState()).toBe('AWAITING_CATALOG');
    expect(isPropagationScheduled()).toBe(false);
    expect(post).not.toHaveBeenCalled();
    expect(create).toHaveBeenCalledTimes(1);
    expect(create.mock.results[0].value.atime).toBeGreaterThan(0);

    // A replacement with the same line 1 must miss. Only one of the identical rows may
    // take the cached record, since each propagation mutates its own integration state.
    const dat = JSON.stringify([
      { tle1, tle2: changed },
      { tle1, tle2 },
      { tle1, tle2 },
    ]);

    send({ typ: PosCruncherMsgType.OFFSET, staticOffset: -12 * 86400000, dynamicOffsetEpoch: now, propRate: 1 });
    send({ typ: PosCruncherMsgType.OBJ_DATA, dat, seqNum: 1 });
    expect(create).toHaveBeenCalledTimes(3);
    const first = post.mock.calls.at(-1)![0];

    expect(first.satPos.slice(0, 3)).not.toEqual(first.satPos.slice(3, 6));
    expect(first.satPos.slice(3, 6)).toEqual(first.satPos.slice(6, 9));
    send(prepare);
    expect(create).toHaveBeenCalledTimes(3);
    send({ typ: PosCruncherMsgType.OBJ_DATA, dat, seqNum: 2 });
    expect(create).toHaveBeenCalledTimes(6);
    expect(post.mock.calls.at(-1)![0]).toMatchObject({ seqNum: 2, satPos: first.satPos, satVel: first.satVel });
  } finally {
    create.mockRestore();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  }
});
