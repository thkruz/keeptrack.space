/* eslint-disable dot-notation */
import { SatSelection } from '@app/app/ui/sat-selection';
import { FocusTarget } from '@app/engine/core/focus-target';
import { PluginRegistry } from '@app/engine/core/plugin-registry';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { ConeMeshFactory } from '@app/engine/rendering/draw-manager/cone-mesh-factory';
import { getEl } from '@app/engine/utils/get-el';
import { SatelliteFov } from '@app/plugins/satellite-fov/satellite-fov';
import { SelectSatManager } from '@app/plugins/select-sat-manager/select-sat-manager';
import { defaultSat } from '@test/environment/apiMocks';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { websiteInit } from '@test/generic-tests';
import { vi } from 'vitest';

const setPrimary = (obj: unknown) => vi.spyOn(FocusTarget.getInstance(), 'getPrimaryObject').mockImplementation((() => obj) as never);

const mkCone = (id: number, name: string, targetObj?: { id: number; name: string }) => ({
  id,
  obj: { id, name },
  targetObj,
  editSettings: vi.fn(),
});

/** A coneFactory double that mirrors the real ConeMeshFactory surface used by SatelliteFov. */
const installFactory = () => {
  const factory = {
    earthCenterMeshes: [] as ReturnType<typeof mkCone>[],
    satToSatMeshes: [] as ReturnType<typeof mkCone>[],
    checkCacheForMesh_: vi.fn().mockReturnValue(null),
    generateMesh: vi.fn(),
    remove: vi.fn(),
    removeByObjectId: vi.fn(),
    removeBySourceAndTarget: vi.fn(),
    editSettings: vi.fn(),
  };

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  (ServiceLocator.getScene() as any).coneFactory = factory;

  return factory;
};

