/**
 * A maneuvered copy is an orbit fitted at its burn (keeptrack-space-pro #1015). Before the burn the satellite was
 * still on its old orbit, so no tool may search or list the copy there.
 */
import { type BestPassDeps, findPassesForSat } from '@app/app/analysis/best-pass-calculator';
import { PluginRegistry } from '@app/engine/core/plugin-registry';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { SatMath } from '@app/engine/math/sat-math';
import { getEl } from '@app/engine/utils/get-el';
import { findPolarPasses } from '@app/plugins/polar-plot/polar-plot-pass';
import { buildConjunctionState } from '@app/plugins/reports/conjunction-report-core';
import { ReportsPlugin } from '@app/plugins/reports/reports';
import { buildReportHeader } from '@app/plugins/reports/reports-core';
import { SatInfoBox } from '@app/plugins/sat-info-box/sat-info-box';
import { LookAnglesPlugin } from '@app/plugins/sensor/look-angles-plugin';
import { MultiSensorLookAnglesPlugin } from '@app/plugins/sensor/multi-sensor-look-angles-plugin';
import { SatelliteTimeline } from '@app/plugins/timeline-satellite/satellite-timeline';
import { SensorTimeline } from '@app/plugins/timeline-sensor/sensor-timeline';
import { VisibleTonight } from '@app/plugins/visible-tonight/visible-tonight';
import { SensorMath, type TearrData } from '@keeptrack/plugin-api/analysis';
import { provideCapabilityForTest } from '@keeptrack/plugin-api/testing';
import { defaultSat, defaultSensor } from '@test/environment/apiMocks';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { websiteInit } from '@test/generic-tests';
import { Satellite } from 'ootk';
import { vi } from 'vitest';

const HOUR = 3600_000;
const CLOCK = Date.UTC(2022, 7, 10, 0);
const BURN = CLOCK + 3 * HOUR + 20_000;
// biome-ignore lint/suspicious/noExplicitAny: private members under test
type Any = any;

const copyOf = (sccNum: string): Satellite => {
  const copy = new Satellite({ tle1: defaultSat.tle1, tle2: defaultSat.tle2, name: 'Copy' });

  copy.sccNum = sccNum;

  return copy;
};

/** In view for the first ten minutes of every hour. */
const deps: BestPassDeps = {
  baseTimeMs: CLOCK,
  getRae: (date) => ({ az: 10, el: date.getTime() % HOUR < 600_000 ? 40 : -10, rng: 1000 }) as never,
  checkIsInView: (_sensor, rae) => (rae.el as number) > 0,
  sunEciKm: () => ({ x: 1, y: 0, z: 0 }) as never,
};
const satrec = { no: (2 * Math.PI) / 60 } as never; // one revolution an hour

