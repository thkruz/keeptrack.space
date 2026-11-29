import { vi } from 'vitest';

/*
 * Mutation-kill tests for closeObjectsWorker. The Satellite class is replaced by a scripted fake so that every
 * expected number is derived by hand from the scripted positions (3-4-12 triangle, hyperbolic approach), not
 * read back from SGP4. eci2lla stays real: on the equator, altitude = x - 6378.137 km (WGS84 a).
 */

const h = vi.hoisted(() => {
  type Pv = { position?: unknown } | null;
  const scripts = new Map<string, (ms: number) => Pv>();
  const constructed = new Map<string, number>();
  const wasmHandler = vi.fn();

  return { scripts, constructed, wasmHandler };
});

vi.mock('@ootk/src/main', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@ootk/src/main')>();

  // A plain constructor function: `new` yields the returned object, so real TLEs can still build real satellites.
  const FakeSatellite = function (opts: { tle1: string }) {
    // The shared test environment builds real satellites from real TLEs; only scripted keys are faked.
    if (opts.tle1.startsWith('1 ')) {
      return new actual.Satellite(opts as never);
    }

    // Count every construction attempt, failed ones included.
    h.constructed.set(opts.tle1, (h.constructed.get(opts.tle1) ?? 0) + 1);

    const script = h.scripts.get(opts.tle1);

    if (!script) {
      throw new Error('bad TLE');
    }

    return { eci: (time: Date): unknown => script(time.getTime()) };
  } as unknown as typeof actual.Satellite;

  return { ...actual, Satellite: FakeSatellite };
});

vi.mock('@app/webworker/shared/sgp4-wasm-backend-handler', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@app/webworker/shared/sgp4-wasm-backend-handler')>();

  return { ...actual, handleSgp4WasmBackendMsg: h.wasmHandler };
});

const IN = { START_SEARCH: 0, CANCEL: 1 } as const;
const OUT = { VERIFIED: 1, COMPLETE: 2, ERROR: 3, TCA_CHUNK: 4 } as const;
const EPOCH = Date.UTC(2025, 0, 1);

type Pos = { x: number; y: number; z: number };

interface Posted {
  typ?: number;
  runId?: number;
  results?: { sat1Scc: string; sat2Scc: string; missDistanceKm: number; avgAltitudeKm: number; tcaEpochMs: number | null; missAtTcaKm: number | null; sat1Name: string }[];
  updates?: { i: number; tcaEpochMs: number; missAtTcaKm: number }[];
  processed?: number;
  total?: number;
  tcaCount?: number;
  message?: string;
}

let posted: Posted[] = [];
let onPost: ((p: Posted) => void) | null = null;

const fixed = (p: Pos) => () => ({ position: p });
const reg = (key: string, script: (ms: number) => unknown): string => {
  h.scripts.set(key, script as never);

  return key;
};
const sat = (sccNum: string, key: string) => ({ tle1: key, tle2: 'l2', sccNum, name: `N${sccNum}`, perigee: 400, apogee: 420 });

const load = async () => {
  vi.resetModules();
  posted = [];
  await import('@app/webworker/closeObjectsWorker');
};

const dispatch = (data: Record<string, unknown>) => {
  (globalThis.onmessage as (m: { data: unknown }) => void)({ data });
};

const start = (overrides: Record<string, unknown> = {}) => ({
  typ: IN.START_SEARCH,
  runId: 1,
  sats: [] as unknown[],
  pairs: [[0, 1]],
  searchRadiusKm: 1e9,
  minMissDistanceKm: 0,
  simEpochMs: EPOCH,
  verifyOffsetMs: 0,
  tcaWindowMs: 3_600_000,
  coarseStepMs: 60_000,
  tolMs: 100,
  maxTcaPairs: 1000,
  ...overrides,
});

const of = (typ: number) => posted.filter((p) => p.typ === typ);
const verifiedRows = () => of(OUT.VERIFIED)[0]?.results ?? [];

/** Sat 1 at (7000, 0, 0). */
const A = 'A';
/** Sat 2 at (7003, 4, 12): 3-4-12 triangle from A, distance exactly 13 km. */
const B = 'B';

beforeEach(() => {
  h.scripts.clear();
  h.constructed.clear();
  h.wasmHandler.mockClear();
  onPost = null;
  globalThis.postMessage = vi.fn((payload: Posted) => {
    posted.push(payload);
    onPost?.(payload);
  }) as unknown as typeof globalThis.postMessage;
  reg(A, fixed({ x: 7000, y: 0, z: 0 }));
  reg(B, fixed({ x: 7003, y: 4, z: 12 }));
});

