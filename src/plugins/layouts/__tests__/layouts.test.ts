import { PluginRegistry } from '@app/engine/core/plugin-registry';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { PersistenceManager, StorageKey } from '@app/engine/utils/persistence-manager';
import { BUILT_IN_LAYOUTS, LayoutStore } from '@app/plugins/layouts/layout-store';
import { Layouts } from '@app/plugins/layouts/layouts';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { standardPluginSuite } from '@test/generic-tests';
import { vi } from 'vitest';

describe('Layouts', () => {
  beforeEach(() => {
    setupStandardEnvironment();
  });

  standardPluginSuite(Layouts, 'Layouts');
});

describe('Layouts behaviour', () => {
  let plugin: Layouts;
  let statusBar: { isVisible: boolean; hiddenItemIds: string[]; setVisible: ReturnType<typeof vi.fn>; setItemHidden: ReturnType<typeof vi.fn> };
  let theme: { theme: string; setTheme: ReturnType<typeof vi.fn> };
  let sensorManager: Record<string, ReturnType<typeof vi.fn>>;
  let colorManager: { currentColorScheme: { id: string }; colorSchemeInstances: Record<string, { id: string }>; setColorScheme: ReturnType<typeof vi.fn> };
  let menuPlugin: { id: string; sideMenuElementName: string; bottomIconElementName: string; isMenuButtonActive: boolean; bottomMenuClicked: ReturnType<typeof vi.fn> };
  let toast: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    setupStandardEnvironment();
    localStorage.clear();
    PersistenceManager.getInstance().removeItem(StorageKey.SAVED_LAYOUTS);
    Layouts.resetForTests();
    statusBar = { isVisible: true, hiddenItemIds: ['StatusBar.fps'], setVisible: vi.fn(), setItemHidden: vi.fn() };
    theme = { theme: 'light', setTheme: vi.fn() };
    sensorManager = {
      getSensor: vi.fn(() => ({ objName: 'COD' })),
      getAllSensors: vi.fn(() => [{ objName: 'COD' }, { objName: 'BLE' }]),
      setSensor: vi.fn(),
      isSensorSelected: vi.fn(() => true),
      resetSensorSelected: vi.fn(),
    };
    colorManager = {
      currentColorScheme: { id: 'CountryColorScheme' },
      colorSchemeInstances: { CountryColorScheme: { id: 'CountryColorScheme' }, ObjectTypeColorScheme: { id: 'ObjectTypeColorScheme' } },
      setColorScheme: vi.fn(),
    };
    menuPlugin = {
      id: 'SensorListPlugin',
      bottomIconElementName: 'sensor-list-bottom-icon',
      isMenuButtonActive: true,
      sideMenuElementName: 'x-menu',
      bottomMenuClicked: vi.fn(function (this: { isMenuButtonActive: boolean }) {
        this.isMenuButtonActive = !this.isMenuButtonActive;
      }),
    };
    toast = vi.fn();
    vi.spyOn(PluginRegistry, 'plugins', 'get').mockReturnValue([menuPlugin] as never);
    vi.spyOn(PluginRegistry, 'getPluginByName').mockImplementation(((name: string) => {
      if (name === 'StatusBar') {
        return statusBar;
      }
      if (name === 'ThemeSwitcher') {
        return theme;
      }
      if (name === 'SensorListPlugin') {
        return menuPlugin;
      }

      return null;
    }) as never);
    vi.spyOn(ServiceLocator, 'getSensorManager').mockReturnValue(sensorManager as never);
    vi.spyOn(ServiceLocator, 'getColorSchemeManager').mockReturnValue(colorManager as never);
    vi.spyOn(ServiceLocator, 'getUiManager').mockReturnValue({ toast, pluginDrawer: { setDefaultOpenGroups: vi.fn() } } as never);
    plugin = new Layouts();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('captures menus, scheme, sensor, status bar and theme', () => {
    const captured = plugin.capture('Mine');

    expect(captured.menus).toEqual(['SensorListPlugin']);
    expect(captured.colorScheme).toBe('CountryColorScheme');
    expect(captured.sensor).toBe('COD');
    expect(captured.statusBar).toEqual({ visible: true, hiddenItems: ['StatusBar.fps'] });
    expect(captured.theme).toBe('light');
  });

  it('persists a saved layout and reads it back', () => {
    const saved = plugin.saveCurrent('Mine');

    expect(saved?.id.startsWith('user:')).toBe(true);
    expect(LayoutStore.loadUserLayouts().map((l) => l.name)).toEqual(['Mine']);
    expect(toast).toHaveBeenCalled();
  });

  it('replaces a layout saved twice under the same name', () => {
    plugin.saveCurrent('Mine');
    plugin.saveCurrent('mine');
    expect(LayoutStore.loadUserLayouts()).toHaveLength(1);
  });

  it('applies each piece through the owning API', () => {
    const saved = plugin.saveCurrent('Mine');

    statusBar.hiddenItemIds = [];
    statusBar.isVisible = false;
    sensorManager.getSensor.mockReturnValue(null);
    colorManager.currentColorScheme = { id: 'ObjectTypeColorScheme' };
    menuPlugin.isMenuButtonActive = false;
    theme.theme = 'graphite';

    const skipped = plugin.apply(saved!);

    expect(skipped).toEqual([]);
    expect(theme.setTheme).toHaveBeenCalledWith('light');
    expect(statusBar.setItemHidden).toHaveBeenCalledWith('StatusBar.fps', true);
    expect(statusBar.setVisible).toHaveBeenCalledWith(true);
    expect(colorManager.setColorScheme).toHaveBeenCalledWith(colorManager.colorSchemeInstances.CountryColorScheme);
    expect(sensorManager.setSensor).toHaveBeenCalledWith({ objName: 'COD' });
    expect(menuPlugin.bottomMenuClicked).toHaveBeenCalledTimes(1);
    expect(menuPlugin.isMenuButtonActive).toBe(true);
  });

  it('skips missing plugins and sensors and reports them in one toast', () => {
    const skipped = plugin.apply({
      id: 'user:x',
      name: 'Gone',
      menus: ['NoSuchPlugin'],
      sensor: 'NOPE',
      colorScheme: 'NoScheme',
    });

    expect(skipped).toHaveLength(3);
    expect(toast).toHaveBeenCalledTimes(1);
    expect(sensorManager.setSensor).not.toHaveBeenCalled();
    expect(colorManager.setColorScheme).not.toHaveBeenCalled();
  });

  it('closes open menus the layout does not list', () => {
    plugin.apply({ id: 'user:y', name: 'Empty', menus: [] });
    expect(menuPlugin.isMenuButtonActive).toBe(false);
  });

  it('clears the sensor when the layout says none', () => {
    plugin.apply({ id: 'user:z', name: 'None', sensor: null });
    expect(sensorManager.resetSensorSelected).toHaveBeenCalled();
  });

  it('deletes user layouts but never built-ins', () => {
    const saved = plugin.saveCurrent('Mine')!;

    expect(plugin.deleteLayout(saved.id)).toBe(true);
    expect(LayoutStore.loadUserLayouts()).toEqual([]);
    expect(plugin.deleteLayout(BUILT_IN_LAYOUTS[0].id)).toBe(false);
    expect(plugin.getLayouts().filter((l) => l.isBuiltIn)).toHaveLength(3);
  });

  it('refuses a built-in name and an empty name', () => {
    expect(plugin.saveCurrent('   ')).toBeNull();
    expect(plugin.saveCurrent(plugin.layoutName(BUILT_IN_LAYOUTS[0]))).toBeNull();
    expect(LayoutStore.loadUserLayouts()).toEqual([]);
  });

  it('ignores stored entries that try to pose as built-ins or are malformed', () => {
    PersistenceManager.getInstance().saveItem(
      StorageKey.SAVED_LAYOUTS,
      JSON.stringify([{ id: 'builtin:operator', name: 'x' }, { id: 'user:a' }, { id: 'user:b', name: 'ok', theme: 'bogus' }])
    );
    expect(LayoutStore.loadUserLayouts().map((l) => l.name)).toEqual(['ok']);
  });

  it('offers save, apply and delete commands', () => {
    plugin.saveCurrent('Mine');
    const labels = plugin.getCommandPaletteCommands().map((c) => c.id);

    expect(labels).toContain('Layouts.save');
    expect(labels.filter((id) => id.startsWith('Layouts.apply.'))).toHaveLength(4);
    expect(labels.filter((id) => id.startsWith('Layouts.delete.'))).toHaveLength(1);
  });

  it('saves from the inline panel without window.prompt', () => {
    const promptSpy = vi.spyOn(window, 'prompt');

    plugin.openPanel(true);
    const input = document.querySelector<HTMLInputElement>('.kt-layouts-name')!;

    input.value = 'Panel';
    document.querySelector<HTMLFormElement>('.kt-layouts-form')!.dispatchEvent(new Event('submit', { cancelable: true }));
    expect(LayoutStore.loadUserLayouts().map((l) => l.name)).toEqual(['Panel']);
    expect(promptSpy).not.toHaveBeenCalled();
    plugin.closePanel();
  });
});
