import { SGP4_WASM_BACKEND_MSG_TYPE } from '@app/engine/threads/sgp4-wasm-backend-messages';
import { OrbitDrawTypes } from '@app/webworker/orbit-cruncher-messages';
import { onMessage } from '@app/webworker/orbitCruncher';
import { Sgp4, Sgp4Wasm } from '@ootk/src/main';
import { vi } from 'vitest';

// OrbitCruncherMsgType is a const enum (erased); use literal values.
const MSG = {
  INIT: 0,
  SATELLITE_UPDATE: 1,
  MISSILE_UPDATE: 2,
  CHANGE_ORBIT_TYPE: 3,
  SETTINGS_UPDATE: 4,
  RESPONSE_DATA: 5,
  SATELLITE_TLE_BATCH: 6,
} as const;

// Canonical Vallado SGP4 test TLE for the ISS.
const TLE1 = '1 25544U 98067A   08264.51782528 -.00002182  00000-0 -11606-4 0  2927';
const TLE2 = '2 25544  51.6416 247.4627 0006703 130.5360 325.0288 15.72125391563537';

const NUM_SEGS = 4;

let posted: { payload: unknown; opts?: unknown }[] = [];

const initSat = (seqNum: number) => {
  onMessage({
    data: {
      typ: MSG.INIT,
      numSegs: NUM_SEGS,
      objData: JSON.stringify([{ tle1: TLE1, tle2: TLE2 }]),
      orbitFadeFactor: 1,
      numberOfOrbitsToDraw: 1,
      seqNum,
    },
  } as unknown as Parameters<typeof onMessage>[0]);
};

