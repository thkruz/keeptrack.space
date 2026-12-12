import { SatSelection } from '@app/app/ui/sat-selection';
import { PluginRegistry } from '@app/engine/core/plugin-registry';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { EventBus } from '@app/engine/events/event-bus';
import { EventBusEvent } from '@app/engine/events/event-bus-events';
import { PersistenceManager } from '@app/engine/persistence/persistence-manager';
import { StorageKey } from '@app/engine/persistence/storage-key';
import { getEl } from '@app/engine/utils/get-el';
import { SatelliteSwath } from '@app/plugins/satellite-swath/satellite-swath';
import { SelectSatManager } from '@app/plugins/select-sat-manager/select-sat-manager';
import { defaultSat } from '@test/environment/apiMocks';
import { mockSelection } from '@test/environment/selection-requests';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { websiteInit } from '@test/generic-tests';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type Priv = {
  settings_: Record<string, unknown>;
  writeForm_: () => void;
  onSelectSatData_: (obj: unknown) => void;
};

describe('SatelliteSwath gates', () => {
  let plugin: SatelliteSwath;
  let p: Priv;
  let selected: unknown;

  beforeEach(() => {
    PluginRegistry.unregisterAllPlugins();
    setupStandardEnvironment([SelectSatManager]);
    PersistenceManager.getInstance().removeItem(StorageKey.SATELLITE_SWATH_SETTINGS);
    plugin = new SatelliteSwath();
    p = plugin as unknown as Priv;
    websiteInit(plugin);
    selected = defaultSat;
    mockSelection({ getSelectedSat: () => selected as never });
    settingsManager.isDrawSwath = false;
  });

  afterEach(() => {
    settingsManager.isDrawSwath = false;
    vi.restoreAllMocks();
  });

  describe('getSettingsContribution drawSwath toggle', () => {
    const control = () => {
      const c = plugin.getSettingsContribution().controls.find((x) => x.id === 'drawSwath');

      if (!c || c.type !== 'toggle') {
        throw new Error('drawSwath toggle missing');
      }

      return c;
    };

    it('is disabled until a satellite is selected', () => {
      expect(control().isDisabled?.()).toBe(false);
      selected = null;
      expect(control().isDisabled?.()).toBe(true);
    });

    it('reads the live setting', () => {
      settingsManager.isDrawSwath = true;
      expect(control().get()).toBe(true);
      settingsManager.isDrawSwath = false;
      expect(control().get()).toBe(false);
    });

    it('presses the bottom icon only when the requested state differs from the menu state', () => {
      const click = vi.spyOn(plugin, 'bottomMenuClicked').mockImplementation(() => undefined);

      plugin.isMenuButtonActive = false;
      control().set(false);
      expect(click).not.toHaveBeenCalled();
      control().set(true);
      expect(click).toHaveBeenCalledTimes(1);
    });
  });

  describe('onSelectSatData_', () => {
    it('ignores selections while the layer is off', () => {
      const setTarget = vi.spyOn(ServiceLocator.getScene().swathFactory, 'setTarget');

      EventBus.getInstance().emit(EventBusEvent.selectSatData, defaultSat as never, 0);
      expect(setTarget).not.toHaveBeenCalled();
    });

    it('clears the target for a non-satellite object but keeps the layer on', () => {
      const setTarget = vi.spyOn(ServiceLocator.getScene().swathFactory, 'setTarget');

      settingsManager.isDrawSwath = true;
      p.onSelectSatData_({ id: 5 });

      expect(setTarget).toHaveBeenCalledWith(-1, null);
      expect(settingsManager.isDrawSwath).toBe(true);
    });

    it('targets a newly selected satellite once and skips re-selection of the current target', () => {
      const factory = ServiceLocator.getScene().swathFactory;
      const setTarget = vi.spyOn(factory, 'setTarget');

      settingsManager.isDrawSwath = true;
      p.onSelectSatData_(defaultSat);
      expect(setTarget).toHaveBeenCalledWith(defaultSat.id, expect.objectContaining({ fovDeg: expect.any(Number) }));

      vi.spyOn(factory, 'targetId', 'get').mockReturnValue(defaultSat.id);
      p.onSelectSatData_(defaultSat);
      expect(setTarget).toHaveBeenCalledTimes(1);
    });
  });

  describe('addJs wiring', () => {
    it('closes the settings menu when side menus are hidden', () => {
      const close = vi.spyOn(plugin, 'closeSettingsMenu').mockImplementation(() => undefined);

      EventBus.getInstance().emit(EventBusEvent.hideSideMenus);
      expect(close).toHaveBeenCalled();
    });
  });

  describe('writeForm_', () => {
    it('pushes the settings into the form and shows only the row for the active mode', () => {
      p.settings_ = { ...p.settings_, presetId: 'wide', mode: 'fov', swathKm: 321, fovDeg: 7.5, maxOffNadirDeg: 12, minSunElevDeg: 15, isDaylightOnly: true };
      p.writeForm_();

      expect((getEl('swath-width-km') as HTMLInputElement).value).toBe('321');
      expect((getEl('swath-fov-deg') as HTMLInputElement).value).toBe('7.5');
      expect((getEl('swath-max-off-nadir') as HTMLInputElement).value).toBe('12');
      expect((getEl('swath-min-sun-elev') as HTMLInputElement).value).toBe('15');
      expect((getEl('swath-daylight-only') as HTMLInputElement).checked).toBe(true);
      expect(getEl('swath-width-km-row').classList.contains('swath-hidden')).toBe(true);
      expect(getEl('swath-fov-deg-row').classList.contains('swath-hidden')).toBe(false);

      p.settings_ = { ...p.settings_, mode: 'width', isDaylightOnly: false };
      p.writeForm_();
      expect(getEl('swath-width-km-row').classList.contains('swath-hidden')).toBe(false);
      expect(getEl('swath-fov-deg-row').classList.contains('swath-hidden')).toBe(true);
      expect((getEl('swath-daylight-only') as HTMLInputElement).checked).toBe(false);
    });

    it('fills the nadir readout from the selected satellite', () => {
      p.writeForm_();
      expect(getEl('swath-nadir-readout').textContent).toMatch(/\d/u);
    });

    it('tolerates a missing form', () => {
      document.body.innerHTML = '';
      p.writeForm_();
      expect(document.getElementById('swath-width-km')).toBeNull();
    });
  });
});
