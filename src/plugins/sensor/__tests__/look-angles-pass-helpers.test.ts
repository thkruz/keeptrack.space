import { SatMath } from '@app/app/analysis/sat-math';
import { TearrType } from '@app/app/sensors/sensor-math';
import { LookAnglesPlugin, lookSpanSeconds } from '@app/plugins/sensor/look-angles-plugin';
import { MultiSensorLookAnglesPlugin } from '@app/plugins/sensor/multi-sensor-look-angles-plugin';
import { vi } from 'vitest';

// Private statics are reached through a cast.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const L = LookAnglesPlugin as any;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const M = MultiSensorLookAnglesPlugin as any;

const START = Date.UTC(2026, 0, 1, 12, 0, 0);
const iso = (ms: number): string => new Date(ms).toISOString().replace('T', ' ').slice(0, 19);

describe('LookAnglesPlugin.searchPassBack_', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('walks back in 5 s steps until the object leaves view, tracking the highest elevation', () => {
    // In view for the 3 samples before start (5, 10, 15 s back), out at 20 s back.
    const aerAt = (ms: number) => {
      const back = (START - ms) / 1000;

      return { el: back === 10 ? 40 : 10 + back, az: 100 + back, rng: 500 + back };
    };

    vi.spyOn(SatMath, 'checkIsInView').mockImplementation(((_s: unknown, aer: { el: number }) => aer.el !== -1) as never);
    const getAer = (ms: number) => ((START - ms) / 1000 >= 20 ? { el: -1, az: 0, rng: 0 } : aerAt(ms));
    const result = L.searchPassBack_(START, 5000, getAer, {}, { el: 12, az: 90, rng: 800 });

    expect(result.outMs).toBe(START - 20_000);
    expect(result.earliestInMs).toBe(START - 15_000);
    expect(result.peak).toEqual({ ms: START - 10_000, el: 40, rng: 510, az: 110 });
  });

  it('keeps the start sample as the peak when nothing earlier is higher, and reports no exit when the pass never ends', () => {
    vi.spyOn(SatMath, 'checkIsInView').mockReturnValue(true);
    const result = L.searchPassBack_(START, 5000, () => ({ el: 5, az: 1, rng: 2 }), {}, { el: 12, az: 90, rng: 800 });

    expect(result.outMs).toBeNull();
    // 30 min / 5 s = 360 steps back
    expect(result.earliestInMs).toBe(START - 30 * 60 * 1000);
    expect(result.peak).toEqual({ ms: START, el: 12, rng: 800, az: 90 });
  });

  it('uses -90 as the start elevation when the row has none, and ignores null elevations', () => {
    vi.spyOn(SatMath, 'checkIsInView').mockReturnValue(true);
    const result = L.searchPassBack_(START, 600_000, () => ({ el: null, az: 1, rng: 2 }), {}, { az: 90, rng: 800 });

    expect(result.peak.el).toBe(-90);
    expect(result.peak.ms).toBe(START);
  });
});

describe('LookAnglesPlugin.replaceStalePeak_', () => {
  const peak = { ms: START - 60_000, el: 61, rng: 700, az: 200 };

  it('replaces a stale Max El first row with the true peak', () => {
    const looks = [
      { time: iso(START), type: TearrType.MAX_EL, el: 30, az: 1, rng: 2, maskLimited: true },
      { time: iso(START + 600_000), type: TearrType.SET, el: 0, az: 3, rng: 4 },
    ];

    L.replaceStalePeak_(looks, peak, START);

    expect(looks).toHaveLength(2);
    expect(looks[0]).toMatchObject({ type: TearrType.MAX_EL, el: 61, rng: 700, az: 200, maskLimited: false });
    expect(Date.parse(`${looks[0].time.replace(' ', 'T')}Z`)).toBe(peak.ms);
    expect(looks[1].type).toBe(TearrType.SET);
  });

  it('turns a Max El and Set first row into a true peak followed by a plain Set row', () => {
    const looks = [{ time: iso(START + 1000), type: TearrType.MAX_EL_AND_SET, el: 30, az: 1, rng: 2 }];

    L.replaceStalePeak_(looks, peak, START);

    expect(looks).toHaveLength(2);
    expect(looks[0]).toMatchObject({ type: TearrType.MAX_EL, el: 61 });
    expect(looks[1]).toMatchObject({ type: TearrType.SET, el: 30 });
  });

  it('leaves the rows alone when the first row is not within 2 s of the start', () => {
    const looks = [{ time: iso(START + 5000), type: TearrType.MAX_EL, el: 30, az: 1, rng: 2 }];
    const before = JSON.stringify(looks);

    L.replaceStalePeak_(looks, peak, START);

    expect(JSON.stringify(looks)).toBe(before);
  });

  it('leaves the rows alone for a non-peak first row or when the peak is the start sample', () => {
    const rise = [{ time: iso(START), type: TearrType.RISE, el: 5, az: 1, rng: 2 }];
    const stale = [{ time: iso(START), type: TearrType.MAX_EL, el: 30, az: 1, rng: 2 }];

    L.replaceStalePeak_(rise, peak, START);
    L.replaceStalePeak_(stale, { ...peak, ms: START }, START);

    expect(rise[0].type).toBe(TearrType.RISE);
    expect(stale[0].el).toBe(30);
  });

  it('does nothing for an empty list', () => {
    const looks: unknown[] = [];

    L.replaceStalePeak_(looks, peak, START);

    expect(looks).toEqual([]);
  });
});

