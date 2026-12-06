/* eslint-disable max-lines-per-function */
/* eslint-disable dot-notation */
/* eslint-disable no-new */
import { SatMath } from '@app/app/analysis/sat-math';
import { MissileObject } from '@app/app/data/catalog-manager/MissileObject';
import { MenuMode } from '@app/engine/core/interfaces';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { EventBus } from '@app/engine/events/event-bus';
import { EventBusEvent } from '@app/engine/events/event-bus-events';
import { getEl } from '@app/engine/utils/get-el';
import { ReportsPlugin } from '@app/plugins/reports/reports';
import { SelectSatManager } from '@app/plugins/select-sat-manager/select-sat-manager';
import { defaultSat } from '@test/environment/apiMocks';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { standardPluginMenuButtonTests, standardPluginSuite, websiteInit } from '@test/generic-tests';
import { vi } from 'vitest';

describe('ReportsPlugin_class', () => {
  beforeEach(() => {
    setupStandardEnvironment([SelectSatManager]);
  });

  standardPluginSuite(ReportsPlugin, 'ReportsPlugin');
  standardPluginMenuButtonTests(ReportsPlugin, 'ReportsPlugin');

  describe('Configuration methods', () => {
    it('should return correct bottom icon config', () => {
      const plugin = new ReportsPlugin();
      const config = plugin.getBottomIconConfig();

      expect(config.elementName).toBe('reports-bottom-icon');
      expect(config.image).toBeDefined();
      expect(config.menuMode).toContain(MenuMode.ANALYSIS);
      expect(config.menuMode).toContain(MenuMode.ALL);
      expect(config.isDisabledOnLoad).toBe(false);
    });

    it('should return correct side menu config', () => {
      const plugin = new ReportsPlugin();
      const config = plugin.getSideMenuConfig();

      expect(config.elementName).toBe('reports-menu');
      expect(config.title).toBeDefined();
      expect(config.dragOptions?.isDraggable).toBe(false);
      expect(config.dragOptions?.minWidth).toBe(320);
    });

    it('should return correct help config', () => {
      const plugin = new ReportsPlugin();
      const helpConfig = plugin.getHelpConfig();

      expect(helpConfig.title).toBeDefined();
      expect(helpConfig.sections!.length).toBeGreaterThan(0);
    });

    it('should return command palette commands for all reports', () => {
      const plugin = new ReportsPlugin();
      const commands = plugin.getCommandPaletteCommands();

      // 1 open command + 6 built-in report commands
      expect(commands.length).toBeGreaterThanOrEqual(7);
      expect(commands[0].id).toBe('ReportsPlugin.open');
      expect(commands[0].category).toBe('Analysis');

      const reportIds = commands.slice(1).map((c) => c.id);

      expect(reportIds).toContain('ReportsPlugin.aer-report');
      expect(reportIds).toContain('ReportsPlugin.lla-report');
      expect(reportIds).toContain('ReportsPlugin.eci-report');
      expect(reportIds).toContain('ReportsPlugin.coes-report');
      expect(reportIds).toContain('ReportsPlugin.visibility-windows-report');
      expect(reportIds).toContain('ReportsPlugin.sun-eclipse-report');
    });

    it('lists Open Reports in the palette even with nothing selected', () => {
      const plugin = new ReportsPlugin();
      const open = plugin.getCommandPaletteCommands().find((c) => c.id === 'ReportsPlugin.open');

      expect(open?.isAvailable?.()).toBe(true);
    });

    it('should have isAvailable on report commands', () => {
      const plugin = new ReportsPlugin();
      const commands = plugin.getCommandPaletteCommands();
      const reportCommands = commands.filter((c) => c.id !== 'ReportsPlugin.open');

      for (const cmd of reportCommands) {
        expect(cmd.isAvailable).toBeInstanceOf(Function);
        // No satellite selected, so all should be unavailable
        expect(cmd.isAvailable!()).toBe(false);
      }
    });

    it('should build v13 side menu HTML with report action rows and options', () => {
      const plugin = new ReportsPlugin();
      const sideMenuHtml = plugin['buildSideMenuHtml_']();

      expect(sideMenuHtml).toContain('reports-menu');
      expect(sideMenuHtml).toContain('reports-content');
      expect(sideMenuHtml).toContain('kt-ui-v13');
      expect(sideMenuHtml).toContain('aer-report-btn');
      expect(sideMenuHtml).toContain('reports-window');
      expect(sideMenuHtml).toContain('reports-format');
    });
  });

  describe('bottomIconCallback bridge', () => {
    it('should call onBottomIconClick', () => {
      const plugin = new ReportsPlugin();

      websiteInit(plugin);

      const spy = vi.spyOn(plugin, 'onBottomIconClick');

      plugin.bottomIconCallback();

      expect(spy).toHaveBeenCalled();
    });
  });

  describe('Report registry', () => {
    it('should have built-in reports registered', () => {
      // biome-ignore lint/correctness/noUnusedInstantiation: constructor registers built-in reports the assertions read
      new ReportsPlugin();
      const reports = ReportsPlugin.getRegisteredReports();

      expect(reports.length).toBeGreaterThanOrEqual(6);
    });

    it('should include all expected report IDs', () => {
      // biome-ignore lint/correctness/noUnusedInstantiation: constructor registers built-in reports the assertions read
      new ReportsPlugin();
      const reports = ReportsPlugin.getRegisteredReports();
      const ids = reports.map((r) => r.id);

      expect(ids).toContain('aer-report');
      expect(ids).toContain('lla-report');
      expect(ids).toContain('eci-report');
      expect(ids).toContain('coes-report');
      expect(ids).toContain('visibility-windows-report');
      expect(ids).toContain('sun-eclipse-report');
    });

    it('should register and unregister custom reports', () => {
      // biome-ignore lint/correctness/noUnusedInstantiation: constructor registers built-in reports the assertions read
      new ReportsPlugin();
      const countBefore = ReportsPlugin.getRegisteredReports().length;

      ReportsPlugin.registerReport({
        id: 'test-report',
        name: 'Test Report',
        generate: () => ({ filename: 'test', header: '', body: '' }),
      });

      expect(ReportsPlugin.getRegisteredReports().length).toBe(countBefore + 1);

      ReportsPlugin.unregisterReport('test-report');

      expect(ReportsPlugin.getRegisteredReports().length).toBe(countBefore);
    });

    it('should mark sensor-requiring reports correctly', () => {
      // biome-ignore lint/correctness/noUnusedInstantiation: constructor registers built-in reports the assertions read
      new ReportsPlugin();
      const reports = ReportsPlugin.getRegisteredReports();

      const aerReport = reports.find((r) => r.id === 'aer-report');
      const llaReport = reports.find((r) => r.id === 'lla-report');

      expect(aerReport?.requiresSensor).toBe(true);
      expect(llaReport?.requiresSensor).toBe(false);
    });
  });

  describe('isRequireSatelliteSelected', () => {
    it('should not require satellite selection (batch reports work from search results and the watchlist)', () => {
      const plugin = new ReportsPlugin();

      expect(plugin.isRequireSatelliteSelected).toBe(false);
    });
  });
});

