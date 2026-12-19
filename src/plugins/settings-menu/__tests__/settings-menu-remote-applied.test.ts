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
    setEcfOrbitCount: ReturnType<typeof vi.fn>;
  };
  let renderAll: ReturnType<typeof vi.spyOn>;
  let getItem: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    setupStandardEnvironment();
    orbitManager = { drawOrbitsSettingChanged: vi.fn(), updateOrbitType: vi.fn(), setEcfOrbitCount: vi.fn() };
    vi.spyOn(ServiceLocator, 'getOrbitManager').mockReturnValue(orbitManager as Any);
    getItem = vi.fn((key: string) => `value-${key}`);
    vi.spyOn(PersistenceManager, 'getInstance').mockReturnValue({ getItem } as Any);
    renderAll = vi.spyOn(SMP, 'renderAllSections_').mockImplementation(() => undefined);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    settingsManager.urlOverriddenSettingKeys.clear();
  });

  /** Apply keys the way the registry does: each applier with its raw value, then each distinct finalizer once. */
  const applyBatch = (keys: readonly string[]): void => {
    const finalizers = new Set<() => void>();

    for (const key of keys) {
      const finalizer = SMP.applyRemote_(key, `value-${key}`);

      if (typeof finalizer === 'function') {
        finalizers.add(finalizer);
      }
    }
    finalizers.forEach((finalize) => finalize());
  };

  describe('applyRemote_ and its batch finalizer', () => {
    it('redraws orbits for the draw-orbits key and re-renders the menu', () => {
      applyBatch([StorageKey.SETTINGS_DRAW_ORBITS]);

      expect(orbitManager.drawOrbitsSettingChanged).toHaveBeenCalledTimes(1);
      expect(orbitManager.updateOrbitType).not.toHaveBeenCalled();
      expect(renderAll).toHaveBeenCalledTimes(1);
    });

    it('updates the orbit type once for several type keys', () => {
      applyBatch([StorageKey.SETTINGS_DRAW_TRAILING_ORBITS, StorageKey.SETTINGS_DRAW_ECF, StorageKey.SETTINGS_ECF_ORBIT_COUNT]);

      expect(orbitManager.updateOrbitType).toHaveBeenCalledTimes(1);
      expect(orbitManager.drawOrbitsSettingChanged).not.toHaveBeenCalled();
      expect(orbitManager.setEcfOrbitCount).toHaveBeenCalledTimes(1);
      expect(orbitManager.setEcfOrbitCount).toHaveBeenCalledWith(settingsManager.numberOfEcfOrbitsToDraw);
    });

    it('skips keys the URL overrode and keys the table refuses, and does not re-render when nothing applied', () => {
      settingsManager.urlOverriddenSettingKeys.add(StorageKey.SETTINGS_DRAW_ORBITS);

      applyBatch([StorageKey.SETTINGS_DRAW_ORBITS, 'not-a-persisted-setting']);

      expect(orbitManager.drawOrbitsSettingChanged).not.toHaveBeenCalled();
      expect(orbitManager.updateOrbitType).not.toHaveBeenCalled();
      expect(renderAll).not.toHaveBeenCalled();
    });

    it('re-renders without an orbit refresh when an unrelated key applied', () => {
      applyBatch([StorageKey.SETTINGS_DRAW_MILKY_WAY]);

      expect(orbitManager.drawOrbitsSettingChanged).not.toHaveBeenCalled();
      expect(orbitManager.updateOrbitType).not.toHaveBeenCalled();
      expect(renderAll).toHaveBeenCalledTimes(1);
    });
  });
});