describe('closeObjectsWorker verification phase', () => {
  it('processes run id 0 on a fresh worker (nothing is cancelled initially)', async () => {
    await load();
    dispatch(start({ runId: 0, sats: [sat('1', A), sat('2', B)] }));

    expect(verifiedRows()).toHaveLength(1);
    expect(of(OUT.COMPLETE)).toHaveLength(1);
  });

  it('reports the Euclidean 3-4-12 distance of 13 km', async () => {
    await load();
    dispatch(start({ sats: [sat('1', A), sat('2', B)] }));

    expect(verifiedRows()[0].missDistanceKm).toBeCloseTo(13, 10);
  });

  it('reports the mean WGS84 altitude of the two satellites (500 km and 700 km give 600 km)', async () => {
    reg('E1', fixed({ x: 6378.137 + 500, y: 0, z: 0 }));
    reg('E2', fixed({ x: 6378.137 + 700, y: 0, z: 0 }));
    await load();
    dispatch(start({ sats: [sat('1', 'E1'), sat('2', 'E2')] }));

    expect(verifiedRows()[0].avgAltitudeKm).toBeCloseTo(600, 6);
  });

  it('verifies at simEpoch + verifyOffset', async () => {
    // B drifts +1 km per second along x relative to its position at the epoch.
    reg('D1', fixed({ x: 7000, y: 0, z: 0 }));
    reg('D2', (ms) => ({ position: { x: 7010 + (ms - EPOCH) / 1000, y: 0, z: 0 } }));
    await load();
    dispatch(start({ sats: [sat('1', 'D1'), sat('2', 'D2')], verifyOffsetMs: 5000 }));

    expect(verifiedRows()[0].missDistanceKm).toBeCloseTo(15, 9);
  });

  it('keeps a pair whose distance equals searchRadiusKm and minMissDistanceKm exactly', async () => {
    await load();
    dispatch(start({ sats: [sat('1', A), sat('2', B)], searchRadiusKm: 13, minMissDistanceKm: 13 }));

    expect(verifiedRows()).toHaveLength(1);
  });

  it('drops a pair just beyond the radius and a pair just under the minimum miss distance', async () => {
    await load();
    dispatch(start({ sats: [sat('1', A), sat('2', B)], searchRadiusKm: 12.999 }));
    expect(verifiedRows()).toHaveLength(0);

    await load();
    dispatch(start({ sats: [sat('1', A), sat('2', B)], minMissDistanceKm: 13.001 }));
    expect(verifiedRows()).toHaveLength(0);
  });

  it('sorts verified rows by ascending miss distance', async () => {
    reg('S1', fixed({ x: 7000, y: 0, z: 0 }));
    reg('S30', fixed({ x: 7030, y: 0, z: 0 }));
    reg('S10', fixed({ x: 7010, y: 0, z: 0 }));
    reg('S20', fixed({ x: 7020, y: 0, z: 0 }));
    await load();
    dispatch(
      start({
        sats: [sat('1', 'S1'), sat('30', 'S30'), sat('10', 'S10'), sat('20', 'S20')],
        pairs: [
          [0, 1],
          [0, 2],
          [0, 3],
        ],
      })
    );

    expect(verifiedRows().map((r) => r.missDistanceKm)).toEqual([10, 20, 30]);
    expect(verifiedRows().map((r) => r.sat2Scc)).toEqual(['10', '20', '30']);
  });

  it('copies names and sccNums into the row, with TCA fields still null', async () => {
    await load();
    dispatch(start({ sats: [sat('1', A), sat('2', B)] }));

    expect(verifiedRows()[0]).toMatchObject({ sat1Scc: '1', sat1Name: 'N1', sat2Scc: '2', sat2Name: 'N2', tcaEpochMs: null, missAtTcaKm: null });
  });

  describe('position validity', () => {
    const cases: [string, (ms: number) => unknown, boolean][] = [
      [
        'eci throws',
        () => {
          throw new Error('boom');
        },
        false,
      ],
      ['eci returns null', () => null, false],
      ['position is false', () => ({ position: false }), false],
      ['position is true (boolean, not a vector)', () => ({ position: true }), false],
      ['position missing', () => ({}), false],
      ['origin sentinel (0,0,0)', () => ({ position: { x: 0, y: 0, z: 0 } }), false],
      ['only x non-zero', () => ({ position: { x: 7000, y: 0, z: 0 } }), true],
      ['only y non-zero', () => ({ position: { x: 0, y: 7000, z: 0 } }), true],
      ['only z non-zero', () => ({ position: { x: 0, y: 0, z: 7000 } }), true],
      ['z zero, x and y non-zero', () => ({ position: { x: 5000, y: 5000, z: 0 } }), true],
      ['x zero, y and z non-zero', () => ({ position: { x: 0, y: 5000, z: 5000 } }), true],
    ];

    it.each(cases)('as the second satellite (%s): kept=%s', async (_name, script, kept) => {
      reg('Q1', fixed({ x: 7000, y: 100, z: 100 }));
      reg('Q2', script);
      await load();
      dispatch(start({ sats: [sat('1', 'Q1'), sat('2', 'Q2')] }));

      expect(of(OUT.ERROR)).toHaveLength(0);
      expect(verifiedRows()).toHaveLength(kept ? 1 : 0);
      expect(of(OUT.COMPLETE)).toHaveLength(1);
    });

    it.each(cases)('as the first satellite (%s): kept=%s', async (_name, script, kept) => {
      reg('Q1', script);
      reg('Q2', fixed({ x: 7000, y: 100, z: 100 }));
      await load();
      dispatch(start({ sats: [sat('1', 'Q1'), sat('2', 'Q2')] }));

      expect(of(OUT.ERROR)).toHaveLength(0);
      expect(verifiedRows()).toHaveLength(kept ? 1 : 0);
      expect(of(OUT.COMPLETE)).toHaveLength(1);
    });
  });

  describe('satellite construction', () => {
    it('drops a pair with an unparseable satellite on either side without an error', async () => {
      await load();
      dispatch(start({ sats: [sat('1', A), sat('2', 'bad')], pairs: [[0, 1]] }));
      expect(of(OUT.ERROR)).toHaveLength(0);
      expect(verifiedRows()).toHaveLength(0);

      await load();
      dispatch(start({ sats: [sat('1', 'bad'), sat('2', A)], pairs: [[0, 1]] }));
      expect(of(OUT.ERROR)).toHaveLength(0);
      expect(verifiedRows()).toHaveLength(0);
    });

    it('performance contract: builds each satellite at most once across pairs, bad ones included (null is cached)', async () => {
      reg('C', fixed({ x: 7000, y: 50, z: 0 }));
      await load();
      dispatch(
        start({
          sats: [sat('1', A), sat('2', B), sat('3', 'C'), sat('4', 'bad')],
          pairs: [
            [0, 1],
            [0, 2],
            [1, 2],
            [3, 0],
            [3, 1],
            [3, 2],
          ],
        })
      );

      expect(h.constructed.get(A)).toBe(1);
      expect(h.constructed.get(B)).toBe(1);
      expect(h.constructed.get('C')).toBe(1);
      expect(h.constructed.get('bad')).toBe(1);
      expect(verifiedRows()).toHaveLength(3);
    });

    it('performance contract: does no propagation work for a pair with an unbuildable satellite', async () => {
      let calls = 0;

      reg('G', () => {
        calls++;

        return { position: { x: 7000, y: 0, z: 0 } };
      });
      await load();
      dispatch(
        start({
          sats: [sat('1', 'G'), sat('2', 'bad')],
          pairs: [
            [0, 1],
            [1, 0],
          ],
        })
      );

      expect(calls).toBe(0);
    });

    it('performance contract: skips pairs that share an sccNum before building anything', async () => {
      await load();
      dispatch(start({ sats: [sat('9', A), sat('9', B)] }));

      expect(h.constructed.size).toBe(0);
      expect(verifiedRows()).toHaveLength(0);
    });
  });
});