describe('orbitCruncher worker', () => {
  beforeEach(() => {
    posted = [];
    globalThis.postMessage = vi.fn((payload: unknown, opts?: unknown) => {
      posted.push({ payload, opts });
    }) as unknown as typeof globalThis.postMessage;
  });

  it('responds "ready" to an INIT message', () => {
    initSat(1);

    expect(posted.at(-1)?.payload).toBe('ready');
  });

  it('builds an orbit record on first draw, reuses it and drops it on a catalog change', () => {
    const create = vi.spyOn(Sgp4, 'createSatrec');
    const draw = () =>
      onMessage({
        data: { typ: MSG.SATELLITE_UPDATE, id: 0, simulationTime: Date.UTC(2008, 8, 20) },
      } as unknown as Parameters<typeof onMessage>[0]);

    try {
      initSat(1);
      expect(create).not.toHaveBeenCalled();
      draw();
      draw();
      expect(create).toHaveBeenCalledTimes(1);
      initSat(2);
      draw();
      expect(create).toHaveBeenCalledTimes(2);
    } finally {
      create.mockRestore();
    }
  });

  // Regression: a single bad object in the catalog used to throw 'Invalid Object
  // Data' mid-init, so postMessage('ready') never ran and boot hung forever at
  // "Building 3D Models…" (stalled worker: orbitCruncher.js). One bad object must
  // never take down the whole cruncher.
  it('still posts "ready" when an object has no usable TLE (does not throw)', () => {
    expect(() =>
      onMessage({
        data: {
          typ: MSG.INIT,
          numSegs: NUM_SEGS,
          // A Satellite whose TLE failed to parse arrives with empty tle1/tle2.
          objData: JSON.stringify([{ tle1: TLE1, tle2: TLE2 }, { tle1: '', tle2: '' }, {}]),
          seqNum: 1,
        },
      } as unknown as Parameters<typeof onMessage>[0])
    ).not.toThrow();

    expect(posted.at(-1)?.payload).toBe('ready');
  });

  // Regression (issue #1420): the producer sent objData as undefined when INIT
  // fired before the catalog populated. JSON.parse(undefined) threw "Unexpected
  // identifier 'undefined'", killing the worker before postMessage('ready').
  it('still posts "ready" when objData is undefined instead of a JSON string', () => {
    expect(() =>
      onMessage({
        data: {
          typ: MSG.INIT,
          numSegs: NUM_SEGS,
          objData: undefined,
          seqNum: 1,
        },
      } as unknown as Parameters<typeof onMessage>[0])
    ).not.toThrow();

    expect(posted.at(-1)?.payload).toBe('ready');
  });

  it('still posts "ready" when a TLE is malformed and createSatrec would throw', () => {
    expect(() =>
      onMessage({
        data: {
          typ: MSG.INIT,
          numSegs: NUM_SEGS,
          objData: JSON.stringify([
            { tle1: TLE1, tle2: TLE2 },
            { tle1: 'not a tle', tle2: 'garbage line 2' },
          ]),
          seqNum: 1,
        },
      } as unknown as Parameters<typeof onMessage>[0])
    ).not.toThrow();

    expect(posted.at(-1)?.payload).toBe('ready');
  });

  it('caches a failed first draw as empty and recovers when the elements are repaired', () => {
    initSat(1);
    const create = vi.spyOn(Sgp4, 'createSatrec').mockImplementationOnce(() => {
      throw new Error('invalid elements');
    });
    const draw = (edit = {}) => {
      onMessage({
        data: { typ: MSG.SATELLITE_UPDATE, id: 0, simulationTime: Date.UTC(2008, 8, 20), ...edit },
      } as unknown as Parameters<typeof onMessage>[0]);

      return (posted.at(-1)!.payload as { pointsOut: Float32Array }).pointsOut;
    };

    try {
      expect(draw().every((v) => v === 0)).toBe(true);
      expect(draw().every((v) => v === 0)).toBe(true);
      expect(create).toHaveBeenCalledTimes(1);
      expect(draw({ tle1: TLE1, tle2: TLE2 }).some((v) => v !== 0)).toBe(true);
      expect(create).toHaveBeenCalledTimes(2);
    } finally {
      create.mockRestore();
    }
  });

  it('draws an empty orbit (all zeros) for a skipped no-TLE object rather than crashing', () => {
    onMessage({
      data: {
        typ: MSG.INIT,
        numSegs: NUM_SEGS,
        objData: JSON.stringify([
          { tle1: TLE1, tle2: TLE2 },
          { tle1: '', tle2: '' },
        ]),
        seqNum: 1,
      },
    } as unknown as Parameters<typeof onMessage>[0]);
    posted = [];

    onMessage({
      data: { typ: MSG.SATELLITE_UPDATE, id: 1, simulationTime: Date.UTC(2022, 0, 1), seqNum: 1 },
    } as unknown as Parameters<typeof onMessage>[0]);

    const last = posted.at(-1)!.payload as { typ: number; pointsOut: Float32Array; satId: number };

    expect(last.typ).toBe(MSG.RESPONSE_DATA);
    expect(last.satId).toBe(1);
    expect(last.pointsOut.every((v) => v === 0)).toBe(true);
  });

  it('propagates a satellite orbit and posts RESPONSE_DATA with a points buffer', () => {
    initSat(1);
    posted = [];

    onMessage({
      data: { typ: MSG.SATELLITE_UPDATE, id: 0, simulationTime: Date.UTC(2022, 0, 1), seqNum: 1 },
    } as unknown as Parameters<typeof onMessage>[0]);

    const last = posted.at(-1)!.payload as { typ: number; pointsOut: Float32Array; satId: number };

    expect(last.typ).toBe(MSG.RESPONSE_DATA);
    expect(last.satId).toBe(0);
    expect(last.pointsOut).toBeInstanceOf(Float32Array);
    expect(last.pointsOut.length).toBe((NUM_SEGS + 1) * 4);
    // A real LEO orbit should produce non-zero coordinates somewhere.
    expect(last.pointsOut.some((v) => v !== 0)).toBe(true);
  });

  it('discards stale SATELLITE_UPDATE messages (seqNum below current)', () => {
    initSat(5);
    posted = [];

    onMessage({
      data: { typ: MSG.SATELLITE_UPDATE, id: 0, simulationTime: Date.UTC(2022, 0, 1), seqNum: 2 },
    } as unknown as Parameters<typeof onMessage>[0]);

    expect(posted).toHaveLength(0);
  });

  it('posts a zero buffer for an out-of-range satellite id', () => {
    initSat(1);
    posted = [];

    onMessage({
      data: { typ: MSG.SATELLITE_UPDATE, id: 999, simulationTime: Date.UTC(2022, 0, 1), seqNum: 1 },
    } as unknown as Parameters<typeof onMessage>[0]);

    const last = posted.at(-1)!.payload as { typ: number; pointsOut: Float32Array; satId: number };

    expect(last.typ).toBe(MSG.RESPONSE_DATA);
    expect(last.satId).toBe(999);
    expect(last.pointsOut.every((v) => v === 0)).toBe(true);
  });

  it('handles SETTINGS_UPDATE and CHANGE_ORBIT_TYPE without throwing', () => {
    initSat(1);

    expect(() =>
      onMessage({
        data: { typ: MSG.SETTINGS_UPDATE, numberOfOrbitsToDraw: 3 },
      } as unknown as Parameters<typeof onMessage>[0])
    ).not.toThrow();

    expect(() =>
      onMessage({
        data: { typ: MSG.CHANGE_ORBIT_TYPE, orbitType: OrbitDrawTypes.TRAIL },
      } as unknown as Parameters<typeof onMessage>[0])
    ).not.toThrow();
  });

  it('draws a missile trajectory on MISSILE_UPDATE', () => {
    onMessage({
      data: {
        typ: MSG.INIT,
        numSegs: NUM_SEGS,
        objData: JSON.stringify([
          {
            missile: true,
            latList: [0, 1, 2, 3],
            lonList: [0, 1, 2, 3],
            altList: [100, 200, 300, 400],
          },
        ]),
        seqNum: 10,
      },
    } as unknown as Parameters<typeof onMessage>[0]);
    posted = [];

    onMessage({
      data: {
        typ: MSG.MISSILE_UPDATE,
        id: 0,
        simulationTime: Date.UTC(2022, 0, 1),
        seqNum: 10,
        latList: [0, 1, 2, 3],
        lonList: [0, 1, 2, 3],
        altList: [100, 200, 300, 400],
      },
    } as unknown as Parameters<typeof onMessage>[0]);

    const last = posted.at(-1)!.payload as { typ: number; pointsOut: Float32Array };

    expect(last.typ).toBe(MSG.RESPONSE_DATA);
    expect(last.pointsOut.some((v) => v !== 0)).toBe(true);
  });

  it('rotates each missile sample by the GMST at its own time when a launch epoch is given', () => {
    // A 2-hour trajectory whose ground-referenced position never changes. With a
    // per-sample GMST each sample is rotated by the Earth's spin at its own time, so
    // the drawn line sweeps a ~30° arc; with a single GMST (no launch epoch) every
    // sample collapses onto the same ECI point. This is the GEO-interceptor fix:
    // a multi-hour arc must not be drawn with one GMST or it drifts off its dots.
    const durationSec = 7200;
    const lat = new Array(durationSec + 1).fill(0);
    const lon = new Array(durationSec + 1).fill(0);
    const alt = new Array(durationSec + 1).fill(35786);

    onMessage({
      data: {
        typ: MSG.INIT,
        numSegs: NUM_SEGS,
        objData: JSON.stringify([{ missile: true, latList: lat, lonList: lon, altList: alt }]),
        seqNum: 20,
      },
    } as unknown as Parameters<typeof onMessage>[0]);

    const spreadOfXCoords = (startTime?: number): number => {
      posted = [];
      onMessage({
        data: {
          typ: MSG.MISSILE_UPDATE,
          id: 0,
          simulationTime: Date.UTC(2022, 0, 1),
          seqNum: 20,
          latList: lat,
          lonList: lon,
          altList: alt,
          startTime,
        },
      } as unknown as Parameters<typeof onMessage>[0]);
      const { pointsOut } = posted.at(-1)!.payload as { pointsOut: Float32Array };
      const xs: number[] = [];

      for (let p = 0; p < NUM_SEGS + 1; p++) {
        xs.push(pointsOut[p * 4]);
      }

      return Math.max(...xs) - Math.min(...xs);
    };

    // Single GMST: identical ground point → identical ECI point (no spread).
    expect(spreadOfXCoords(undefined)).toBeLessThan(1);
    // Per-sample GMST: 2 hours of Earth rotation spreads the samples by thousands of km.
    expect(spreadOfXCoords(Date.UTC(2022, 0, 1))).toBeGreaterThan(1000);
  });

  it('places missile line vertices on the WGS84 ellipsoid (row PC7)', () => {
    // Hand values: a sample at the pole, alt 0, sits at z = b = 6356.7523 km; one on the
    // equator at radius a = 6378.137 km. The old spherical lla2eci gave 6371.0088 for both.
    const radiiFor = (latDeg: number): { rxy: number; z: number }[] => {
      const lat = new Array(11).fill(latDeg);
      const lon = new Array(11).fill(25);
      const alt = new Array(11).fill(0);

      onMessage({
        data: { typ: MSG.INIT, numSegs: NUM_SEGS, objData: JSON.stringify([{ missile: true, latList: lat, lonList: lon, altList: alt }]), seqNum: 21 },
      } as unknown as Parameters<typeof onMessage>[0]);
      posted = [];
      onMessage({
        data: { typ: MSG.MISSILE_UPDATE, id: 0, simulationTime: Date.UTC(2022, 0, 1), seqNum: 21, latList: lat, lonList: lon, altList: alt },
      } as unknown as Parameters<typeof onMessage>[0]);
      // Vertices are posted relative to an anchor (float32 precision rebase); add it back.
      const { pointsOut, anchor } = posted.at(-1)!.payload as { pointsOut: Float32Array; anchor: number[] };
      const out: { rxy: number; z: number }[] = [];

      for (let p = 0; p < NUM_SEGS + 1; p++) {
        const x = pointsOut[p * 4] + anchor[0];
        const y = pointsOut[p * 4 + 1] + anchor[1];

        out.push({ rxy: Math.hypot(x, y), z: pointsOut[p * 4 + 2] + anchor[2] });
      }

      return out;
    };

    for (const v of radiiFor(90)) {
      expect(v.z).toBeCloseTo(6356.7523, 2);
      expect(v.rxy).toBeCloseTo(0, 2);
    }
    for (const v of radiiFor(0)) {
      expect(v.rxy).toBeCloseTo(6378.137, 2);
      expect(v.z).toBeCloseTo(0, 2);
    }
  });
});

