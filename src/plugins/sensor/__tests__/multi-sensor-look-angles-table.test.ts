/* eslint-disable max-lines-per-function */
import { sensors } from '@app/app/data/catalogs/sensors';
import type { TearrData } from '@app/app/sensors/sensor-math';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { errorManagerInstance } from '@app/engine/utils/errorManager';
import { getEl } from '@app/engine/utils/get-el';
import { SelectSatManager } from '@app/plugins/select-sat-manager/select-sat-manager';
import { MultiSensorLookAnglesPlugin } from '@app/plugins/sensor/multi-sensor-look-angles-plugin';
import { Degrees, Kilometers } from '@ootk/src/main';
import { defaultSat, defaultSensor } from '@test/environment/apiMocks';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { websiteInit } from '@test/generic-tests';

const entryFor = (objName: string, extra: Partial<TearrData> = {}): TearrData => ({
  time: '2022-01-01T00:00:00.000Z',
  az: 100 as Degrees,
  el: 10 as Degrees,
  rng: 500 as Kilometers,
  objName,
  ...extra,
});

describe('MultiSensorLookAnglesPlugin table and multi-site scan', () => {
  let plugin: MultiSensorLookAnglesPlugin;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const p = () => plugin as any;
  const rows = () => Array.from(getEl('multi-sensor-look-angles-table')!.querySelectorAll('tr'));
  const cellsOf = (tr: HTMLTableRowElement) => Array.from(tr.querySelectorAll('td')).map((c) => c.textContent);
  const named = (name: string) => {
    const s = defaultSensor.clone();

    s.objName = name;
    s.uiName = `UI ${name}`;

    return s;
  };

  beforeEach(() => {
    setupStandardEnvironment([SelectSatManager]);
    plugin = new MultiSensorLookAnglesPlugin();
    websiteInit(plugin);
    p().isMenuButtonActive = true;
    p().angleCalculationInterval_ = 1800;
    p().lengthOfLookAngles_ = 0.05;
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe('populateMultiSiteTable_', () => {
    it('adds a row per known sensor, skipping entries whose sensor is not in the list', () => {
      const a = named('SENSOR-A');

      p().populateMultiSiteTable_([entryFor('SENSOR-A'), entryFor('GHOST'), entryFor('')], [a]);

      const body = rows().slice(1);

      expect(body).toHaveLength(1);
      expect(cellsOf(body[0] as HTMLTableRowElement)).toContain('UI SENSOR-A');
      expect(body[0].getAttribute('class')).toBe('link');
    });

    it('shows a not-visible message spanning 7 columns for a radar-only list with no passes', () => {
      p().populateMultiSiteTable_([], [sensors.CODSFS]);

      const last = rows()[rows().length - 1];
      const td = last.querySelector('td')!;

      expect(td.colSpan).toBe(7);
      expect(td.textContent).toContain('1.2');
    });

    it('spans 8 columns when an optical site is present and the list is empty', () => {
      p().populateMultiSiteTable_([], [sensors.GEODDSSOC]);

      expect(rows()[rows().length - 1].querySelector('td')!.colSpan).toBe(8);
    });

    it('jumps the simulation clock to the pass and selects its sensor when a row is clicked', () => {
      const a = named('SENSOR-A');
      const time = ServiceLocator.getTimeManager();
      const sensorManager = ServiceLocator.getSensorManager();
      const changeTime = vi.spyOn(time, 'changeSimulationTime').mockImplementation(() => undefined);
      const setSensor = vi.spyOn(sensorManager, 'setSensor').mockImplementation(() => undefined);

      p().populateMultiSiteTable_([entryFor('SENSOR-A', { time: '2022-03-04T05:06:07.000Z' })], [a]);
      (rows()[1] as HTMLTableRowElement).click();

      expect(changeTime).toHaveBeenCalledWith(new Date('2022-03-04T05:06:07.000Z').getTime());
      expect(setSensor).toHaveBeenCalledWith(a, a.sensorId);
    });

    it('renders dashes for missing measurements and missing lighting data', () => {
      const optical = Object.assign(Object.create(Object.getPrototypeOf(sensors.GEODDSSOC)), sensors.GEODDSSOC);
      const entry = entryFor(optical.objName, { el: undefined, az: undefined, rng: undefined, visible: false } as Partial<TearrData>);

      p().populateMultiSiteTable_([entry], [optical]);

      const cells = cellsOf(rows()[1] as HTMLTableRowElement);

      // time, el, az, rng, sensor, visible, sunlit, optical
      expect(cells).toHaveLength(8);
      expect(cells[1]).toBe('N/A');
      expect(cells[2]).toBe('N/A');
      expect(cells[3]).toBe('N/A');
      expect(cells[5]).toBe('No');
      expect(cells[6]).toBe('-');
      expect(cells[7]).toBe('-');
    });

    it('labels the sensor cell with uiName, then shortName, then objName', () => {
      const labelFor = (patch: Record<string, unknown>) => {
        const s = named('LABEL-SENSOR');

        Object.assign(s, { uiName: undefined, shortName: undefined, ...patch });
        p().populateMultiSiteTable_([entryFor('LABEL-SENSOR')], [s]);

        return cellsOf(rows()[1] as HTMLTableRowElement)[4];
      };

      expect(labelFor({ uiName: 'UI', shortName: 'SHORT' })).toBe('UI');
      expect(labelFor({ shortName: 'SHORT' })).toBe('SHORT');
      expect(labelFor({})).toBe('LABEL-SENSOR');
    });

    it('colours verdict cells green for yes and red for no', () => {
      const a = named('SENSOR-A');

      p().populateMultiSiteTable_([entryFor('SENSOR-A', { visible: true, sunlit: false })], [a]);

      const tds = (rows()[1] as HTMLTableRowElement).querySelectorAll('td');

      expect(tds[5].getAttribute('style')).toBe('color: #2d7b31');
      expect(tds[6].getAttribute('style')).toBe('color: #c62828');
    });
  });

  describe('getlookanglesMultiSite_', () => {
    it('defaults to the selectable sensor list when none is passed', () => {
      const a = named('SENSOR-A');

      p().sensorList_ = [a];
      vi.spyOn(MultiSensorLookAnglesPlugin as never as { propagateMultiSite_: () => TearrData }, 'propagateMultiSite_').mockReturnValue(entryFor('SENSOR-A'));

      p().getlookanglesMultiSite_(defaultSat);

      const result = ServiceLocator.getSensorManager().lastMultiSiteArray;

      expect(result.length).toBeGreaterThan(0);
      expect(result.every((r: TearrData) => r.objName === 'SENSOR-A')).toBe(true);
      expect(rows().length).toBe(result.length + 1);
    });

    it('warns and leaves the table and results untouched when the satellite has no satrec', () => {
      const warn = vi.spyOn(errorManagerInstance, 'warn').mockImplementation(() => undefined);
      const populate = vi.spyOn(p(), 'populateMultiSiteTable_');
      const before = ServiceLocator.getSensorManager().lastMultiSiteArray;
      const sat = Object.create(Object.getPrototypeOf(defaultSat));

      Object.assign(sat, defaultSat, { satrec: null });

      p().getlookanglesMultiSite_(sat, [defaultSensor]);

      expect(warn).toHaveBeenCalledTimes(1);
      expect(populate).not.toHaveBeenCalled();
      expect(ServiceLocator.getSensorManager().lastMultiSiteArray).toBe(before);
    });

    it('skips sensors whose maximum range is below the satellite perigee', () => {
      const short = named('SHORT');

      short.maxRng = 1 as Kilometers;
      short.maxRng2 = 0 as Kilometers;
      const propagate = vi.spyOn(MultiSensorLookAnglesPlugin as never as { propagateMultiSite_: () => TearrData }, 'propagateMultiSite_').mockReturnValue(entryFor('SHORT'));

      p().getlookanglesMultiSite_(defaultSat, [short]);

      expect(propagate).not.toHaveBeenCalled();
      expect(ServiceLocator.getSensorManager().lastMultiSiteArray).toEqual([]);
      expect(rows()[rows().length - 1].querySelector('td')!.colSpan).toBe(7);
    });
  });
});