/** Satellite that passes the sat at (7000, d0, v*(t - t0)) relative to a fixed sat at (7000, 0, 0). */
const approach = (d0: number, t0Ms: number) => (ms: number) => ({ position: { x: 7000, y: d0, z: 0.001 * (ms - t0Ms) } });

describe('closeObjectsWorker TCA phase', () => {
  const T0 = EPOCH + 1_800_000;

  it('finds the closest approach: time within tolerance and a miss distance equal to d0', async () => {
    reg('T2', approach(10, T0));
    await load();
    dispatch(start({ sats: [sat('1', A), sat('2', 'T2')] }));

    // Verify-time separation is sqrt(10^2 + 1800^2) km.
    expect(verifiedRows()[0].missDistanceKm).toBeCloseTo(Math.hypot(10, 1800), 6);

    const chunks = of(OUT.TCA_CHUNK);

    expect(chunks).toHaveLength(1);
    expect(chunks[0]).toMatchObject({ runId: 1, processed: 1, total: 1 });
    expect(chunks[0].updates).toHaveLength(1);
    expect(chunks[0].updates![0].i).toBe(0);
    expect(Math.abs(chunks[0].updates![0].tcaEpochMs - T0)).toBeLessThanOrEqual(100);
    expect(chunks[0].updates![0].missAtTcaKm).toBeCloseTo(10, 1);
    expect(of(OUT.COMPLETE)[0]).toMatchObject({ runId: 1, tcaCount: 1 });
  });

  it('streams VERIFIED before any TCA chunk and COMPLETE last', async () => {
    reg('T2', approach(10, T0));
    await load();
    dispatch(start({ sats: [sat('1', A), sat('2', 'T2')] }));

    expect(posted.map((p) => p.typ).filter((t) => t !== undefined)).toEqual([OUT.VERIFIED, OUT.TCA_CHUNK, OUT.COMPLETE]);
  });

  it('indexes updates by the sorted verified row', async () => {
    // Given in descending miss order; the nearest approach (d0 = 5) must be row 0 after sorting.
    reg('T10', approach(10, T0));
    reg('T5', approach(5, T0));
    await load();
    dispatch(
      start({
        sats: [sat('1', A), sat('2', 'T10'), sat('3', 'T5')],
        pairs: [
          [0, 1],
          [0, 2],
        ],
      })
    );

    const updates = of(OUT.TCA_CHUNK)[0].updates!;

    expect(verifiedRows().map((r) => r.sat2Scc)).toEqual(['3', '2']);
    expect(updates.map((u) => u.i)).toEqual([0, 1]);
    expect(updates[0].missAtTcaKm).toBeCloseTo(5, 1);
    expect(updates[1].missAtTcaKm).toBeCloseTo(10, 1);
  });

  it('limits the TCA phase to maxTcaPairs', async () => {
    reg('T5', approach(5, T0));
    reg('T10', approach(10, T0));
    reg('T15', approach(15, T0));
    await load();
    dispatch(
      start({
        sats: [sat('1', A), sat('2', 'T5'), sat('3', 'T10'), sat('4', 'T15')],
        pairs: [
          [0, 1],
          [0, 2],
          [0, 3],
        ],
        maxTcaPairs: 2,
      })
    );

    expect(verifiedRows()).toHaveLength(3);
    expect(of(OUT.TCA_CHUNK)[0]).toMatchObject({ processed: 2, total: 2 });
    expect(of(OUT.TCA_CHUNK)[0].updates).toHaveLength(2);
    expect(of(OUT.COMPLETE)[0].tcaCount).toBe(2);
  });

  it('adds no update (and no error) when the pair cannot be propagated after verification', async () => {
    // Valid at the epoch only; every other time yields no position, so every distance sample is NaN.
    reg('N2', (ms) => (ms === EPOCH + 5000 ? { position: { x: 7000, y: 10, z: 0 } } : null));
    await load();
    dispatch(start({ sats: [sat('1', A), sat('2', 'N2')], verifyOffsetMs: 5000 }));

    expect(of(OUT.ERROR)).toHaveLength(0);
    expect(verifiedRows()).toHaveLength(1);
    expect(of(OUT.TCA_CHUNK)).toHaveLength(0);
    expect(of(OUT.COMPLETE)[0].tcaCount).toBe(1);
  });

  it.each([
    ['second satellite only', 'A', 'N2'],
    ['first satellite only', 'N2', 'A'],
  ])('treats one failed propagation as NaN, not an error (%s)', async (_name, k1, k2) => {
    reg('N2', (ms) => (ms === EPOCH + 5000 ? { position: { x: 7000, y: 10, z: 0 } } : null));
    await load();
    dispatch(start({ sats: [sat('1', k1), sat('2', k2)], verifyOffsetMs: 5000 }));

    expect(of(OUT.ERROR)).toHaveLength(0);
    expect(of(OUT.TCA_CHUNK)).toHaveLength(0);
    expect(of(OUT.COMPLETE)).toHaveLength(1);
  });

  describe('chunking (25 updates per chunk)', () => {
    const many = (n: number) => {
      const sats = [sat('1', A)];
      const pairs: number[][] = [];

      for (let k = 1; k <= n; k++) {
        reg(`M${k}`, approach(10 + k, T0));
        sats.push(sat(String(1 + k), `M${k}`));
        pairs.push([0, k]);
      }

      return { sats, pairs };
    };

    it('exactly 25 pairs: one full chunk, no trailing empty chunk', async () => {
      await load();
      dispatch(start({ ...many(25), coarseStepMs: 600_000, tolMs: 2000 }));

      const chunks = of(OUT.TCA_CHUNK);

      expect(chunks).toHaveLength(1);
      expect(chunks[0].updates).toHaveLength(25);
      expect(chunks[0]).toMatchObject({ processed: 25, total: 25 });
      expect(of(OUT.COMPLETE)[0].tcaCount).toBe(25);
    });

    it('26 pairs: a chunk of 25 at processed 25, then the remaining 1 at processed 26', async () => {
      await load();
      dispatch(start({ ...many(26), coarseStepMs: 600_000, tolMs: 2000 }));

      const chunks = of(OUT.TCA_CHUNK);

      expect(chunks).toHaveLength(2);
      expect(chunks[0].updates).toHaveLength(25);
      expect(chunks[0]).toMatchObject({ processed: 25, total: 26 });
      expect(chunks[1].updates!.map((u) => u.i)).toEqual([25]);
      expect(chunks[1]).toMatchObject({ processed: 26, total: 26 });
    });

    it('24 pairs: a single chunk of 24 sent at the end', async () => {
      await load();
      dispatch(start({ ...many(24), coarseStepMs: 600_000, tolMs: 2000 }));

      const chunks = of(OUT.TCA_CHUNK);

      expect(chunks).toHaveLength(1);
      expect(chunks[0].updates).toHaveLength(24);
      expect(chunks[0]).toMatchObject({ processed: 24, total: 24 });
    });
  });

  it('sends no chunk and still completes when there are no verified pairs', async () => {
    await load();
    dispatch(start({ sats: [sat('1', A), sat('2', B)], searchRadiusKm: 1 }));

    expect(of(OUT.TCA_CHUNK)).toHaveLength(0);
    expect(of(OUT.COMPLETE)[0].tcaCount).toBe(0);
  });
});