// Near-equatorial, near-circular GEO element set (same one proximityOpsWorker.test.ts uses),
// epoch 2024-01-01 12:00 UTC.
const GEO_TLE1 = '1 41866U 16071A   24001.50000000  .00000000  00000-0  00000-0 0  9991';
const GEO_TLE2 = '2 41866   0.0200  90.0000 0001000   0.0000   0.0000  1.00270000    01';
const GEO_EPOCH_MS = Date.UTC(2024, 0, 1, 12);

describe('orbitCruncher worker - draw modes and edge paths', () => {
  beforeEach(() => {
    posted = [];
    globalThis.postMessage = vi.fn((payload: unknown, opts?: unknown) => {
      posted.push({ payload, opts });
    }) as unknown as typeof globalThis.postMessage;
  });

  afterEach(() => {
    // orbitType is worker-module state; leave every test on the default so ordering never matters.
    onMessage({ data: { typ: MSG.CHANGE_ORBIT_TYPE, orbitType: OrbitDrawTypes.ORBIT } } as unknown as Parameters<typeof onMessage>[0]);
    vi.restoreAllMocks();
  });

  const lastResponse = () => posted.at(-1)!.payload as { typ: number; pointsOut: Float32Array; anchor: [number, number, number]; satId: number };

  /** Absolute (anchor re-added) [x, y, z] of vertex i from an anchor-relative response. */
  const absVertex = (res: { pointsOut: Float32Array; anchor: [number, number, number] }, i: number): [number, number, number] => [
    res.anchor[0] + res.pointsOut[i * 4],
    res.anchor[1] + res.pointsOut[i * 4 + 1],
    res.anchor[2] + res.pointsOut[i * 4 + 2],
  ];

  it('routes the SGP4 wasm backend message to the shared handler and posts nothing', async () => {
    const loadSpy = vi.spyOn(Sgp4Wasm.prototype, 'load').mockRejectedValue(new Error('artifacts not deployed'));
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined);

    onMessage({
      data: { typ: SGP4_WASM_BACKEND_MSG_TYPE, backend: 'sgp4-wasm', glueUrl: '/wasm/Sgp4Prop.js', wasmUrl: '/wasm/Sgp4Prop.wasm' },
    } as unknown as Parameters<typeof onMessage>[0]);

    expect(loadSpy).toHaveBeenCalledTimes(1);
    // The wasm message is routed, not treated as an orbit request.
    expect(posted).toHaveLength(0);
    // Let the rejected load settle inside this test so the warn lands while the spy is active.
    await Promise.resolve();
    await Promise.resolve();
    expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('falling back to the TypeScript SGP4'));
  });

  it('ignores messages with an unknown typ', () => {
    onMessage({ data: { typ: 99 } } as unknown as Parameters<typeof onMessage>[0]);

    expect(posted).toHaveLength(0);
  });

  it('treats a malformed objData JSON string as an empty catalog and still posts "ready"', () => {
    expect(() =>
      onMessage({
        data: { typ: MSG.INIT, numSegs: NUM_SEGS, objData: '{not valid json', seqNum: 30 },
      } as unknown as Parameters<typeof onMessage>[0])
    ).not.toThrow();

    expect(posted.at(-1)?.payload).toBe('ready');
  });

  it('caches an explicit ignore entry and draws it as an empty orbit', () => {
    onMessage({
      data: { typ: MSG.INIT, numSegs: NUM_SEGS, objData: JSON.stringify([{ ignore: true }]), seqNum: 31 },
    } as unknown as Parameters<typeof onMessage>[0]);
    posted = [];

    onMessage({
      data: { typ: MSG.SATELLITE_UPDATE, id: 0, simulationTime: GEO_EPOCH_MS, seqNum: 31 },
    } as unknown as Parameters<typeof onMessage>[0]);

    expect(lastResponse().pointsOut.every((v) => v === 0)).toBe(true);
  });

  it('draws a GEO orbit in ECF as a tight cluster instead of the full ECI circle', () => {
    onMessage({
      data: { typ: MSG.INIT, numSegs: NUM_SEGS, objData: JSON.stringify([{ tle1: GEO_TLE1, tle2: GEO_TLE2 }]), orbitFadeFactor: 1, numberOfOrbitsToDraw: 2, seqNum: 32 },
    } as unknown as Parameters<typeof onMessage>[0]);
    posted = [];

    onMessage({
      data: { typ: MSG.SATELLITE_UPDATE, id: 0, simulationTime: GEO_EPOCH_MS, seqNum: 32, isEcfOutput: true },
    } as unknown as Parameters<typeof onMessage>[0]);

    const res = lastResponse();
    const xs: number[] = [];

    for (let i = 0; i < NUM_SEGS + 1; i++) {
      const [x, y, z] = absVertex(res, i);
      const radius = Math.hypot(x, y, z);

      // Every sample stays at geostationary altitude...
      expect(radius).toBeGreaterThan(41_000);
      expect(radius).toBeLessThan(43_500);
      xs.push(x);
    }
    // ...and in ECF a geostationary satellite barely moves (its figure-8 spans a few km),
    // while in ECI the same samples would sweep tens of thousands of km.
    expect(Math.max(...xs) - Math.min(...xs)).toBeLessThan(5000);
  });

  it('swaps in a new satrec when SATELLITE_UPDATE carries fresh TLEs', () => {
    onMessage({
      data: { typ: MSG.INIT, numSegs: NUM_SEGS, objData: JSON.stringify([{ tle1: GEO_TLE1, tle2: GEO_TLE2 }]), orbitFadeFactor: 1, seqNum: 33 },
    } as unknown as Parameters<typeof onMessage>[0]);
    posted = [];

    // Same id, but the update replaces the GEO elements with the ISS TLE.
    onMessage({
      data: { typ: MSG.SATELLITE_UPDATE, id: 0, simulationTime: Date.UTC(2008, 8, 20), seqNum: 33, tle1: TLE1, tle2: TLE2 },
    } as unknown as Parameters<typeof onMessage>[0]);

    const res = lastResponse();
    const [x, y, z] = absVertex(res, 0);

    // LEO radius proves the new satrec (not the cached GEO one) produced the points.
    expect(Math.hypot(x, y, z)).toBeLessThan(8000);
  });

  it('draws a fading trail in TRAIL mode: head vertex visible, tail transparent', () => {
    initSat(34);
    onMessage({ data: { typ: MSG.CHANGE_ORBIT_TYPE, orbitType: OrbitDrawTypes.TRAIL } } as unknown as Parameters<typeof onMessage>[0]);
    posted = [];

    onMessage({
      data: { typ: MSG.SATELLITE_UPDATE, id: 0, simulationTime: Date.UTC(2008, 8, 20), seqNum: 34 },
    } as unknown as Parameters<typeof onMessage>[0]);

    const res = lastResponse();

    expect(res.typ).toBe(MSG.RESPONSE_DATA);
    // Positions are real (non-zero somewhere)...
    expect(res.pointsOut.some((v) => v !== 0)).toBe(true);
    // ...with the trail alpha profile: only the first 1/40th of vertices carry alpha.
    expect(res.pointsOut[3]).toBeGreaterThan(0);
    expect(res.pointsOut[7]).toBe(0);
  });

  it('outputs the TRAIL in ECF when the polar view requests it', () => {
    initSat(35);
    onMessage({ data: { typ: MSG.CHANGE_ORBIT_TYPE, orbitType: OrbitDrawTypes.TRAIL } } as unknown as Parameters<typeof onMessage>[0]);
    posted = [];

    onMessage({
      data: { typ: MSG.SATELLITE_UPDATE, id: 0, simulationTime: Date.UTC(2008, 8, 20), seqNum: 35, isPolarViewEcf: true },
    } as unknown as Parameters<typeof onMessage>[0]);

    const res = lastResponse();
    const [x, y, z] = absVertex(res, 0);

    // Still a real LEO position after the ECI→ECF rotation.
    expect(Math.hypot(x, y, z)).toBeGreaterThan(6000);
    expect(Math.hypot(x, y, z)).toBeLessThan(8000);
  });

  it.each([
    ['ORBIT', OrbitDrawTypes.ORBIT],
    ['TRAIL', OrbitDrawTypes.TRAIL],
  ])('zeroes the %s vertex when propagation returns no state vector (decayed satrec)', (_label, orbitType) => {
    initSat(36);
    onMessage({ data: { typ: MSG.CHANGE_ORBIT_TYPE, orbitType } } as unknown as Parameters<typeof onMessage>[0]);
    vi.spyOn(Sgp4, 'propagate').mockReturnValue(null as never);
    posted = [];

    onMessage({
      data: { typ: MSG.SATELLITE_UPDATE, id: 0, simulationTime: Date.UTC(2008, 8, 20), seqNum: 36 },
    } as unknown as Parameters<typeof onMessage>[0]);

    expect(lastResponse().pointsOut.every((v) => v === 0)).toBe(true);
  });

  it('discards stale MISSILE_UPDATE messages (seqNum below current)', () => {
    onMessage({
      data: { typ: MSG.INIT, numSegs: NUM_SEGS, objData: JSON.stringify([{ missile: true, latList: [0], lonList: [0], altList: [100] }]), seqNum: 40 },
    } as unknown as Parameters<typeof onMessage>[0]);
    posted = [];

    onMessage({
      data: { typ: MSG.MISSILE_UPDATE, id: 0, simulationTime: GEO_EPOCH_MS, seqNum: 2 },
    } as unknown as Parameters<typeof onMessage>[0]);

    expect(posted).toHaveLength(0);
  });

  it('draws an empty orbit for a missile whose trajectory is not populated yet', () => {
    onMessage({
      data: { typ: MSG.INIT, numSegs: NUM_SEGS, objData: JSON.stringify([{ missile: true }]), seqNum: 41 },
    } as unknown as Parameters<typeof onMessage>[0]);
    posted = [];

    onMessage({
      data: { typ: MSG.MISSILE_UPDATE, id: 0, simulationTime: GEO_EPOCH_MS, seqNum: 41 },
    } as unknown as Parameters<typeof onMessage>[0]);

    const res = lastResponse();

    expect(res.typ).toBe(MSG.RESPONSE_DATA);
    expect(res.pointsOut.every((v) => v === 0)).toBe(true);
  });

  it('posts a zero buffer for an out-of-range missile id', () => {
    onMessage({
      data: { typ: MSG.INIT, numSegs: NUM_SEGS, objData: JSON.stringify([{ missile: true, latList: [0], lonList: [0], altList: [100] }]), seqNum: 42 },
    } as unknown as Parameters<typeof onMessage>[0]);
    posted = [];

    onMessage({
      data: { typ: MSG.MISSILE_UPDATE, id: 999, simulationTime: GEO_EPOCH_MS, seqNum: 42 },
    } as unknown as Parameters<typeof onMessage>[0]);

    const res = lastResponse();

    expect(res.satId).toBe(999);
    expect(res.pointsOut.every((v) => v === 0)).toBe(true);
  });
});