describe('ReportsPlugin report generation', () => {
  let plugin: ReportsPlugin;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const p = () => plugin as any;
  const startTime = new Date('2022-01-01T00:00:00Z');

  // A lightweight sensor stub: AER samples sensor.rae() inside each injected pass window.
  const makeFakeSensor = () => ({
    name: 'FAKE',
    getTypeString: () => 'Optical',
    lat: 0,
    lon: 0,
    alt: 0,
    minAz: 0,
    maxAz: 360,
    minEl: 0,
    maxEl: 90,
    minRng: 0,
    maxRng: 100000,
    rae: () => ({ az: 100, el: 15, rng: 500 }),
  });

  // A fake report context: pass windows and sun status are injected, so no real
  // SGP4 pass scan runs in the test.
  const makeCtx = (passes: { aos: Date; los: Date; maxEl: number; maxElTime: Date }[] = []) => ({
    options: { startTime, windowSec: 3 * 24 * 60 * 60, stepSec: 30 },
    generatedAt: startTime,
    deps: {
      findPasses: () => passes,
      sunStatusAt: () => ({ illumination: 'sun' as const, sunAngleDeg: 90 }),
    },
  });

  const onePass = () => [
    {
      aos: new Date(startTime.getTime() + 60_000),
      los: new Date(startTime.getTime() + 180_000),
      maxEl: 42,
      maxElTime: new Date(startTime.getTime() + 120_000),
    },
  ];

  const getReport = (id: string) => ReportsPlugin.getRegisteredReports().find((r) => r.id === id)!;

  beforeEach(() => {
    setupStandardEnvironment([SelectSatManager]);
    plugin = new ReportsPlugin();
    websiteInit(plugin);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('lla / eci / coes / sun-eclipse generators produce a header and table rows', () => {
    for (const id of ['lla-report', 'eci-report', 'coes-report', 'sun-eclipse-report']) {
      const data = getReport(id).generate(defaultSat, null, makeCtx() as never);

      expect(data.filename).toContain(id.replace('-report', ''));
      expect(data.header).toContain('Report');
      expect(data.table!.rows.length).toBeGreaterThan(0);
    }
  });

  it('aer generator produces az/el/range rows inside the pass windows', () => {
    const data = getReport('aer-report').generate(defaultSat, makeFakeSensor() as never, makeCtx(onePass()) as never);

    expect(data.header).toContain('Azimuth Elevation Range');
    expect(data.table!.headers).toContain('Azimuth(°)');
    expect(data.table!.rows.length).toBeGreaterThan(0);
  });

  it('aer generator throws without a sensor', () => {
    expect(() => getReport('aer-report').generate(defaultSat, null, makeCtx() as never)).toThrow('Sensor is required');
  });

  it('visibility-windows generator records one row per pass', () => {
    const data = getReport('visibility-windows-report').generate(defaultSat, makeFakeSensor() as never, makeCtx(onePass()) as never);

    expect(data.header).toContain('Visibility Windows');
    expect(data.table!.headers).toContain('Pass #');
    expect(data.table!.rows.length).toBe(1);
  });

  it('buildContext_ keeps the same start minute for back-to-back reports while the clock runs', () => {
    const timeManager = ServiceLocator.getTimeManager();
    const t0 = new Date('2026-10-18T17:45:50Z');

    timeManager.simulationTimeObj = new Date(t0);
    const first = p().buildContext_(defaultSat).options.startTime.getTime();

    // The clock runs on 40 s: the floored minute would move to 17:46
    timeManager.simulationTimeObj = new Date(t0.getTime() + 40_000);
    const second = p().buildContext_(defaultSat).options.startTime.getTime();

    expect(first).toBe(new Date('2026-10-18T17:45:00Z').getTime());
    expect(second).toBe(first);

    // A clock jump (staticOffsetChange) re-anchors on the next report
    EventBus.getInstance().emit(EventBusEvent.staticOffsetChange, 0);
    expect(p().buildContext_(defaultSat).options.startTime.getTime()).toBe(new Date('2026-10-18T17:46:00Z').getTime());

    // Drifting far past the anchor also re-anchors
    timeManager.simulationTimeObj = new Date(t0.getTime() + 60 * 60_000);
    expect(p().buildContext_(defaultSat).options.startTime.getTime()).toBe(new Date('2026-10-18T18:45:00Z').getTime());
  });

  it('buildContext_ does not backdate a report made minutes after the previous one', () => {
    const timeManager = ServiceLocator.getTimeManager();
    const t0 = new Date('2026-10-18T17:45:50Z');
    const realNow = vi.spyOn(Date, 'now').mockReturnValue(1_000_000);

    timeManager.simulationTimeObj = new Date(t0);
    EventBus.getInstance().emit(EventBusEvent.staticOffsetChange, 0);
    expect(p().buildContext_(defaultSat).options.startTime.getTime()).toBe(new Date('2026-10-18T17:45:00Z').getTime());

    // The menu stays open and the clock runs for 3 minutes (real and sim): a fresh report starts now.
    realNow.mockReturnValue(1_000_000 + 3 * 60_000);
    timeManager.simulationTimeObj = new Date(t0.getTime() + 3 * 60_000);
    expect(p().buildContext_(defaultSat).options.startTime.getTime()).toBe(new Date('2026-10-18T17:48:00Z').getTime());
  });

  it('findReportPasses_ returns one continuous window for an object that never leaves the field of regard', () => {
    vi.spyOn(p(), 'findPasses_').mockReturnValue([]);
    vi.spyOn(ServiceLocator.getCatalogManager(), 'calcSatrec').mockReturnValue(defaultSat.satrec as never);
    vi.spyOn(SatMath, 'getRae').mockReturnValue({ az: 120 as never, el: 30 as never, rng: 39000 as never });
    vi.spyOn(SatMath, 'checkIsInView').mockReturnValue(true);
    const options = { startTime, windowSec: 24 * 60 * 60, stepSec: 60 };

    const passes = p().findReportPasses_(defaultSat, makeFakeSensor(), options);

    expect(passes).toHaveLength(1);
    expect(passes[0].edge).toBe('continuous');
    expect(passes[0].aos.getTime()).toBe(startTime.getTime());
    expect(passes[0].los.getTime()).toBe(startTime.getTime() + 24 * 60 * 60 * 1000);
  });

  it('visibility-windows generator throws without a sensor', () => {
    expect(() => getReport('visibility-windows-report').generate(defaultSat, null, makeCtx() as never)).toThrow('Sensor is required');
  });

  describe('generateReport_ + writeReport_', () => {
    beforeEach(() => {
      // jsdom does not implement object URLs; stub them for the Blob download path.
      (URL as unknown as { createObjectURL: unknown }).createObjectURL = vi.fn(() => 'blob:mock');
      (URL as unknown as { revokeObjectURL: unknown }).revokeObjectURL = vi.fn();
    });

    afterEach(() => {
      vi.unstubAllGlobals();
    });

    // A controlled fake popup. The source calls document.open()/close() which
    // nulls a synthetic HTMLDocument's body, so we delegate createElement/body
    // to a detached doc and no-op open/close.
    const fakeWindow = () => {
      const real = document.implementation.createHTMLDocument('rep');
      const doc = {
        open: vi.fn(),
        close: vi.fn(),
        title: '',
        createElement: (t: string) => real.createElement(t),
        body: real.body,
      };
      const win = { document: doc, history: { replaceState: vi.fn() } } as unknown as Window;

      return { win, real };
    };

    it('writes the report into a popup window', () => {
      const { win, real } = fakeWindow();

      vi.spyOn(window, 'open').mockReturnValue(win);
      Object.defineProperty(p(), 'selectSatManager_', { value: { primarySatObj: defaultSat }, configurable: true });

      p().generateReport_(getReport('coes-report'));

      expect(real.querySelector('pre')!.textContent).toContain('Report');
      expect(real.querySelector('a')!.download).toBe(`coes-${defaultSat.sccNum}.txt`);
    });

    it('shows the selected JSON format in the popup, not the text preview', () => {
      const { win, real } = fakeWindow();

      vi.spyOn(window, 'open').mockReturnValue(win);
      Object.defineProperty(p(), 'selectSatManager_', { value: { primarySatObj: defaultSat }, configurable: true });
      const formatEl = document.getElementById('reports-format') as HTMLSelectElement | null;

      p().format_ = 'json';
      if (formatEl) {
        formatEl.value = 'json';
      }

      p().generateReport_(getReport('coes-report'));

      const shown = real.querySelector('pre')!.textContent!;

      expect(() => JSON.parse(shown)).not.toThrow();
      expect(real.querySelector('a')!.download).toBe(`coes-${defaultSat.sccNum}.json`);
      p().format_ = 'text';
      if (formatEl) {
        formatEl.value = 'text';
      }
    });

    it('alerts when the popup is blocked', () => {
      vi.spyOn(window, 'open').mockReturnValue(null);
      const alertSpy = vi.fn();

      vi.stubGlobal('alert', alertSpy);

      p().writeReport_({ filename: 'x', header: 'h', body: 'a,b\n1,2' });

      expect(alertSpy).toHaveBeenCalled();
    });

    it('aborts generateReport_ when no satellite is selected', () => {
      Object.defineProperty(p(), 'selectSatManager_', { value: { primarySatObj: null }, configurable: true });
      const openSpy = vi.spyOn(window, 'open');

      p().generateReport_(getReport('lla-report'));

      expect(openSpy).not.toHaveBeenCalled();
    });

    it('aborts a sensor-requiring report when no sensor is selected', () => {
      Object.defineProperty(p(), 'selectSatManager_', { value: { primarySatObj: defaultSat }, configurable: true });
      vi.spyOn(ServiceLocator.getSensorManager(), 'isSensorSelected').mockReturnValue(false);
      const openSpy = vi.spyOn(window, 'open');

      p().generateReport_(getReport('aer-report'));

      expect(openSpy).not.toHaveBeenCalled();
    });
  });

  describe('getSat_ / getSensor_ guards', () => {
    it('getSat_ returns the satellite when one is selected', () => {
      Object.defineProperty(p(), 'selectSatManager_', { value: { primarySatObj: defaultSat }, configurable: true });

      expect(p().getSat_()).toBe(defaultSat);
    });

    it('getSat_ warns and returns null for a non-satellite primary object', () => {
      Object.defineProperty(p(), 'selectSatManager_', { value: { primarySatObj: { name: 'not a sat' } }, configurable: true });

      expect(p().getSat_()).toBeNull();
    });

    it('getSensor_ returns null when no sensor is selected', () => {
      vi.spyOn(ServiceLocator.getSensorManager(), 'isSensorSelected').mockReturnValue(false);

      expect(p().getSensor_()).toBeNull();
    });

    it('a report button click runs the full pipeline', () => {
      vi.spyOn(window, 'open').mockReturnValue(null);
      const alertSpy = vi.fn();

      vi.stubGlobal('alert', alertSpy);
      Object.defineProperty(p(), 'selectSatManager_', { value: { primarySatObj: defaultSat }, configurable: true });
      getEl('coes-report-btn')!.dispatchEvent(new MouseEvent('click', { bubbles: true }));

      vi.unstubAllGlobals();
      expect(alertSpy).toHaveBeenCalled();
    });
  });

  describe('non-TLE report targets (missiles / OEM objects)', () => {
    const start = Date.UTC(2022, 5, 1);
    const makeMissileTarget = () =>
      new MissileObject({
        id: 3,
        active: true,
        name: 'Interceptor → TEST SAT',
        desc: 'Interceptor (Test) → TEST SAT',
        latList: [0, 1, 2] as never,
        lonList: [10, 11, 12] as never,
        altList: [0, 100, 200] as never,
        timeList: [start, start + 1000, start + 2000],
        startTime: start,
        maxAlt: 200,
        country: '',
        launchVehicle: '',
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
      } as any);

    it('getSat_ accepts a selected missile', () => {
      const missile = makeMissileTarget();

      Object.defineProperty(p(), 'selectSatManager_', { value: { primarySatObj: missile }, configurable: true });
      expect(p().getSat_()).toBe(missile);
    });

    it('supports LLA/ECI/sun-eclipse for a missile but not COES or sensor reports', () => {
      const missile = makeMissileTarget();

      expect(getReport('lla-report').isSupported!(missile)).toBe(true);
      expect(getReport('eci-report').isSupported!(missile)).toBe(true);
      expect(getReport('sun-eclipse-report').isSupported!(missile)).toBe(true);
      expect(getReport('coes-report').isSupported!(missile)).toBe(false);
      // Sensor reports use the default gate (full satellites only).
      expect(getReport('aer-report').isSupported).toBeUndefined();
    });

    it('generateReport_ refuses an unsupported report for a missile', () => {
      Object.defineProperty(p(), 'selectSatManager_', { value: { primarySatObj: makeMissileTarget() }, configurable: true });
      const openSpy = vi.spyOn(window, 'open');

      p().generateReport_(getReport('coes-report'));

      expect(openSpy).not.toHaveBeenCalled();
    });

    it('generateReport_ writes an LLA report for a missile', () => {
      vi.spyOn(window, 'open').mockReturnValue(null);
      const alertSpy = vi.fn();

      vi.stubGlobal('alert', alertSpy);
      Object.defineProperty(p(), 'selectSatManager_', { value: { primarySatObj: makeMissileTarget() }, configurable: true });

      p().generateReport_(getReport('lla-report'));

      vi.unstubAllGlobals();
      // Reaching the popup-blocked alert means the report was generated.
      expect(alertSpy).toHaveBeenCalled();
    });
  });
});

describe('ReportsPlugin batch reports', () => {
  let plugin: ReportsPlugin;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const p = () => plugin as any;

  beforeEach(() => {
    setupStandardEnvironment([SelectSatManager]);
    plugin = new ReportsPlugin();
    websiteInit(plugin);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('marks conjunction-section reports as not batchable and the single-object reports as batchable', () => {
    const reports = ReportsPlugin.getRegisteredReports();

    for (const id of ['aer-report', 'lla-report', 'eci-report', 'coes-report', 'visibility-windows-report', 'sun-eclipse-report']) {
      expect(ReportsPlugin.isBatchEligible(reports.find((r) => r.id === id)!)).toBe(true);
    }
    for (const id of ['conjunction-report', 'maneuver-report', 'screening-compare-report']) {
      expect(ReportsPlugin.isBatchEligible(reports.find((r) => r.id === id)!)).toBe(false);
    }
  });

  it('generateReport_ runs the batch path when a non-selected source is chosen', () => {
    const batch = vi.spyOn(p(), 'generateBatchReport_').mockResolvedValue(undefined);

    p().batchSource_ = 'watchlist';
    p().generateReport_(ReportsPlugin.getRegisteredReports().find((r) => r.id === 'lla-report')!);

    expect(batch).toHaveBeenCalledOnce();
  });

  it('builds one combined table from the search results with NORAD and Name columns', async () => {
    vi.spyOn(p(), 'searchIds_').mockReturnValue([defaultSat.id, defaultSat.id]);
    const saveBatch = vi.spyOn(p(), 'saveBatch_').mockImplementation(() => undefined);
    const report = {
      id: 'fake',
      name: 'fake',
      generate: () => ({ filename: 'f', header: '', table: { headers: ['v'], rows: [['1'], ['2']] } }),
    };

    p().batchSource_ = 'search';
    vi.spyOn(ServiceLocator.getCatalogManager(), 'getObject').mockReturnValue(defaultSat);
    await p().generateBatchReport_(report);

    expect(saveBatch).toHaveBeenCalledOnce();
    const results = saveBatch.mock.calls[0][1] as { sccNum: string; data: unknown }[];

    // De-duplicated to one object that produced two rows.
    expect(results).toHaveLength(1);
    expect(results[0].sccNum).toBe(defaultSat.sccNum);
  });

  it('asks for confirmation above 500 objects and stops when declined', async () => {
    vi.spyOn(p(), 'watchlistIds_').mockReturnValue(Array.from({ length: 501 }, (_, i) => i));
    const confirmSpy = vi.spyOn(globalThis, 'confirm').mockReturnValue(false);
    const saveBatch = vi.spyOn(p(), 'saveBatch_').mockImplementation(() => undefined);

    p().batchSource_ = 'watchlist';
    await p().generateBatchReport_({ id: 'fake', name: 'fake', generate: vi.fn() });

    expect(confirmSpy).toHaveBeenCalledOnce();
    expect(saveBatch).not.toHaveBeenCalled();
  });
});

describe('ReportsPlugin.walkOutOfView_ (#465)', () => {
  it('walks to the last in-view whole second, not the last scan-grid sample', () => {
    const setMs = 100_500;
    const inView = (ms: number) => ms <= setMs;

    expect(ReportsPlugin.walkOutOfView_(inView, 90_000, 1, 1000)).toBe(100_000);
    expect(ReportsPlugin.walkOutOfView_(inView, 90_000, 1)).toBe(100_000);
  });

  it('walks backwards for a pass already in view at the window end', () => {
    expect(ReportsPlugin.walkOutOfView_((ms) => ms >= 10_200, 20_000, -1, 1000)).toBe(11_000);
  });
});

describe('ReportsPlugin.otherSensorCount_ (pro issue #540)', () => {
  beforeEach(() => {
    setupStandardEnvironment([SelectSatManager]);
  });

  it('counts the other primary sensors and every secondary sensor', () => {
    const sensorManager = ServiceLocator.getSensorManager();

    sensorManager.currentSensors = [{ name: 'A' }, { name: 'B' }] as never;
    sensorManager.secondarySensors = [{ name: 'C' }] as never;
    expect(ReportsPlugin.otherSensorCount_()).toBe(2);

    sensorManager.currentSensors = [{ name: 'A' }] as never;
    sensorManager.secondarySensors = [];
    expect(ReportsPlugin.otherSensorCount_()).toBe(0);
  });
});