describe('closeObjectsWorker cancellation and errors', () => {
  it('stops after VERIFIED when the run is cancelled with the same id (nothing verified, so only the post-VERIFIED check can stop it)', async () => {
    await load();
    onPost = (p) => {
      if (p.typ === OUT.VERIFIED) {
        dispatch({ typ: IN.CANCEL, runId: 1 });
      }
    };
    dispatch(start({ sats: [sat('1', A), sat('2', B)], searchRadiusKm: 1 }));

    expect(of(OUT.VERIFIED)).toHaveLength(1);
    expect(of(OUT.COMPLETE)).toHaveLength(0);
  });

  it('stops the TCA loop when the same run id is cancelled after the first chunk', async () => {
    const sats = [sat('1', A)];
    const pairs: number[][] = [];

    for (let k = 1; k <= 26; k++) {
      reg(`M${k}`, approach(10 + k, EPOCH + 1_800_000));
      sats.push(sat(String(1 + k), `M${k}`));
      pairs.push([0, k]);
    }

    await load();
    onPost = (p) => {
      if (p.typ === OUT.TCA_CHUNK) {
        dispatch({ typ: IN.CANCEL, runId: 1 });
      }
    };
    dispatch(start({ sats, pairs, coarseStepMs: 600_000, tolMs: 2000 }));

    expect(of(OUT.TCA_CHUNK)).toHaveLength(1);
    expect(of(OUT.COMPLETE)).toHaveLength(0);
  });

  it('a cancel for an older run id does not stop a newer run', async () => {
    await load();
    dispatch({ typ: IN.CANCEL, runId: 4 });
    dispatch(start({ runId: 5, sats: [sat('1', A), sat('2', B)] }));

    expect(of(OUT.COMPLETE)).toHaveLength(1);
  });

  it('reports an ERROR message with the run id when the search throws', async () => {
    await load();
    dispatch(start({ runId: 3, sats: undefined }));

    const errors = of(OUT.ERROR);

    expect(errors).toHaveLength(1);
    expect(errors[0].runId).toBe(3);
    expect(typeof errors[0].message).toBe('string');
    expect(errors[0].message!.length).toBeGreaterThan(0);
    expect(of(OUT.VERIFIED)).toHaveLength(0);
  });

  it('forwards an SGP4 wasm backend message to the wasm handler and does not start a search', async () => {
    const { SGP4_WASM_BACKEND_MSG_TYPE } = await import('@app/webworker/shared/sgp4-wasm-backend-handler');

    await load();

    const msg = { typ: SGP4_WASM_BACKEND_MSG_TYPE, backend: 'sgp4-wasm', glueUrl: 'g.js', wasmUrl: 'g.wasm' };

    dispatch(msg);

    expect(h.wasmHandler).toHaveBeenCalledTimes(1);
    expect(h.wasmHandler).toHaveBeenCalledWith(msg);
    expect(posted.filter((p) => p.typ !== undefined)).toHaveLength(0);
  });
});