/*
 * Eclipse dimming in the cruncher. Synthetic TLEs built for these tests
 * (checksums computed by hand with the mod-10 rule).
 */
describe('orbitCruncher eclipse dimming', () => {
  // GEO, i = 0.05 deg, RAAN 0, argp 0, MA 180 at the 2026 March equinox
  // (2026-03-20 14:46 UTC = day 79.61528): the satellite sits on -X at epoch.
  const GEO1 = '1 90001U 26001A   26079.61528000  .00000000  00000-0  00000-0 0  9995';
  const GEO2 = '2 90001   0.0500   0.0000 0000100   0.0000 180.0000  1.00273791    18';
  // Dawn-dusk-like SSO: 700 km, i = 98.19 deg, RAAN 0, at the 2026 June solstice
  // (2026-06-21 08:24 UTC = day 172.35).
  const SSO1 = '1 90002U 26001A   26172.35000000  .00000000  00000-0  00000-0 0  9996';
  const SSO2 = '2 90002  98.1900   0.0000 0001000   0.0000   0.0000 14.58000000    10';
  const SEGS = 720;
  const ALPHA = 0.35;
  const AU = 149597870.7;

  let out: { payload: unknown }[] = [];

  beforeEach(() => {
    out = [];
    globalThis.postMessage = vi.fn((payload: unknown) => {
      out.push({ payload });
    }) as unknown as typeof globalThis.postMessage;
    // Fade factor 1 so every lit vertex has w = 1 and shadowed ones w = ALPHA.
    onMessage({
      data: {
        typ: MSG.INIT,
        numSegs: SEGS,
        objData: JSON.stringify([
          { tle1: GEO1, tle2: GEO2 },
          { tle1: SSO1, tle2: SSO2 },
        ]),
        orbitFadeFactor: 1,
        numberOfOrbitsToDraw: 1,
        seqNum: 50,
      },
    } as unknown as Parameters<typeof onMessage>[0]);
    onMessage({ data: { typ: MSG.CHANGE_ORBIT_TYPE, orbitType: OrbitDrawTypes.ORBIT } } as unknown as Parameters<typeof onMessage>[0]);
  });

  const request = (id: number, simulationTime: number, sunEci: [number, number, number], isDrawOrbitEclipse = true): Float32Array => {
    out = [];
    onMessage({
      data: { typ: MSG.SATELLITE_UPDATE, id, simulationTime, isEcfOutput: false, seqNum: 50, sunEci, isDrawOrbitEclipse, orbitEclipseAlpha: ALPHA },
    } as unknown as Parameters<typeof onMessage>[0]);

    const last = out.at(-1) as { payload: { pointsOut: Float32Array } };

    return last.payload.pointsOut;
  };

  const dimmedFlags = (points: Float32Array): boolean[] => {
    const flags: boolean[] = [];

    // Vertex SEGS repeats vertex 0 one period later; count one period only.
    for (let i = 0; i < SEGS; i++) {
      flags.push(Math.abs(points[i * 4 + 3] - ALPHA) < 1e-6);
    }

    return flags;
  };

  it('dims one contiguous ~70 min arc for GEO at equinox midnight', () => {
    // March equinox: Sun at RA 0h, dec 0 -> unit +X (TEME vs J2000 offset is ~0.3 deg).
    const points = request(0, Date.UTC(2026, 2, 20, 14, 46, 0), [AU, 0, 0]);
    const flags = dimmedFlags(points);
    const dimmed = flags.filter(Boolean).length;
    // Cyclic run count: number of lit -> dimmed transitions around the loop.
    let runs = 0;

    for (let i = 0; i < SEGS; i++) {
      if (flags[i] && !flags[(i + SEGS - 1) % SEGS]) {
        runs++;
      }
    }

    // Step = 1436.07 min / 720 = 1.9945 min. Expected shadow arc for a cylinder of
    // radius 6378.14 km at r = 42164 km: 2 * asin(6378.14 / 42164) = 17.40 deg of
    // 360 deg -> 0.04834 * 1436.07 min = 69.4 min.
    const stepMin = 1436.07 / SEGS;

    expect(runs).toBe(1);
    expect(dimmed * stepMin).toBeGreaterThan(69.4 - 10);
    expect(dimmed * stepMin).toBeLessThan(69.4 + 10);
  });

  it('dims nothing for a high-beta dawn-dusk SSO at the June solstice', () => {
    // June solstice: Sun at RA 90 deg, dec 23.44 deg -> (0, cos 23.44, sin 23.44).
    // Orbit normal for RAAN 0, i 98.19: (0, -sin i, cos i) = (0, -0.9898, -0.1425).
    // sin(beta) = -0.9081 - 0.0567 = -0.9648, so the closest approach to the shadow
    // axis is r * |sin beta| = 7078 * 0.9648 = 6829 km > 6378 km: never shadowed.
    const sun: [number, number, number] = [0, AU * 0.917477, AU * 0.397777];
    const points = request(1, Date.UTC(2026, 5, 21, 8, 24, 0), sun);

    expect(dimmedFlags(points).filter(Boolean)).toHaveLength(0);
  });

  it('dims nothing when isDrawOrbitEclipse is false', () => {
    const points = request(0, Date.UTC(2026, 2, 20, 14, 46, 0), [AU, 0, 0], false);

    expect(dimmedFlags(points).filter(Boolean)).toHaveLength(0);
  });
});