describe('SatelliteFov cone management', () => {
  let plugin: SatelliteFov;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const p = () => plugin as any;
  let factory: ReturnType<typeof installFactory>;
  let sm: SatSelection;

  beforeEach(() => {
    PluginRegistry.unregisterAllPlugins();
    setupStandardEnvironment([SelectSatManager]);
    plugin = new SatelliteFov();
    websiteInit(plugin);
    factory = installFactory();
    sm = SatSelection.getInstance();
    setPrimary(defaultSat);
  });

  afterEach(() => vi.restoreAllMocks());

  describe('toggleFovCone_ (C shortcut)', () => {
    it('does nothing when no satellite is selected', () => {
      setPrimary(null);

      p().toggleFovCone_();

      expect(factory.generateMesh).not.toHaveBeenCalled();
    });
  });

  describe('toggleSatToSatCone_ (V shortcut)', () => {
    it('returns early without a secondary satellite', () => {
      sm.secondarySatObj = null;

      p().toggleSatToSatCone_();

      expect(factory.generateMesh).not.toHaveBeenCalled();
    });
  });

  describe('handleUseSecondarySat_', () => {
    it('toasts when no secondary satellite is selected', () => {
      const toast = vi.spyOn(ServiceLocator.getUiManager(), 'toast').mockImplementation(() => undefined as never);

      sm.secondarySatObj = null;
      p().handleUseSecondarySat_();

      expect(toast).toHaveBeenCalled();
    });

    it('populates the target field with the secondary sccNum', () => {
      sm.secondarySatObj = { sccNum5: null, sccNum: '25544' } as never;

      p().handleUseSecondarySat_();

      expect((getEl('sat-fov-s2s-target-scc') as HTMLInputElement).value).toBe('25544');
    });
  });

  describe('handleCreateSatToSat_', () => {
    const setScc = (v: string) => {
      (getEl('sat-fov-s2s-target-scc') as HTMLInputElement).value = v;
    };

    it('toasts when no source satellite is selected', () => {
      const toast = vi.spyOn(ServiceLocator.getUiManager(), 'toast').mockImplementation(() => undefined as never);

      setPrimary(null);
      p().handleCreateSatToSat_();

      expect(toast).toHaveBeenCalled();
      expect(factory.generateMesh).not.toHaveBeenCalled();
    });

    it('toasts when the target catalog number is empty', () => {
      const toast = vi.spyOn(ServiceLocator.getUiManager(), 'toast').mockImplementation(() => undefined as never);

      setScc('');
      p().handleCreateSatToSat_();

      expect(toast).toHaveBeenCalled();
    });

    it('toasts when the target is not found in the catalog', () => {
      const toast = vi.spyOn(ServiceLocator.getUiManager(), 'toast').mockImplementation(() => undefined as never);
      const catalog = ServiceLocator.getCatalogManager();

      catalog.sccNum2Id = vi.fn().mockReturnValue(null);
      setScc('99999');
      p().handleCreateSatToSat_();

      expect(toast).toHaveBeenCalled();
      expect(factory.generateMesh).not.toHaveBeenCalled();
    });

    it('toasts when the target equals the source', () => {
      const toast = vi.spyOn(ServiceLocator.getUiManager(), 'toast').mockImplementation(() => undefined as never);
      const catalog = ServiceLocator.getCatalogManager();

      catalog.sccNum2Id = vi.fn().mockReturnValue(0);
      catalog.getObject = vi.fn().mockReturnValue({ id: defaultSat.id }) as never;
      setScc('00005');
      p().handleCreateSatToSat_();

      expect(toast).toHaveBeenCalled();
      expect(factory.generateMesh).not.toHaveBeenCalled();
    });

    it('toasts when the FOV angle is out of range', () => {
      const toast = vi.spyOn(ServiceLocator.getUiManager(), 'toast').mockImplementation(() => undefined as never);
      const catalog = ServiceLocator.getCatalogManager();

      catalog.sccNum2Id = vi.fn().mockReturnValue(1);
      catalog.getObject = vi.fn().mockReturnValue({ id: 1 }) as never;
      setScc('25544');
      (getEl('sat-fov-s2s-fov-angle') as HTMLInputElement).value = '500';
      p().handleCreateSatToSat_();

      expect(toast).toHaveBeenCalled();
      expect(factory.generateMesh).not.toHaveBeenCalled();
    });
  });

  describe('readS2sColor_', () => {
    it('reads the four sat-to-sat color inputs', () => {
      (getEl('sat-fov-s2s-red') as HTMLInputElement).value = '0.4';
      (getEl('sat-fov-s2s-green') as HTMLInputElement).value = '0.6';
      (getEl('sat-fov-s2s-blue') as HTMLInputElement).value = '0.8';
      (getEl('sat-fov-s2s-opacity') as HTMLInputElement).value = '0.9';

      expect(p().readS2sColor_()).toEqual([0.4, 0.6, 0.8, 0.9]);
    });
  });

  describe('handleDefaultFormChange_', () => {
    it('rejects an out-of-range FOV and resets the field', () => {
      const toast = vi.spyOn(ServiceLocator.getUiManager(), 'toast').mockImplementation(() => undefined as never);

      (getEl('sat-fov-default-fov-angle') as HTMLInputElement).value = '999';
      p().handleDefaultFormChange_();

      expect(toast).toHaveBeenCalled();
      expect((getEl('sat-fov-default-fov-angle') as HTMLInputElement).value).toBe('3');
      expect(factory.editSettings).not.toHaveBeenCalled();
    });

    it('applies valid default settings to the factory', () => {
      (getEl('sat-fov-default-fov-angle') as HTMLInputElement).value = '4';
      (getEl('sat-fov-default-red') as HTMLInputElement).value = '0.2';
      (getEl('sat-fov-default-green') as HTMLInputElement).value = '0.5';
      (getEl('sat-fov-default-blue') as HTMLInputElement).value = '0.7';
      (getEl('sat-fov-default-opacity') as HTMLInputElement).value = '0.3';

      p().handleDefaultFormChange_();

      expect(factory.editSettings).toHaveBeenCalledWith(expect.objectContaining({ fieldOfView: 4 }));
    });
  });

  describe('getKeyboardShortcuts', () => {
    it('wires C to the FOV cone toggle and V to the sat-to-sat toggle', () => {
      const fov = vi.spyOn(plugin as never, 'toggleFovCone_' as never).mockImplementation(() => undefined);
      const s2s = vi.spyOn(plugin as never, 'toggleSatToSatCone_' as never).mockImplementation(() => undefined);
      const shortcuts = plugin.getKeyboardShortcuts();

      shortcuts.find((s) => s.key === 'C')!.callback();
      shortcuts.find((s) => s.key === 'V')!.callback();

      expect(fov).toHaveBeenCalled();
      expect(s2s).toHaveBeenCalled();
    });
  });
});
