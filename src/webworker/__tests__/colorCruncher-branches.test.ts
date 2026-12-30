import { CameraType } from '@app/engine/camera/camera-type';
import { type ColorDataArrays, CountryCode, MissionCategory, ObjFlags, SourceCode } from '@app/engine/rendering/color-worker/color-data-arrays';
import { vi } from 'vitest';

const MSG = { INIT_CATALOG: 0, UPDATE_DYNAMIC: 3, UPDATE_SETTINGS: 5, UPDATE_PARAMS: 6, FORCE_RECOLOR: 7, UPDATE_OBJ_TYPE_FLAGS: 8, UPDATE_COLOR_THEME: 9 } as const;

interface Obj {
  type: number;
  flags?: number;
  vmag?: number;
  temp?: number;
  active?: number;
  conf?: number;
  errorKm?: number;
  epochDay?: number;
}

/** Age of every element set here; the measured errors are for data of this age. */
const AGE_DAYS = 2;

const catalogOf = (objs: Obj[]): ColorDataArrays => {
  const n = objs.length;

  return {
    type: Int8Array.from(objs.map((o) => o.type)),
    objFlags: Uint8Array.from(objs.map((o) => o.flags ?? ObjFlags.NONE)),
    country: Uint8Array.from(objs.map(() => CountryCode.US)),
    source: Uint8Array.from(objs.map(() => SourceCode.OTHER)),
    apogee: new Float32Array(n).fill(510),
    perigee: new Float32Array(n).fill(500),
    inclination: new Float32Array(n),
    eccentricity: new Float32Array(n),
    rcs: new Float32Array(n).fill(NaN),
    status: new Uint8Array(n),
    vmag: Float32Array.from(objs.map((o) => o.vmag ?? NaN)),
    mission: Uint8Array.from(objs.map(() => MissionCategory.UNKNOWN)),
    tle1EpochYear: new Uint8Array(n).fill(27),
    tle1EpochDay: Float32Array.from(objs.map((o) => o.epochDay ?? 1)),
    tle1Confidence: Uint8Array.from(objs.map((o) => o.conf ?? 0)),
    bstar: new Float32Array(n),
    measuredErrorKm: Float32Array.from(objs.map((o) => o.errorKm ?? 0.5)),
    measuredErrorInterval: new Float32Array(n).fill(AGE_DAYS),
    starColorTemp: Float32Array.from(objs.map((o) => o.temp ?? 0)),
    specialColor: new Float32Array(n * 4),
    active: Uint8Array.from(objs.map((o) => o.active ?? 1)),
    numObjects: n,
  };
};

let posted: unknown[] = [];

const dispatch = (data: Record<string, unknown>) => {
  (globalThis.onmessage as (m: { data: unknown }) => void)({ data });
};

const settingsWith = (over: Record<string, unknown>) => ({
  cameraType: 0,
  isShowPayloads: true,
  isShowRocketBodies: true,
  isShowDebris: true,
  isDisableLaunchSites: false,
  isDisableSensors: false,
  isSensorManagerLoaded: false,
  sensorType: 0,
  maxZoomDistance: 100000,
  isMissileSimulatorEnabled: true,
  transparent: [1, 1, 1, 0.1],
  ...over,
});

const THEME = {
  confidenceHi: [0, 1, 0, 1],
  confidenceMed: [1, 1, 0, 1],
  confidenceLow: [1, 0, 0, 1],
  sensor: [0, 0, 1, 1],
  facility: [0.1, 0.2, 0.3, 1],
  missile: [0.4, 0.5, 0.6, 1],
  missileInview: [0.7, 0.8, 0.9, 1],
  deselected: [0.25, 0.25, 0.25, 0.5],
};