describe('orbitCruncher worker - SATELLITE_TLE_BATCH', () => {
  beforeEach(() => {
    posted = [];
    globalThis.postMessage = vi.fn((payload: unknown, opts?: unknown) => {
      posted.push({ payload, opts });
    }) as unknown as typeof globalThis.postMessage;
  });

  type Msg = Parameters<typeof onMessage>[0];
  type Resp = { typ: number; pointsOut: Float32Array; anchor: [number, number, number]; satId: number };

  const initGeoCatalog = (n: number, seqNum: number) => {
    onMessage({
      data: { typ: MSG.INIT, numSegs: NUM_SEGS, objData: JSON.stringify(Array.from({ length: n }, () => ({ tle1: GEO_TLE1, tle2: GEO_TLE2 }))), orbitFadeFactor: 1, seqNum },
    } as unknown as Msg);
    posted = [];
  };

  const lastPoints = (): Float32Array => (posted.at(-1)!.payload as Resp).pointsOut.slice();

  const orbitRadius = (id: number, seqNum: number): number => {
    posted = [];
    onMessage({ data: { typ: MSG.SATELLITE_UPDATE, id, simulationTime: Date.UTC(2008, 8, 20), seqNum } } as unknown as Msg);
    const res = posted.at(-1)!.payload as Resp;

    return Math.hypot(res.anchor[0] + res.pointsOut[0], res.anchor[1] + res.pointsOut[1], res.anchor[2] + res.pointsOut[2]);
  };

  it('replaces the elements for many ids without posting any message', () => {
    initGeoCatalog(3, 60);

    onMessage({ data: { typ: MSG.SATELLITE_TLE_BATCH, ids: [0, 2], tle1s: [TLE1, TLE1], tle2s: [TLE2, TLE2], seqNum: 60 } } as unknown as Msg);

    expect(posted).toHaveLength(0);
    // Batched ids are now LEO; the untouched id is still GEO.
    expect(orbitRadius(0, 60)).toBeLessThan(8000);
    expect(orbitRadius(2, 60)).toBeLessThan(8000);
    expect(orbitRadius(1, 60)).toBeGreaterThan(40000);
  });

  it('gives the same orbit as a single SATELLITE_UPDATE carrying the same elements', () => {
    initGeoCatalog(2, 61);

    onMessage({ data: { typ: MSG.SATELLITE_TLE_BATCH, ids: [0], tle1s: [TLE1], tle2s: [TLE2], seqNum: 61 } } as unknown as Msg);
    posted = [];
    onMessage({ data: { typ: MSG.SATELLITE_UPDATE, id: 0, simulationTime: Date.UTC(2008, 8, 20), seqNum: 61 } } as unknown as Msg);
    const viaBatch = lastPoints();

    posted = [];
    onMessage({ data: { typ: MSG.SATELLITE_UPDATE, id: 1, simulationTime: Date.UTC(2008, 8, 20), seqNum: 61, tle1: TLE1, tle2: TLE2 } } as unknown as Msg);
    const viaSingle = lastPoints();

    expect(Array.from(viaBatch)).toEqual(Array.from(viaSingle));
  });

  it('skips out-of-range and negative ids but still applies the valid ones', () => {
    initGeoCatalog(2, 62);

    expect(() =>
      onMessage({ data: { typ: MSG.SATELLITE_TLE_BATCH, ids: [-1, 99, 1], tle1s: [TLE1, TLE1, TLE1], tle2s: [TLE2, TLE2, TLE2], seqNum: 62 } } as unknown as Msg)
    ).not.toThrow();

    expect(orbitRadius(1, 62)).toBeLessThan(8000);
  });

  it('keeps the previous satrec for an entry with bad elements and continues with the rest', () => {
    initGeoCatalog(2, 63);

    expect(() =>
      onMessage({ data: { typ: MSG.SATELLITE_TLE_BATCH, ids: [0, 1], tle1s: ['not a tle', TLE1], tle2s: ['garbage', TLE2], seqNum: 63 } } as unknown as Msg)
    ).not.toThrow();

    expect(orbitRadius(0, 63)).toBeGreaterThan(40000);
    expect(orbitRadius(1, 63)).toBeLessThan(8000);
  });

  it('discards a stale batch (seqNum below current)', () => {
    initGeoCatalog(1, 70);

    onMessage({ data: { typ: MSG.SATELLITE_TLE_BATCH, ids: [0], tle1s: [TLE1], tle2s: [TLE2], seqNum: 5 } } as unknown as Msg);

    expect(orbitRadius(0, 70)).toBeGreaterThan(40000);
  });

  it('is a no-op for an empty batch', () => {
    initGeoCatalog(1, 71);

    expect(() => onMessage({ data: { typ: MSG.SATELLITE_TLE_BATCH, ids: [], tle1s: [], tle2s: [], seqNum: 71 } } as unknown as Msg)).not.toThrow();

    expect(posted).toHaveLength(0);
    expect(orbitRadius(0, 71)).toBeGreaterThan(40000);
  });
});
