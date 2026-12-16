import { ServiceLocator } from '@app/engine/core/service-locator';
import { DetailedSensor } from '@app/engine/sensors/DetailedSensor';
import { getEl } from '@app/engine/utils/get-el';
import { DateTimeManager } from '@app/plugins/date-time-manager/date-time-manager';
import { CustomSensorPlugin } from '@app/plugins/sensor/custom-sensor-plugin';
import { SensorInfoPlugin } from '@app/plugins/sensor/sensor-info-plugin';
import { SensorListPlugin } from '@app/plugins/sensor-list/sensor-list';
import { TopMenu } from '@app/plugins/top-menu/top-menu';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { websiteInit } from '@test/generic-tests';
import { vi } from 'vitest';

/* eslint-disable @typescript-eslint/no-explicit-any */
const input = (id: string): HTMLInputElement => getEl(id) as HTMLInputElement;

describe('CustomSensorPlugin context menu, form reading and listeners', () => {
  let plugin: any;

  beforeEach(() => {
    setupStandardEnvironment([TopMenu, DateTimeManager, SensorInfoPlugin, SensorListPlugin]);
    plugin = new CustomSensorPlugin();
    websiteInit(plugin);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe('onContextMenuAction', () => {
    let sunlight: ReturnType<typeof vi.fn>;
    let setColorScheme: ReturnType<typeof vi.fn>;
    let hideSideMenus: ReturnType<typeof vi.fn>;
    let addListener: ReturnType<typeof vi.fn>;
    const sunScheme = { name: 'sun' };
    const defaultScheme = { name: 'default' };

    beforeEach(() => {
      sunlight = vi.fn();
      setColorScheme = vi.fn();
      hideSideMenus = vi.fn();
      addListener = vi.fn();
      vi.spyOn(ServiceLocator, 'getInputManager').mockReturnValue({ mouse: { latLon: { lat: 12.5, lon: -45.25 } } } as never);
      vi.spyOn(ServiceLocator, 'getCatalogManager').mockReturnValue({
        satCruncherThread: { sendSunlightViewToggle: sunlight, worker: { addEventListener: addListener } },
      } as never);
      vi.spyOn(ServiceLocator, 'getColorSchemeManager').mockReturnValue({
        setColorScheme,
        colorSchemeInstances: { SunlightColorScheme: sunScheme, Other: defaultScheme },
      } as never);
      vi.spyOn(ServiceLocator.getUiManager(), 'hideSideMenus').mockImplementation(hideSideMenus);
      settingsManager.defaultColorScheme = 'Missing' as never;
    });

    it('creates an observer at the clicked position and shows sunlight', () => {
      input('cs-telescope').checked = false;
      plugin.onContextMenuAction('create-observer-rmb');

      expect(hideSideMenus).toHaveBeenCalledTimes(1);
      expect(ServiceLocator.getSensorManager().isCustomSensorMenuOpen).toBe(true);
      expect(input('cs-telescope').checked).toBe(true);
      expect(input('cs-lat').value).toBe('12.5');
      expect(input('cs-lon').value).toBe('-45.25');
      expect(input('cs-type').value).toBe('Observer');
      expect(sunlight).toHaveBeenCalledWith(true);
      expect(addListener).toHaveBeenCalledTimes(1);
      const onMessage = addListener.mock.calls[0][1] as (m: { data: { satInSun: boolean } }) => void;

      onMessage({ data: { satInSun: true } });
      expect(setColorScheme).toHaveBeenCalledWith(sunScheme, true);
    });

    it('does not toggle telescope off the checkbox when an observer is made with it already checked', () => {
      input('cs-telescope').checked = true;
      plugin.onContextMenuAction('create-observer-rmb');
      expect(input('cs-telescope').checked).toBe(true);
    });

    it('creates a phased array radar with full-sky limits and restores the default colours', () => {
      input('cs-telescope').checked = true;
      plugin.onContextMenuAction('create-sensor-rmb');

      expect(input('cs-telescope').checked).toBe(false);
      expect(input('cs-type').value).toBe('Phased Array Radar');
      expect(input('cs-maxrange').value).toBe('5556');
      expect(input('cs-minel').value).toBe('10');
      expect(input('cs-lat').value).toBe('12.5');
      expect(setColorScheme).toHaveBeenCalledWith(sunScheme, true);
      expect(sunlight).toHaveBeenCalledWith(false);
      expect(addListener).not.toHaveBeenCalled();
    });

    it('uses the configured default colour scheme when it exists', () => {
      settingsManager.defaultColorScheme = 'Other' as never;
      input('cs-telescope').checked = false;
      plugin.onContextMenuAction('create-sensor-rmb');
      expect(setColorScheme).toHaveBeenCalledWith(defaultScheme, true);
    });

    it('ignores other targets', () => {
      plugin.onContextMenuAction('something-else');
      expect(hideSideMenus).not.toHaveBeenCalled();
    });
  });

  it('readForm_ parses every field and defaults the optional ones', () => {
    for (const [id, v] of Object.entries({
      'cs-uiName': 'Scope',
      'cs-type': 'Observer',
      'cs-lat': '40.5',
      'cs-lon': '-75',
      'cs-hei': '0.2',
      'cs-minaz': '1',
      'cs-maxaz': '359',
      'cs-minel': '2',
      'cs-maxel': '88',
      'cs-minrange': '3',
      'cs-maxrange': '4000',
    })) {
      input(id).value = v;
    }
    input('cs-mask').value = '0,5';
    input('cs-mask-step').checked = true;
    input('cs-timezone').value = 'Europe/Paris';
    const form = CustomSensorPlugin['readForm_']();

    expect(form).toMatchObject({
      uiName: 'Scope',
      type: 'Observer',
      lat: 40.5,
      lon: -75,
      alt: 0.2,
      minAz: 1,
      maxAz: 359,
      minEl: 2,
      maxEl: 88,
      minRng: 3,
      maxRng: 4000,
      mask: '0,5',
      maskStep: true,
      timeZone: 'Europe/Paris',
    });

    getEl('cs-mask')!.remove();
    getEl('cs-mask-step')!.remove();
    getEl('cs-timezone')!.remove();
    expect(CustomSensorPlugin['readForm_']()).toMatchObject({ mask: '', maskStep: false, timeZone: '' });
  });

  it('findActiveTwin_ matches by display name and position across primary and secondary sensors', () => {
    const sm = ServiceLocator.getSensorManager();
    const sensor = (over: object) => ({ isSensor: () => true, uiName: 'Scope', name: 'scope-n', lat: 10, lon: 20, ...over });

    sm.currentSensors = [sensor({ lat: 11 }), { isSensor: () => false, uiName: 'Scope', lat: 10, lon: 20 }, undefined] as never;
    sm.secondarySensors = [sensor({ uiName: undefined, name: 'Plain' }), sensor({})] as never;

    expect(CustomSensorPlugin['findActiveTwin_']({ uiName: 'Scope', lat: 10, lon: 20 })).toBe(sm.secondarySensors[1]);
    expect(CustomSensorPlugin['findActiveTwin_']({ uiName: 'Plain', lat: 10, lon: 20 })).toBe(sm.secondarySensors[0]);
    expect(CustomSensorPlugin['findActiveTwin_']({ uiName: 'Scope', lat: 12, lon: 20 })).toBeUndefined();
    expect(CustomSensorPlugin['findActiveTwin_']({ uiName: 'Scope', lat: 11, lon: 20 })).toBe(sm.currentSensors[0]);
    sm.currentSensors = undefined as never;
    sm.secondarySensors = undefined as never;
    expect(CustomSensorPlugin['findActiveTwin_']({ uiName: 'Scope', lat: 10, lon: 20 })).toBeUndefined();
  });

  describe('delegated sensor-list remove listener', () => {
    it('removes the sensor of a clicked remove icon and persists the list', () => {
      const sm = ServiceLocator.getSensorManager();
      const found = { objName: 'cs-1' };
      const getByObjName = vi.spyOn(sm, 'getSensorByObjName').mockReturnValue(found as never);
      const remove = vi.spyOn(sm, 'removeSensor').mockImplementation(() => undefined);
      const updateDom = vi.spyOn(CustomSensorPlugin, 'updateCustomSensorListDom').mockImplementation(() => undefined);
      const save = vi.spyOn(CustomSensorPlugin, 'saveCustomSensors').mockImplementation(() => undefined);
      const list = getEl('custom-sensors-sensor-list')!;

      list.innerHTML = '<span class="remove-sensor" data-id="cs-1"><i id="inner">x</i></span><b id="other">y</b>';
      CustomSensorPlugin['lastSubmit_'] = { key: 'k', at: 1 };

      getEl('other')!.click();
      expect(remove).not.toHaveBeenCalled();

      const click = new MouseEvent('click', { bubbles: true, cancelable: true });

      getEl('inner')!.dispatchEvent(click);
      expect(click.defaultPrevented).toBe(true);
      expect(getByObjName).toHaveBeenCalledWith('cs-1');
      expect(remove).toHaveBeenCalledWith(found);
      expect(updateDom).toHaveBeenCalledTimes(1);
      expect(save).toHaveBeenCalledTimes(1);
      expect(CustomSensorPlugin['lastSubmit_']).toBeNull();
    });
  });

  describe('telescope checkbox listener', () => {
    const display = (id: string): string => getEl(id)!.style.display;

    it('hides the field-of-view inputs and fills full-sky limits when checked, restores them when unchecked', () => {
      const sm = ServiceLocator.getSensorManager();

      vi.spyOn(sm, 'isSensorSelected').mockReturnValue(false);
      input('cs-telescope').checked = true;
      input('cs-telescope').dispatchEvent(new Event('click'));
      for (const d of ['minaz', 'maxaz', 'minel', 'maxel', 'minrange', 'maxrange']) {
        expect(display(`cs-${d}-div`)).toBe('none');
      }
      expect(input('cs-maxrange').value).toBe('1000000');
      expect(input('cs-minrange').value).toBe('100');

      input('cs-telescope').checked = false;
      input('cs-telescope').dispatchEvent(new Event('click'));
      expect(display('cs-minaz-div')).toBe('block');
      expect(display('cs-maxrange-div')).toBe('block');
    });

    it('copies the selected sensor limits back when unchecked', () => {
      const sm = ServiceLocator.getSensorManager();
      const selected = new DetailedSensor({
        objName: 'X',
        name: 'X',
        uiName: 'Ex Sensor',
        lat: 1,
        lon: 2,
        alt: 0,
        minAz: 10,
        maxAz: 350,
        minEl: 3,
        maxEl: 80,
        minRng: 5,
        maxRng: 900,
      } as never);

      vi.spyOn(sm, 'isSensorSelected').mockReturnValue(true);
      sm.currentSensors = [selected];
      input('cs-telescope').checked = false;
      input('cs-telescope').dispatchEvent(new Event('click'));
      expect(input('cs-minaz').value).toBe('10');
      expect(input('cs-maxel').value).toBe('80');
      expect(input('cs-maxrange').value).toBe('900');
    });
  });
});