/** Load the worker, push a catalog + state, recolor and return the output. */
const colorize = async (objs: Obj[], opts: { settings?: Record<string, unknown>; flags?: Record<string, boolean>; inView?: number[]; scheme?: string } = {}) => {
  await import('@app/webworker/colorCruncher');
  dispatch({ typ: MSG.INIT_CATALOG, catalogData: catalogOf(objs), seqNum: 1 });
  dispatch({ typ: MSG.UPDATE_SETTINGS, settingsFlags: settingsWith(opts.settings ?? {}) });
  dispatch({ typ: 1, schemeId: opts.scheme ?? 'ObjectTypeColorScheme', isGroupScheme: false });
  dispatch({ typ: MSG.UPDATE_PARAMS, params: { year: 27, jday: 1 + AGE_DAYS } });
  dispatch({ typ: MSG.UPDATE_OBJ_TYPE_FLAGS, objectTypeFlags: opts.flags ?? {} });
  dispatch({ typ: MSG.UPDATE_COLOR_THEME, colorTheme: THEME });
  dispatch({
    typ: MSG.UPDATE_DYNAMIC,
    inViewData: Int8Array.from(opts.inView ?? objs.map(() => 0)),
    inSunData: Int8Array.from(objs.map(() => 1)),
    satVel: new Float32Array(objs.length * 3),
    dotsOnScreen: objs.length,
  });
  posted = [];
  dispatch({ typ: MSG.FORCE_RECOLOR });

  const res = posted.filter((p): p is { colorData: Float32Array; pickableData: Int8Array } => typeof p === 'object' && p !== null && 'colorData' in p).at(-1)!;
  const px = (i: number) => ({ rgba: Array.from(res.colorData.slice(i * 4, i * 4 + 4)).map((v) => Math.round(v * 100) / 100), pick: res.pickableData[i] });

  return { res, px };
};

