import { LayersManager } from '@app/app/ui/layers-manager';
import { Container } from '@app/engine/core/container';
import { Singletons } from '@app/engine/core/interfaces';
import { ServiceLocator } from '@app/engine/core/service-locator';
import {
  closeDrawer,
  DRAWER_PLUGIN_ITEM_SELECTOR,
  getDrawerItemPluginId,
  getDrawerItems,
  getRecentDrawerItems,
  openDrawer,
  recordRecentDrawerItem,
  refreshColorSchemeLegend,
  refreshDrawerItemState,
  registerColorSchemeLegend,
  releaseHeldKeys,
  setDrawerDefaultOpenGroups,
  type UiService,
} from '@app/plugin-api/ui';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { vi } from 'vitest';

describe('plugin API UI views and commands', () => {
  beforeEach(() => {
    setupStandardEnvironment([]);
  });

  afterEach(() => vi.restoreAllMocks());

  it('UiService accepts the UI manager', () => {
    const service: UiService = ServiceLocator.getUiManager();

    expect(typeof service.toast).toBe('function');
  });

  it('reads the plugin id of a drawer item element and matches it with the selector', () => {
    const el = document.createElement('div');

    el.className = 'drawer-item';
    el.dataset.pluginId = 'menu-watchlist';
    document.body.appendChild(el);

    expect(el.matches(DRAWER_PLUGIN_ITEM_SELECTOR)).toBe(true);
    expect(getDrawerItemPluginId(el)).toBe('menu-watchlist');
    expect(() => refreshDrawerItemState(el)).not.toThrow();
    el.remove();
  });

  it('getDrawerItems returns menu and utility groups', () => {
    const items = getDrawerItems();

    expect(items.menuGroups).toBeTypeOf('object');
    expect(items.utilityGroups).toBeTypeOf('object');
  });

  it('records and reads recents, newest first', () => {
    recordRecentDrawerItem('menu-a');
    recordRecentDrawerItem('menu-b');

    expect(
      getRecentDrawerItems()
        .map((r) => r.id)
        .slice(0, 2)
    ).toEqual(['menu-b', 'menu-a']);
  });

  it('drawer commands call the drawer and return false without it', () => {
    const drawer = { open: vi.fn(), close: vi.fn(), setDefaultOpenGroups: vi.fn() };

    (ServiceLocator.getUiManager() as unknown as { pluginDrawer: unknown }).pluginDrawer = drawer;
    expect(openDrawer()).toBe(true);
    expect(closeDrawer()).toBe(true);
    expect(setDrawerDefaultOpenGroups(['recent'])).toBe(true);
    expect(drawer.open).toHaveBeenCalled();
    expect(drawer.close).toHaveBeenCalled();
    expect(drawer.setDefaultOpenGroups).toHaveBeenCalledWith(['recent']);

    Container.getInstance().registerSingleton(Singletons.UiManager, undefined as never);
    expect(openDrawer()).toBe(false);
    expect(closeDrawer()).toBe(false);
    expect(setDrawerDefaultOpenGroups([])).toBe(false);
  });

  it('releaseHeldKeys clears held keys and is a no-op without input', () => {
    const keyboard = ServiceLocator.getInputManager().keyboard;

    keyboard.keyStates.set('Shift', true);
    releaseHeldKeys();
    expect(keyboard.keyStates.get('Shift')).toBeUndefined();

    Container.getInstance().registerSingleton(Singletons.InputManager, undefined as never);
    expect(() => releaseHeldKeys()).not.toThrow();
  });

  it('registerColorSchemeLegend adds the legend until disposed', () => {
    const handle = registerColorSchemeLegend({ schemeId: 'TestScheme', html: '<div class="layers-testFlag-box"></div>', flags: ['testFlag'] });

    expect(LayersManager.menuOptions.TestScheme).toBe('<div class="layers-testFlag-box"></div>');
    handle.dispose();
    expect(LayersManager.menuOptions.TestScheme).toBeUndefined();
  });

  it('refreshColorSchemeLegend recolours the legend and returns false without a colour scheme manager', () => {
    const change = vi.spyOn(LayersManager, 'layersColorsChange').mockImplementation(() => undefined);

    expect(refreshColorSchemeLegend()).toBe(true);
    expect(change).toHaveBeenCalled();
    Container.getInstance().registerSingleton(Singletons.ColorSchemeManager, undefined as never);
    expect(refreshColorSchemeLegend()).toBe(false);
  });
});