describe('appendMeasureCells_', () => {
  const cellTexts = (tr: HTMLTableRowElement) => Array.from(tr.cells).map((c) => c.textContent);

  it('LookAnglesPlugin writes el to 1 dp, az and range to 0 dp, and Unknown for nulls', () => {
    const tr = document.createElement('tr');

    L.appendMeasureCells_(tr, { el: 12.345, az: 200.6, rng: 1234.5 });
    expect(cellTexts(tr)).toEqual(['12.3', '201', '1235']);

    const empty = document.createElement('tr');

    L.appendMeasureCells_(empty, { el: null, az: undefined, rng: null });
    expect(cellTexts(empty)).toEqual(['Unknown', 'Unknown', 'Unknown']);
  });

  it('MultiSensorLookAnglesPlugin does the same with the N/A label', () => {
    const tr = document.createElement('tr');

    M.appendMeasureCells_(tr, { el: 0, az: 0.4, rng: 7.5 });
    expect(cellTexts(tr)).toEqual(['0.0', '0', '8']);

    const empty = document.createElement('tr');

    M.appendMeasureCells_(empty, { el: null, az: null, rng: null });
    expect(new Set(cellTexts(empty)).size).toBe(1);
    expect(cellTexts(empty)[0]).not.toBe('');
    expect(cellTexts(empty)[0]).not.toBe('Unknown');
  });
});

describe('lookSpanSeconds', () => {
  const timeManager = { simulationTimeObj: new Date(START) } as never;
  const oem = (stop: number) => ({ header: { STOP_TIME: new Date(stop) } }) as never;

  it('uses the configured number of days for a normal satellite', () => {
    expect(lookSpanSeconds({} as never, false, timeManager, 2)).toBe(2 * 86_400);
    expect(lookSpanSeconds({} as never, false, timeManager, 0.5)).toBe(43_200);
  });

  it('runs to the ephemeris stop time for an OEM satellite', () => {
    expect(lookSpanSeconds(oem(START + 90_000), true, timeManager, 2)).toBe(90);
  });

  it('never goes negative once the ephemeris has ended', () => {
    expect(lookSpanSeconds(oem(START - 5000), true, timeManager, 2)).toBe(0);
  });
});

describe('LookAnglesPlugin.pushLookByType_', () => {
  const sample = (type: TearrType, extra: Record<string, unknown> = {}) => ({ time: 't', az: 1, el: 2, rng: 3, objName: 'S', type, ...extra });

  it.each([
    ['RISE', TearrType.RISE, true, false],
    ['SET', TearrType.SET, true, false],
    ['MAX_EL', TearrType.MAX_EL, false, true],
  ])('appends one %s row and sets the max-elevation flag accordingly', (_name, type, flagBefore, flagAfter) => {
    const looks: unknown[] = [];
    const row = sample(type);

    expect(L.pushLookByType_(looks, row, flagBefore)).toBe(flagAfter);
    expect(looks).toEqual([row]);
  });

  it('splits RISE_AND_MAX_EL into a rise row that keeps the mask flag and a max-el row that drops it', () => {
    const looks: Array<{ type: TearrType; maskLimited?: boolean }> = [];

    expect(L.pushLookByType_(looks, sample(TearrType.RISE_AND_MAX_EL, { maskLimited: true }), false)).toBe(true);
    expect(looks.map((l) => l.type)).toEqual([TearrType.RISE, TearrType.MAX_EL]);
    expect(looks.map((l) => l.maskLimited)).toEqual([true, false]);
  });

  it('splits MAX_EL_AND_SET into a max-el row without the mask flag followed by a set row, and clears the flag', () => {
    const looks: Array<{ type: TearrType; maskLimited?: boolean }> = [];

    expect(L.pushLookByType_(looks, sample(TearrType.MAX_EL_AND_SET, { maskLimited: true }), true)).toBe(false);
    expect(looks.map((l) => l.type)).toEqual([TearrType.MAX_EL, TearrType.SET]);
    expect(looks.map((l) => l.maskLimited)).toEqual([false, true]);
  });

  it.each([true, false])('appends other samples unchanged and keeps the flag at %s', (flag) => {
    const looks: unknown[] = [];
    const row = sample(undefined as unknown as TearrType);

    expect(L.pushLookByType_(looks, row, flag)).toBe(flag);
    expect(looks).toEqual([row]);
  });
});