describe('colorCruncher branches', () => {
  beforeEach(() => {
    posted = [];
    globalThis.postMessage = vi.fn((payload: unknown) => {
      posted.push(payload);
    }) as unknown as typeof globalThis.postMessage;
  });

  describe('checkFacility', () => {
    it('hides agency and operator facility types (deselected, not pickable)', async () => {
      const { px } = await colorize([{ type: 15 }, { type: 19 }]);

      expect(px(0)).toEqual({ rgba: [0.25, 0.25, 0.25, 0.5], pick: 0 });
      expect(px(1)).toEqual({ rgba: [0.25, 0.25, 0.25, 0.5], pick: 0 });
    });

    it('draws launch sites with the facility theme color and makes them pickable', async () => {
      const { px } = await colorize([{ type: 16 }, { type: 17 }, { type: 18 }], { flags: { facility: true } });

      for (const i of [0, 1, 2]) {
        expect(px(i)).toEqual({ rgba: [0.1, 0.2, 0.3, 1], pick: 1 });
      }
    });

    it('deselects launch sites when launch sites are disabled', async () => {
      const { px } = await colorize([{ type: 16 }], { settings: { isDisableLaunchSites: true } });

      expect(px(0).pick).toBe(0);
      expect(px(0).rgba).toEqual([0.25, 0.25, 0.25, 0.5]);
    });

    it('deselects launch sites when the facility flag is off', async () => {
      const { px } = await colorize([{ type: 17 }], { flags: { facility: false } });

      expect(px(0).pick).toBe(0);
    });

    it('deselects launch sites in planetarium view', async () => {
      const { px } = await colorize([{ type: 18 }], { settings: { cameraType: CameraType.PLANETARIUM } });

      expect(px(0).pick).toBe(0);
    });
  });

  describe('missileColor', () => {
    const M = ObjFlags.IS_MISSILE;

    it('makes inactive missiles fully transparent and unpickable', async () => {
      const { px } = await colorize([{ type: 0, flags: M, active: 0 }]);

      expect(px(0)).toEqual({ rgba: [0, 0, 0, 0], pick: 0 });
    });

    it('colors an out-of-view active missile with the missile theme', async () => {
      const { px } = await colorize([{ type: 0, flags: M }], { flags: { missile: true } });

      expect(px(0)).toEqual({ rgba: [0.4, 0.5, 0.6, 1], pick: 1 });
    });

    it('deselects an out-of-view missile when the missile flag is off', async () => {
      const { px } = await colorize([{ type: 0, flags: M }], { flags: { missile: false } });

      expect(px(0).pick).toBe(0);
    });

    it('colors an in-view missile with the in-view theme', async () => {
      const { px } = await colorize([{ type: 0, flags: M }], { inView: [1], flags: { missileInview: true } });

      expect(px(0)).toEqual({ rgba: [0.7, 0.8, 0.9, 1], pick: 1 });
    });

    it('deselects an in-view missile when the in-view flag is off', async () => {
      const { px } = await colorize([{ type: 0, flags: M }], { inView: [1], flags: { missileInview: false } });

      expect(px(0).pick).toBe(0);
    });
  });

  describe('colorTempToRgba via star colors', () => {
    const star = (temp: number, vmag: number): Obj => ({ type: 0, flags: ObjFlags.IS_STAR, temp, vmag });
    const allStars = { starLow: true, starMed: true, starHi: true };

    it('renders a cool star (3000 K) red-dominant with a blue channel above zero', async () => {
      const { px } = await colorize([star(3000, 1)], { flags: allStars });
      const [r, g, b] = px(0).rgba;

      expect(r).toBe(1);
      expect(r).toBeGreaterThan(g);
      expect(g).toBeGreaterThan(b);
      expect(b).toBeGreaterThan(0);
    });

    it('clamps very cool temperatures to a zero blue channel', async () => {
      const { px } = await colorize([star(1500, 1)], { flags: allStars });

      expect(px(0).rgba[2]).toBe(0);
    });

    it('renders a hot star (20000 K) blue-dominant', async () => {
      const { px } = await colorize([star(20000, 1)], { flags: allStars });
      const [r, g, b] = px(0).rgba;

      expect(b).toBe(1);
      expect(b).toBeGreaterThan(r);
      expect(g).toBeGreaterThan(r);
    });

    it('scales brightness down with magnitude and floors it at 0.08', async () => {
      const { px } = await colorize([star(5800, -1), star(5800, 3), star(5800, 7)], { flags: allStars });

      expect(px(0).rgba[3]).toBe(1);
      expect(px(1).rgba[3]).toBeCloseTo(0.65 ** 4, 1);
      expect(px(2).rgba[3]).toBeCloseTo(0.08, 2);
    });

    it('hides stars of a disabled magnitude band', async () => {
      const { px } = await colorize([star(5800, 1), star(5800, 4), star(5800, 5)], { flags: { starLow: false, starMed: false, starHi: false } });

      expect([px(0).pick, px(1).pick, px(2).pick]).toEqual([0, 0, 0]);
    });
  });

  describe('confidenceScheme', () => {
    const conf = (c: number, extra: Partial<Obj> = {}): Obj => ({ type: 1, conf: c, ...extra });
    const run = (objs: Obj[], flags: Record<string, boolean> = {}, settings: Record<string, unknown> = {}) => colorize(objs, { scheme: 'ConfidenceColorScheme', flags, settings });

    it('colors by the position error, and gives high only to sources that track the object', async () => {
      const { px } = await run([
        conf(9, { errorKm: 0.5 }),
        conf(7, { errorKm: 1 }),
        conf(6, { errorKm: 0.5 }),
        conf(9, { errorKm: 5 }),
        conf(9, { errorKm: 11 }),
        conf(0, { errorKm: 11 }),
      ]);

      expect(px(0)).toEqual({ rgba: [0, 1, 0, 1], pick: 1 });
      expect(px(1)).toEqual({ rgba: [0, 1, 0, 1], pick: 1 });
      expect(px(2)).toEqual({ rgba: [1, 1, 0, 1], pick: 1 });
      expect(px(3)).toEqual({ rgba: [1, 1, 0, 1], pick: 1 });
      expect(px(4)).toEqual({ rgba: [1, 0, 0, 1], pick: 1 });
      expect(px(5)).toEqual({ rgba: [1, 0, 0, 1], pick: 1 });
    });

    it('deselects an object without an epoch, whose error is not known', async () => {
      const { px } = await run([conf(9, { epochDay: 0 })]);

      expect(px(0)).toEqual({ rgba: [0.25, 0.25, 0.25, 0.5], pick: 0 });
    });

    it('deselects each band when its flag is off', async () => {
      const { px } = await run([conf(8), conf(5), conf(1, { errorKm: 50 })], { confidenceHi: false, confidenceMed: false, confidenceLow: false });

      expect([px(0).pick, px(1).pick, px(2).pick]).toEqual([0, 0, 0]);
      expect(px(0).rgba).toEqual([0.25, 0.25, 0.25, 0.5]);
    });

    it('colors stars, markers, sensors and missiles by their own rules, not confidence', async () => {
      const { px } = await run(
        [
          conf(8, { flags: ObjFlags.IS_MARKER }),
          conf(8, { flags: ObjFlags.IS_SENSOR }),
          conf(8, { flags: ObjFlags.IS_MISSILE }),
          conf(8, { flags: ObjFlags.IS_STAR, temp: 5800, vmag: 1 }),
        ],
        { missile: true, starLow: true, starMed: true, starHi: true }
      );

      expect(px(0)).toEqual({ rgba: [1, 0, 0, 1], pick: 0 });
      expect(px(1)).toEqual({ rgba: [0, 0, 1, 1], pick: 1 });
      expect(px(2)).toEqual({ rgba: [0.4, 0.5, 0.6, 1], pick: 1 });
      expect(px(3).pick).toBe(1);
    });

    it('hides launch-site facility types', async () => {
      const { px } = await run([{ type: 15, conf: 8 }]);

      expect(px(0).pick).toBe(0);
    });
  });
});
