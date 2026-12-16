import { ServiceLocator } from '@app/engine/core/service-locator';
import { PersistenceManager } from '@app/engine/persistence/persistence-manager';
import { StorageKey } from '@app/engine/persistence/storage-key';
import { SettingsMenuPlugin } from '@app/plugins/settings-menu/settings-menu';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { vi } from 'vitest';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;

const SMP = SettingsMenuPlugin as Any;

describe('SettingsMenuPlugin remote settings applied', () => {
  let orbitManager: {
    drawOrbitsSettingChanged: ReturnType<typeof vi.fn>;
    updateOrbitType: ReturnType<typeof vi.fn>;
    orbitThreadMgr: { sendSettingsUpdate: ReturnType<typeof vi.fn> };
  };
  let renderAll: ReturnType<typeof vi.spyOn>;
  let getItem: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    setupStandardEnvironment();
    orbitManager = { drawOrbitsSettingChanged: vi.fn(), updateOrbitType: vi.fn(), orbitThreadMgr: { sendSettingsUpdate: vi.fn() } };
    vi.spyOn(ServiceLocator, 'getOrbitManager').mockReturnValue(orbitManager as Any);
    getItem = vi.fn((key: string) => `value-${key}`);
    vi.spyOn(PersistenceManager, 'getInstance').mockReturnValue({ getItem } as Any);
    renderAll = vi.spyOn(SMP, 'renderAllSections_').mockImplementation(() => undefined);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    settingsManager.urlOverriddenSettingKeys.clear();
  });

  describe('orbitUpdateForKey_', () => {
    it('maps each orbit key to its refresh, and anything else to none', () => {
      expect(SMP.orbitUpdateForKey_(StorageKey.SETTINGS_DRAW_ORBITS)).toBe('redraw');
      expect(SMP.orbitUpdateForKey_(StorageKey.SETTINGS_DRAW_TRAILING_ORBITS)).toBe('orbitType');
      expect(SMP.orbitUpdateForKey_(StorageKey.SETTINGS_DRAW_ECF)).toBe('orbitType');
      expect(orbitManager.orbitThreadMgr.sendSettingsUpdate).not.toHaveBeenCalled();
      expect(SMP.orbitUpdateForKey_(StorageKey.SETTINGS_ECF_ORBIT_COUNT)).toBe('orbitType');
      expect(orbitManager.orbitThreadMgr.sendSettingsUpdate).toHaveBeenCalledTimes(1);
      expect(orbitManager.orbitThreadMgr.sendSettingsUpdate).toHaveBeenCalledWith(settingsManager.numberOfEcfOrbitsToDraw);
      expect(SMP.orbitUpdateForKey_(StorageKey.SETTINGS_DRAW_MILKY_WAY)).toBe('none');
    });
  });

  describe('onRemoteSettingsApplied_', () => {
    it('redraws orbits for the draw-orbits key and re-renders the menu', () => {
      SMP.onRemoteSettingsApplied_([StorageKey.SETTINGS_DRAW_ORBITS]);

      expect(getItem).toHaveBeenCalledWith(StorageKey.SETTINGS_DRAW_ORBITS);
      expect(orbitManager.drawOrbitsSettingChanged).toHaveBeenCalledTimes(1);
      expect(orbitManager.updateOrbitType).not.toHaveBeenCalled();
      expect(renderAll).toHaveBeenCalledTimes(1);
    });

    it('updates the orbit type once for several type keys', () => {
      SMP.onRemoteSettingsApplied_([StorageKey.SETTINGS_DRAW_TRAILING_ORBITS, StorageKey.SETTINGS_DRAW_ECF, StorageKey.SETTINGS_ECF_ORBIT_COUNT]);

      expect(orbitManager.updateOrbitType).toHaveBeenCalledTimes(1);
      expect(orbitManager.drawOrbitsSettingChanged).not.toHaveBeenCalled();
      expect(orbitManager.orbitThreadMgr.sendSettingsUpdate).toHaveBeenCalledTimes(1);
    });

    it('skips keys the URL overrode and keys the table refuses, and does not re-render when nothing applied', () => {
      settingsManager.urlOverriddenSettingKeys.add(StorageKey.SETTINGS_DRAW_ORBITS);

      SMP.onRemoteSettingsApplied_([StorageKey.SETTINGS_DRAW_ORBITS, 'not-a-persisted-setting' as StorageKey]);

      expect(getItem).toHaveBeenCalledTimes(1);
      expect(getItem).toHaveBeenCalledWith('not-a-persisted-setting');
      expect(orbitManager.drawOrbitsSettingChanged).not.toHaveBeenCalled();
      expect(orbitManager.updateOrbitType).not.toHaveBeenCalled();
      expect(renderAll).not.toHaveBeenCalled();
    });

    it('re-renders without an orbit refresh when an unrelated key applied', () => {
      SMP.onRemoteSettingsApplied_([StorageKey.SETTINGS_DRAW_MILKY_WAY]);

      expect(orbitManager.drawOrbitsSettingChanged).not.toHaveBeenCalled();
      expect(orbitManager.updateOrbitType).not.toHaveBeenCalled();
      expect(renderAll).toHaveBeenCalledTimes(1);
    });
  });
});
