import { sensors } from '@app/app/data/catalogs/sensors';
import { SensorMath, type TearrData } from '@app/app/sensors/sensor-math';
import { SoundNames } from '@app/engine/audio/sounds';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { EventBus } from '@app/engine/events/event-bus';
import { EventBusEvent } from '@app/engine/events/event-bus-events';
import { SatMath } from '@app/engine/math/sat-math';
import { getEl } from '@app/engine/utils/get-el';
import { saveXlsx } from '@app/engine/utils/saveVariable';
import { SelectSatManager } from '@app/plugins/select-sat-manager/select-sat-manager';
import { MultiSensorLookAnglesPlugin } from '@app/plugins/sensor/multi-sensor-look-angles-plugin';
import { Degrees, Kilometers } from '@ootk/src/main';
import { defaultSat, defaultSensor } from '@test/environment/apiMocks';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { standardChangeTests, standardClickTests, standardPluginMenuButtonTests, standardPluginSuite, websiteInit } from '@test/generic-tests';
import { vi } from 'vitest';

vi.mock('@app/engine/utils/saveVariable', () => ({
  saveXlsx: vi.fn(),
  saveCsv: vi.fn(),
  saveVariable: vi.fn(),
  copyTsvToClipboard: vi.fn(),
  getCircularReplacer: vi.fn(),
}));

// The facade re-exports these from the mocked module; overlay the mock so plugin code importing through
// '@keeptrack/plugin-api' still sees it (test/environment/facade-overlay.ts).
vi.mock('@keeptrack/plugin-api', async (importOriginal) => {
  const { overlayFacade } = await import('@test/environment/facade-overlay');

  return overlayFacade(await importOriginal<object>(), [[await import('@app/engine/utils/saveVariable'), { saveXlsx: 'saveXlsx' }]]);
});

describe('MultiSensorLookAnglesPlugin_class', () => {
  beforeEach(() => {
    setupStandardEnvironment([SelectSatManager]);
  });

  afterEach(() => {
    vi.advanceTimersByTime(1000);
  });

  standardPluginSuite(MultiSensorLookAnglesPlugin);
  standardPluginMenuButtonTests(MultiSensorLookAnglesPlugin);
  standardClickTests(MultiSensorLookAnglesPlugin);
  standardChangeTests(MultiSensorLookAnglesPlugin);

  describe('downloadIconCb', () => {
    beforeEach(() => {
      vi.mocked(saveXlsx).mockClear();
    });

    it('the plugin starts with no rows, and keeps its rows on itself rather than on the sensor manager', () => {
      expect(new MultiSensorLookAnglesPlugin().lastMultiSiteArray).toEqual([]);
      expect('lastMultiSiteArray' in ServiceLocator.getSensorManager()).toBe(false);
    });

    it('a catalog reload drops the rows (their satellite ids belong to the old catalog)', () => {
      const plugin = new MultiSensorLookAnglesPlugin();

      plugin.addJs();
      plugin.lastMultiSiteArray = [{ objName: 'X' } as TearrData];
      EventBus.getInstance().emit(EventBusEvent.catalogReloaded);
      expect(plugin.lastMultiSiteArray).toEqual([]);
    });

    it('does not export when lastMultiSiteArray is empty and plays the error sound', () => {
      const plugin = new MultiSensorLookAnglesPlugin();
      const playSpy = vi.spyOn(ServiceLocator.getSoundManager()!, 'play').mockImplementation(() => undefined);

      plugin.lastMultiSiteArray = [];
      plugin.downloadIconCb();

      expect(saveXlsx).not.toHaveBeenCalled();
      expect(playSpy).toHaveBeenCalledWith(SoundNames.ERROR);
      expect(playSpy).not.toHaveBeenCalledWith(SoundNames.EXPORT);
    });

    it('exports mapped data when lastMultiSiteArray has entries', () => {
      const plugin = new MultiSensorLookAnglesPlugin();
      const playSpy = vi.spyOn(ServiceLocator.getSoundManager()!, 'play').mockImplementation(() => undefined);

      const sample: TearrData = {
        time: '2026-05-07T00:00:00.000Z',
        objName: 'TEST-SENSOR',
        az: 12.345 as Degrees,
        el: 67.89 as Degrees,
        rng: 1234.5678 as Kilometers,
        visible: true,
        sunlit: false,
        opticalVisible: false,
      };

      const exportSpy = vi.fn();

      plugin.exportXlsx_ = exportSpy;
      plugin.lastMultiSiteArray = [sample];
      plugin.downloadIconCb();

      expect(playSpy).toHaveBeenCalledWith(SoundNames.EXPORT);
      // Injected exporter (not the vi.mock) proves the callback hands the builder's output to the file writer
      expect(exportSpy).toHaveBeenCalledTimes(1);
      expect(exportSpy).toHaveBeenCalledWith(
        [{ time: sample.time, sensor: sample.objName, az: 12.35, el: 67.89, rng: 1234.57, aboveHorizon: true, sunlit: false, opticalVisible: false }],
        expect.stringMatching(/^multisite-.*-20260507T000000Z-look-angles$/u)
      );

      // Asserted on the pure builder: vi.mock of saveVariable is flaky across worker realms
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { rows, fileName } = (MultiSensorLookAnglesPlugin as any).buildExport_([sample], '012345');

      expect(rows).toEqual([
        {
          time: sample.time,
          sensor: sample.objName,
          az: 12.35,
          el: 67.89,
          rng: 1234.57,
          aboveHorizon: true,
          sunlit: false,
          opticalVisible: false,
        },
      ]);

      // Radar row: no lighting data exports as empty strings
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const radar = (MultiSensorLookAnglesPlugin as any).buildExport_([{ ...sample, sunlit: undefined, opticalVisible: undefined }], '012345').rows[0];

      expect(radar.sunlit).toBe('');
      expect(radar.opticalVisible).toBe('');
      // Numeric cells (not strings) and the first-row UTC stamp in the name
      expect(fileName).toBe('multisite-012345-20260507T000000Z-look-angles');
    });
  });
});

