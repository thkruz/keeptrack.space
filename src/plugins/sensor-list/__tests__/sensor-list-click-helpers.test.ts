/* eslint-disable dot-notation */
import { PluginRegistry } from '@app/engine/core/plugin-registry';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { errorManagerInstance } from '@app/engine/utils/errorManager';
import { DateTimeManager } from '@app/plugins/date-time-manager/date-time-manager';
import { SelectSatManager } from '@app/plugins/select-sat-manager/select-sat-manager';
import { makeSiteSource, mockPersistence } from '@app/plugins/sensor/__tests__/saved-site-test-utils';
import { getSavedSites, saveSites } from '@app/plugins/sensor/custom-site-registry';
import { getSavedSiteState } from '@app/plugins/sensor/saved-site-activation';
import { SensorListPlugin } from '@app/plugins/sensor-list/sensor-list';
import { TopMenu } from '@app/plugins/top-menu/top-menu';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { vi } from 'vitest';

describe('SensorListPlugin click helpers', () => {
  let plugin: SensorListPlugin;
  let originalDateTimeFinal: unknown;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const p = () => plugin as any;
  const button = (data: Record<string, string>, id = ''): HTMLElement => {
    const el = document.createElement('button');

    el.className = 'menu-selectable';
    el.id = id;
    Object.assign(el.dataset, data);
    document.body.appendChild(el);

    return el;
  };

  beforeEach(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    originalDateTimeFinal = (DateTimeManager.prototype as any).uiManagerFinal_;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (DateTimeManager.prototype as any).uiManagerFinal_ = vi.fn();
    setupStandardEnvironment([TopMenu, DateTimeManager, SelectSatManager]);
    plugin = new SensorListPlugin();
    document.body.innerHTML = '';
    mockPersistence();
    saveSites([makeSiteSource('Custom Sensor-aaa', 'RIDGE', 40), makeSiteSource('Custom Sensor-bbb', 'COAST', 41)]);
  });

  afterEach(() => {
    document.body.innerHTML = '';
    vi.restoreAllMocks();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (DateTimeManager.prototype as any).uiManagerFinal_ = originalDateTimeFinal;
  });

  describe('resolveMenuTarget_', () => {
    it('returns the element itself, its selectable ancestor, or null', () => {
      const el = button({});
      const child = document.createElement('span');

      el.appendChild(child);
      const resolve = (target: EventTarget | null) => SensorListPlugin['resolveMenuTarget_']({ target } as Event);

      expect(resolve(el)).toBe(el);
      expect(resolve(child)).toBe(el);
      expect(resolve(document.body)).toBeNull();
      expect(resolve(null)).toBeNull();
    });
  });

  describe('handleSavedSiteClick_', () => {
    it('toggles a site: activates it when it was not active, deactivates it when it was, and re-renders', () => {
      const render = vi.spyOn(p(), 'renderSavedSites_').mockImplementation(() => undefined);

      expect(getSavedSiteState('Custom Sensor-aaa')).toBe('saved');
      expect(p().handleSavedSiteClick_(button({ toggleSavedSite: 'Custom Sensor-aaa' }))).toBe(true);
      expect(getSavedSiteState('Custom Sensor-aaa')).toBe('current');
      expect(render).toHaveBeenCalledTimes(1);

      expect(p().handleSavedSiteClick_(button({ toggleSavedSite: 'Custom Sensor-aaa' }))).toBe(true);
      expect(getSavedSiteState('Custom Sensor-aaa')).toBe('saved');
      expect(render).toHaveBeenCalledTimes(2);
    });

    it('removes a site', () => {
      expect(p().handleSavedSiteClick_(button({ removeSavedSite: 'Custom Sensor-aaa' }))).toBe(true);
      expect(getSavedSites().map((site) => site.id)).toEqual(['Custom Sensor-bbb']);
    });

    it('uses a saved site', () => {
      const use = vi.spyOn(SensorListPlugin as never, 'useSavedSite_').mockImplementation(() => undefined);

      expect(p().handleSavedSiteClick_(button({ savedSite: 's3' }))).toBe(true);
      expect(use).toHaveBeenCalledWith('s3');
    });

    it('reports an unhandled click', () => {
      expect(p().handleSavedSiteClick_(button({}))).toBe(false);
    });
  });

  describe('onMenuClick_', () => {
    it('ignores clicks outside a selectable element', () => {
      const content = vi.spyOn(p(), 'sensorListContentClick').mockImplementation(() => undefined);

      p().onMenuClick_({ target: document.body } as Event);
      expect(content).not.toHaveBeenCalled();
    });

    it('stops after a saved-site click', () => {
      vi.spyOn(p(), 'handleSavedSiteClick_').mockReturnValue(true);
      const content = vi.spyOn(p(), 'sensorListContentClick').mockImplementation(() => undefined);

      p().onMenuClick_({ target: button({ savedSite: 'x' }) } as unknown as Event);
      expect(content).not.toHaveBeenCalled();
    });

    it('resets the sensor selection from the reset button', () => {
      const reset = vi.spyOn(ServiceLocator.getSensorManager(), 'resetSensorSelected').mockImplementation(() => undefined);
      const content = vi.spyOn(p(), 'sensorListContentClick').mockImplementation(() => undefined);

      p().onMenuClick_({ target: button({}, 'reset-sensor-button') } as unknown as Event);
      expect(reset).toHaveBeenCalled();
      expect(content).not.toHaveBeenCalled();
    });

    it('toggles group markers or selects a sensor', () => {
      const mark = vi.spyOn(p(), 'toggleSensorGroupMarkers_').mockImplementation(() => undefined);
      const content = vi.spyOn(p(), 'sensorListContentClick').mockImplementation(() => undefined);

      p().onMenuClick_({ target: button({ markGroup: 'g1' }) } as unknown as Event);
      expect(mark).toHaveBeenCalledWith('g1');
      expect(content).not.toHaveBeenCalled();

      p().onMenuClick_({ target: button({ sensor: 'COD' }) } as unknown as Event);
      expect(content).toHaveBeenCalledWith('COD');
      p().onMenuClick_({ target: button({}) } as unknown as Event);
      expect(content).toHaveBeenLastCalledWith('');
    });
  });

  describe('sensors in FOV link', () => {
    it('hides the link for a non-satellite and shows it for a satellite, adding the link once', () => {
      document.body.innerHTML = '<div id="actions-section"></div><div id="sensors-in-fov-link"></div>';
      const link = document.getElementById('sensors-in-fov-link') as HTMLElement;
      const add = vi.spyOn(p(), 'addSensorsInFovLink_').mockImplementation(() => undefined);

      vi.spyOn(PluginRegistry, 'getPlugin').mockReturnValue({} as never);
      p().isSensorLinksAdded = false;
      p().onSelectSatDataForFovLink_({ isSatellite: () => false });
      expect(link.style.display).toBe('none');
      expect(add).not.toHaveBeenCalled();

      p().onSelectSatDataForFovLink_({ isSatellite: () => true });
      expect(link.style.display).not.toBe('none');
      expect(add).toHaveBeenCalledTimes(1);
      expect(p().isSensorLinksAdded).toBe(true);

      p().onSelectSatDataForFovLink_({ isSatellite: () => true });
      expect(add).toHaveBeenCalledTimes(1);
    });

    it('adds the link markup and wires its click to showSensorsInFov_', () => {
      document.body.innerHTML = '<div id="actions-section"></div>';
      const show = vi.spyOn(SensorListPlugin as never, 'showSensorsInFov_').mockImplementation(() => undefined);

      p().addSensorsInFovLink_();
      (document.getElementById('sensors-in-fov-link') as HTMLElement).click();
      expect(show).toHaveBeenCalledTimes(1);
    });

    it('draws sensor lines only for a selected satellite', () => {
      const create = vi.spyOn(ServiceLocator.getLineManager(), 'createSensorsToSatFovOnly').mockImplementation(() => undefined);
      const getPlugin = vi.spyOn(PluginRegistry, 'getPlugin');

      getPlugin.mockReturnValue(null as never);
      SensorListPlugin['showSensorsInFov_']();
      expect(create).not.toHaveBeenCalled();

      getPlugin.mockReturnValue({ getSelectedSat: () => ({ isSatellite: () => false }) } as never);
      SensorListPlugin['showSensorsInFov_']();
      expect(create).not.toHaveBeenCalled();

      const sat = { isSatellite: () => true };

      getPlugin.mockReturnValue({ getSelectedSat: () => sat } as never);
      SensorListPlugin['showSensorsInFov_']();
      expect(create).toHaveBeenCalledWith(sat);
    });
  });

  describe('sensor group rendering', () => {
    it('findValidSensorGroup_ rejects an empty name, an unknown group and an incomplete group', () => {
      expect(() => p().findValidSensorGroup_('')).toThrow('Name parameter is required');
      expect(() => p().findValidSensorGroup_('nope')).toThrow('No sensor group found with name: nope');
      p().sensorGroups_ = [{ name: 'half', header: 'H', list: undefined, topLink: undefined }];
      expect(() => p().findValidSensorGroup_('half')).toThrow('Sensor group half is missing required properties');
      const full = { name: 'full', header: 'H', list: [], topLink: { name: 'n', badge: 'b' } };

      p().sensorGroups_ = [full];
      expect(p().findValidSensorGroup_('full')).toBe(full);
    });

    it('resolveGroupSensors_ drops unknown sensors with a warning', () => {
      const warn = vi.spyOn(errorManagerInstance, 'warn').mockImplementation(() => undefined);
      const result = SensorListPlugin['resolveGroupSensors_']({ list: ['definitely-not-a-sensor'] } as never);

      expect(result).toEqual([]);
      expect(warn).toHaveBeenCalledTimes(1);
    });

    it('genericSensors_ warns and returns an empty string when the group cannot be rendered', () => {
      const warn = vi.spyOn(errorManagerInstance, 'warn').mockImplementation(() => undefined);

      expect(p().genericSensors_('nope')).toBe('');
      expect(warn).toHaveBeenCalledTimes(1);
    });
  });
});