describe('a maneuvered copy before its burn', () => {
  let dispose: () => void;

  beforeEach(() => {
    setupStandardEnvironment();
    PluginRegistry.addPlugin({ id: 'ManeuverPlugin' } as never);
    dispose = provideCapabilityForTest('ManeuverPlugin', 'burnHistory', {
      getBurnChain: (scc: string) => (scc === '90000' ? { records: [{ epochMs: BURN - HOUR }, { epochMs: BURN }] } : null),
    });
    ServiceLocator.getTimeManager().simulationTimeObj = new Date(CLOCK);
    vi.spyOn(ServiceLocator.getTimeManager(), 'getOffsetTimeObj').mockImplementation((offset: number) => new Date(CLOCK + offset));
  });

  afterEach(() => {
    dispose();
    PluginRegistry.unregisterAllPlugins();
    vi.restoreAllMocks();
  });

  it('pass searches start at the burn and still end at the same time', () => {
    const search = (notBeforeMs: number | null) =>
      findPassesForSat('90000', satrec, defaultSensor, { lengthDays: 0.25, intervalSec: 30, notBeforeMs }, deps).passes.map((p) => (p.START_DTG as number) / HOUR - CLOCK / HOUR);

    expect(search(null).map(Math.round)).toEqual([0, 1, 2, 3, 4, 5]);
    // The pass under way at the burn counts from the burn on.
    expect(search(BURN).map(Math.round)).toEqual([3, 4, 5]);
    expect(search(BURN)[0]).toBeGreaterThanOrEqual((BURN - CLOCK) / HOUR);
    expect(search(CLOCK + 7 * HOUR)).toEqual([]);
  });

  it('the polar plot skips the passes before the burn', () => {
    const passes = findPolarPasses('90000', satrec, defaultSensor, deps, { windowDays: 0.25, maxPasses: 10, notBeforeMs: BURN });

    expect(passes.length).toBeGreaterThan(0);
    expect(Math.min(...passes.map((pass) => pass.aos.getTime()))).toBeGreaterThanOrEqual(BURN);
  });

  it('keeps the rest of a contact that is under way at the burn', () => {
    const burn = CLOCK + 3 * HOUR + 300_000;
    const search = (options: object) => findPassesForSat('90000', satrec, defaultSensor, { lengthDays: 0.25, intervalSec: 30, notBeforeMs: burn, ...options }, deps).passes;

    for (const options of [{}, { includeClippedPasses: true }]) {
      const [first, second] = search(options);

      expect(first.START_DTG).toBe(burn);
      expect(first.TIME_IN_COVERAGE_SECONDS as number).toBeGreaterThan(290);
      expect(first.TIME_IN_COVERAGE_SECONDS as number).toBeLessThanOrEqual(300);
      expect(new Date(second.START_DTG as number).getUTCHours()).toBe(4);
    }
    expect(findPolarPasses('90000', satrec, defaultSensor, deps, { windowDays: 0.25, maxPasses: 10, notBeforeMs: burn })[0].aos.getTime()).toBe(burn);
  });

  it('report tables start on the next whole minute after the burn, and the header says so', () => {
    const plugin = new ReportsPlugin() as Any;

    plugin.getStartTime_ = () => new Date(CLOCK);
    expect(plugin.buildContext_(copyOf('90000')).options.startTime.getTime()).toBe(CLOCK + 3 * HOUR + 60_000);
    expect(plugin.buildContext_(copyOf('00005')).options.startTime.getTime()).toBe(CLOCK);
    expect(buildReportHeader('t', copyOf('90000'), null, new Date(CLOCK), (key) => key)).toContain(`header.validFrom: ${new Date(BURN).toISOString()}`);
    expect(buildReportHeader('t', copyOf('00005'), null, new Date(CLOCK), (key) => key)).not.toContain('validFrom');
  });

  it('the encounter search leaves out approaches before the burn of either object', () => {
    const plugin = new ReportsPlugin() as Any;
    const other = copyOf('00006');

    // An orbit in another plane, so the pair has a closest approach every half revolution.
    other.tle2 = `${defaultSat.tle2.slice(0, 17)}200.0000${defaultSat.tle2.slice(25)}` as never;
    const pair = { primary: copyOf('90000'), secondary: new Satellite({ tle1: other.tle1, tle2: other.tle2, name: 'Other' }) };
    const env = plugin.buildAnalysisEnv_({ generatedAt: new Date(CLOCK) });
    const search = (input: typeof pair) => buildConjunctionState({ ...input, env, halfWidthSec: 6 * 3600 });

    for (const state of [search(pair), search({ primary: pair.secondary, secondary: pair.primary })]) {
      expect(state.encounter!.tcaMs).toBeGreaterThanOrEqual(BURN);
      expect(state.encounter!.searchWindow.startIso).toBe(new Date(BURN).toISOString());
      expect(state.notes.join()).toContain('is searched from the last burn, 2022-08-10 03:00:20');
    }
    expect(buildConjunctionState({ ...pair, env, halfWidthSec: 2 * 3600 }).encounter).toBeNull();
    expect(search({ primary: copyOf('00005'), secondary: pair.secondary }).encounter!.searchWindow.startIso).toBe(new Date(CLOCK - 6 * HOUR).toISOString());
  });

  it('look angles for one and for many sensors start at the burn', () => {
    const times: number[] = [];
    const none = { time: '', inView: false } as TearrData;

    vi.spyOn(SensorMath, 'getTearData').mockImplementation((now) => {
      times.push(now.getTime());

      return none;
    });
    (new LookAnglesPlugin() as Any).getLooksForSensor_(copyOf('90000'), defaultSensor, false, 2, 1);
    expect(Math.min(...times)).toBe(BURN);

    vi.spyOn(MultiSensorLookAnglesPlugin as Any, 'propagateMultiSite_').mockImplementation((...args: unknown[]) => {
      times.push((args[0] as Date).getTime());

      return none;
    });
    times.length = 0;
    (new MultiSensorLookAnglesPlugin() as Any).scanSensor_(
      copyOf('90000'),
      defaultSensor,
      { isOemSat: false, satrec: defaultSat.satrec, maxSeconds: 60, orbitalPeriod: 90, isHighOrbit: false },
      []
    );
    expect(Math.min(...times)).toBe(BURN);
  });

  it('both timelines and Visible Tonight list no pass that starts before the burn', () => {
    // Always in view: the only pass must open at the burn, on the first sample after it.
    vi.spyOn(SatelliteTimeline, 'propagateMultiSite').mockImplementation(((now: Date) => ({ time: now })) as never);
    vi.spyOn(SensorTimeline as Any, 'isRaeInFov_').mockReturnValue(true);
    vi.spyOn(SensorTimeline as Any, 'checkObservable').mockReturnValue(true);
    vi.spyOn(SatMath, 'getRae').mockReturnValue({ az: 10, el: 40, rng: 1000 } as never);
    vi.spyOn(SatMath, 'checkIsInView').mockReturnValue(true);
    const firstStart = (sccNum: string) => {
      const satellite = copyOf(sccNum);
      const satTimeline = new SatelliteTimeline() as Any;
      const sensorTimeline = new SensorTimeline() as Any;
      const sensorPass = { satellite, passes: [] as { start: Date }[] };
      const lists = Array.from({ length: 4 }, () => ({ passes: [] as { start: Date }[] }));

      satTimeline.lengthOfLookAngles_ = 6;
      satTimeline.angleCalculationInterval_ = 60;
      satTimeline.findPasses_(satellite, defaultSensor, sensorPass);
      sensorTimeline.angleCalculationInterval_ = 60;
      sensorTimeline.scanSensorWindow_(defaultSensor, satellite, new Date(CLOCK), new Date(CLOCK + 6 * HOUR), null, ...lists);
      const target = (VisibleTonight as Any).target_(satellite, defaultSensor, 1e9, () => undefined);

      return [sensorPass.passes[0].start.getTime(), lists[1].passes[0].start.getTime(), target.passes(CLOCK, CLOCK + 6 * HOUR)[0].riseMs].map((ms) => ms - CLOCK);
    };

    for (const start of firstStart('90000')) {
      expect(start).toBeGreaterThanOrEqual(BURN - CLOCK);
      expect(start).toBeLessThanOrEqual(BURN - CLOCK + 60_000);
    }
    for (const start of firstStart('00005')) {
      expect(start).toBeLessThanOrEqual(60_000);
    }
  });

  it('the info box says from when the orbit is valid', () => {
    const box = new SatInfoBox();

    websiteInit(box);
    const note = () => getEl('sat-valid-from')!;

    (SatInfoBox as Any).updateValidFrom_('90000');
    expect(note().textContent).toContain('Valid from 2022-08-10 03:00:20 UTC');
    expect(note().style.display).toBe('');
    (SatInfoBox as Any).updateValidFrom_('00005');
    expect(note().style.display).toBe('none');
  });
});