describe('MultiSensorLookAnglesPlugin look-angle computation', () => {
  let plugin: MultiSensorLookAnglesPlugin;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const p = () => plugin as any;

  beforeEach(() => {
    setupStandardEnvironment([SelectSatManager]);
    plugin = new MultiSensorLookAnglesPlugin();
    websiteInit(plugin);
    p().isMenuButtonActive = true;
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('propagateMultiSite_ returns a TearrData for an in-view pass', () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const result = (MultiSensorLookAnglesPlugin as any).propagateMultiSite_(new Date('2022-01-01T00:00:00Z'), defaultSat.satrec, defaultSensor);

    expect(result).toHaveProperty('time');
    expect(result).toHaveProperty('az');
  });

  it('getlookanglesMultiSite_ runs the propagation loop and populates the table', () => {
    p().angleCalculationInterval_ = 1800;
    p().lengthOfLookAngles_ = 1;

    expect(() => p().getlookanglesMultiSite_(defaultSat, [defaultSensor])).not.toThrow();
    expect(getEl('multi-sensor-look-angles-table')!.innerHTML.length).toBeGreaterThan(0);
    expect(p().lastMultiSiteArray).toBeDefined();
  });

  it('refreshSideMenuData builds a sensor toggle button per named sensor', () => {
    if (!getEl('multi-sensor-look-angles-sensor-list', true)) {
      document.body.insertAdjacentHTML('beforeend', '<div id="multi-sensor-look-angles-sensor-list"></div>');
    }
    const named = defaultSensor.clone();

    named.objName = 'COD';
    p().sensorList_ = [named];

    p().refreshSideMenuData(defaultSat);
    vi.advanceTimersByTime(2000); // showLoading defers the build via setTimeout

    expect(getEl('multi-sensor-look-angles-sensor-list')!.querySelectorAll('button').length).toBeGreaterThan(0);
  });

  it('lists every active custom site (primary and secondary) as a toggle, once each (#98)', () => {
    if (!getEl('multi-sensor-look-angles-sensor-list', true)) {
      document.body.insertAdjacentHTML('beforeend', '<div id="multi-sensor-look-angles-sensor-list"></div>');
    }
    const named = defaultSensor.clone();

    named.objName = 'COD';
    named.uiName = 'Catalog';
    p().sensorList_ = [named];

    const ridge = defaultSensor.clone();
    const coast = defaultSensor.clone();

    ridge.objName = 'Custom Sensor-aaa';
    ridge.uiName = 'RIDGE';
    ridge.isCustomSensor = true;
    coast.objName = 'Custom Sensor-bbb';
    coast.uiName = 'COAST';
    coast.isCustomSensor = true;
    const sensorManager = ServiceLocator.getSensorManager();

    sensorManager.currentSensors = [ridge];
    sensorManager.secondarySensors = [coast, coast];

    p().refreshSideMenuData(defaultSat);
    vi.advanceTimersByTime(2000);

    const labels = Array.from(getEl('multi-sensor-look-angles-sensor-list')!.querySelectorAll('button')).map((b) => b.innerText);

    expect(labels).toEqual(['Catalog', 'RIDGE', 'COAST']);
    sensorManager.currentSensors = [];
    sensorManager.secondarySensors = [];
  });

  it('populateMultiSiteTable_ renders rows for the look-angle entries', () => {
    const entry: TearrData = { time: '2022-01-01T00:00:00.000Z', az: 100 as Degrees, el: 10 as Degrees, rng: 500 as Kilometers, objName: 'COD' };

    p().populateMultiSiteTable_([entry], [defaultSensor]);

    expect(getEl('multi-sensor-look-angles-table')!.querySelectorAll('tr').length).toBeGreaterThan(0);
  });
});

describe('MultiSensorLookAnglesPlugin three-state lighting columns (F3)', () => {
  let plugin: MultiSensorLookAnglesPlugin;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const p = () => plugin as any;
  const cells = (rowIdx: number) => Array.from(getEl('multi-sensor-look-angles-table')!.querySelectorAll('tr')[rowIdx].querySelectorAll('td')).map((c) => c.textContent);

  beforeEach(() => {
    setupStandardEnvironment([SelectSatManager]);
    plugin = new MultiSensorLookAnglesPlugin();
    websiteInit(plugin);
    p().isMenuButtonActive = true;
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('splits the column: Above horizon, Sunlit, Optically visible (optical sensor)', () => {
    const optical = Object.assign(Object.create(Object.getPrototypeOf(sensors.GEODDSSOC)), sensors.GEODDSSOC);
    const entry = {
      time: '2022-01-01T00:00:00.000Z',
      az: 100 as Degrees,
      el: 10 as Degrees,
      rng: 500 as Kilometers,
      objName: optical.objName,
      visible: true,
      sunlit: false,
      opticalVisible: false,
    } as TearrData;

    p().populateMultiSiteTable_([entry], [optical]);

    const header = cells(0);
    const row = cells(1);

    expect(header).toContain('Above horizon');
    expect(header).not.toContain('Visible');
    expect(header).toContain('Sunlit');
    expect(header).toContain('Optically visible');
    expect(row[header.indexOf('Above horizon')]).toBe('Yes');
    expect(row[header.indexOf('Sunlit')]).toBe('Eclipsed');
    expect(row[header.indexOf('Optically visible')]).toBe('No');
  });

  it('radar-only sensor list has no Optically visible column', () => {
    const entry = {
      time: '2022-01-01T00:00:00.000Z',
      az: 100 as Degrees,
      el: 10 as Degrees,
      rng: 500 as Kilometers,
      objName: sensors.CODSFS.objName,
      visible: true,
      sunlit: true,
    } as TearrData;

    p().populateMultiSiteTable_([entry], [sensors.CODSFS]);

    expect(cells(0)).not.toContain('Optically visible');
    expect(cells(0)).toContain('Sunlit');
  });

  it('computes lighting from the position propagated to each row time, not the cached one', () => {
    const propagated = { x: 7000, y: 0, z: 0 };
    const optical = Object.assign(Object.create(Object.getPrototypeOf(sensors.GEODDSSOC)), sensors.GEODDSSOC);

    vi.spyOn(SatMath, 'getEci').mockReturnValue({ position: propagated, velocity: { x: 0, y: 0, z: 0 } } as never);
    const lighting = vi.spyOn(SensorMath, 'getLightingState').mockReturnValue({ sunlit: true, siteDark: true, sunElDeg: -30 });
    vi.spyOn(MultiSensorLookAnglesPlugin as never as { propagateMultiSite_: () => TearrData }, 'propagateMultiSite_').mockReturnValue({
      time: '2022-01-01T00:00:00.000Z',
      az: 100 as Degrees,
      el: 10 as Degrees,
      rng: 500 as Kilometers,
      objName: optical.objName,
    });
    p().angleCalculationInterval_ = 1800;
    p().lengthOfLookAngles_ = 0.05;

    p().getlookanglesMultiSite_(defaultSat, [optical]);

    const rows = p().lastMultiSiteArray;

    expect(lighting.mock.calls[0][0]).toBe(propagated);
    expect(rows[0]).toMatchObject({ visible: true, sunlit: true, opticalVisible: true });
  });
});
