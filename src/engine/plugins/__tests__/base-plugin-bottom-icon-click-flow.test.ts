import { BottomMenu } from '@app/app/ui/bottom-menu';
import { MenuMode } from '@app/engine/core/interfaces';
import { PluginRegistry } from '@app/engine/core/plugin-registry';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { EventBus } from '@app/engine/events/event-bus';
import { EventBusEvent } from '@app/engine/events/event-bus-events';
import { KeepTrackPlugin } from '@app/engine/plugins/base-plugin';
import { IconPlacement } from '@app/engine/plugins/core/plugin-capabilities';
import { errorManagerInstance } from '@app/engine/utils/errorManager';
import { OfflineIconBehavior } from '@app/settings/core-settings';
import { mockPrimaryFocus } from '@test/environment/selection-requests';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyPlugin = any;

const makeBare = (extra: Record<string, unknown> = {}): AnyPlugin => {
  const plugin = Object.create(KeepTrackPlugin.prototype) as AnyPlugin;

  plugin.id = 'ClickFlow';
  plugin.bottomIconElementName = 'click-flow-icon';
  Object.assign(plugin, extra);

  return plugin;
};

/** Capture handlers registered through EventBus.on, keyed by event. */
const captureHandlers = () => {
  const handlers: Record<string, (...args: unknown[]) => void> = {};

  vi.spyOn(EventBus.getInstance(), 'on').mockImplementation(((event: string, cb: (...args: unknown[]) => void) => {
    handlers[event] = cb;
  }) as never);

  return handlers;
};

describe('KeepTrackPlugin bottom icon click flow', () => {
  beforeEach(() => {
    setupStandardEnvironment();
    document.body.innerHTML = '';
  });

  afterEach(() => {
    vi.restoreAllMocks();
    document.body.innerHTML = '';
  });

  describe('hideUnusedMenuModes', () => {
    const menuIds = [
      BottomMenu.catalogMenuId,
      BottomMenu.sensorsMenuId,
      BottomMenu.eventsMenuId,
      BottomMenu.createMenuId,
      BottomMenu.analysisMenuId,
      BottomMenu.conjunctionsMenuId,
      BottomMenu.displayMenuId,
      BottomMenu.toolsMenuId,
      BottomMenu.settingsMenuId,
      BottomMenu.experimentalMenuId,
      BottomMenu.allMenuId,
    ];

    it('hides the menu of every mode with no registered icons and keeps the all menu', () => {
      document.body.innerHTML = menuIds.map((id) => `<div id="${id}"></div>`).join('');

      KeepTrackPlugin.hideUnusedMenuModes();

      for (const id of menuIds.slice(0, 10)) {
        expect((document.getElementById(id) as HTMLElement).style.display).toBe('none');
      }
      expect((document.getElementById(BottomMenu.allMenuId) as HTMLElement).style.display).toBe('');
    });

    it('keeps a menu visible when an icon is registered for its mode', () => {
      document.body.innerHTML = menuIds.map((id) => `<div id="${id}"></div>`).join('');
      KeepTrackPlugin.registeredMenus[MenuMode.TOOLS].push('some-icon');

      try {
        KeepTrackPlugin.hideUnusedMenuModes();
      } finally {
        KeepTrackPlugin.registeredMenus[MenuMode.TOOLS].pop();
      }

      expect((document.getElementById(BottomMenu.toolsMenuId) as HTMLElement).style.display).toBe('');
      expect((document.getElementById(BottomMenu.catalogMenuId) as HTMLElement).style.display).toBe('none');
    });
  });

  describe('addJs handler registration', () => {
    it('registers the click handler with the custom callback and both hide handlers', () => {
      const callback = vi.fn();
      const plugin = makeBare({
        sideMenuElementName: 'menu',
        sideMenuSecondaryHtml: 's',
        bottomIconCallback: callback,
        registerBottomMenuClicked: vi.fn(),
        registerHideSideMenu: vi.fn(),
        closeSideMenu: vi.fn(),
        closeSecondaryMenu: vi.fn(),
      });

      plugin.registerBottomIconHandlers_();

      expect(plugin.registerBottomMenuClicked).toHaveBeenCalledWith(callback);
      expect(plugin.registerHideSideMenu).toHaveBeenCalledTimes(2);
      expect(plugin.registerHideSideMenu.mock.calls[0][0]).toBe('click-flow-icon');
    });

    it('registers the click handler without a callback when none is set', () => {
      const plugin = makeBare({ registerBottomMenuClicked: vi.fn(), registerHideSideMenu: vi.fn() });

      plugin.registerBottomIconHandlers_();

      expect(plugin.registerBottomMenuClicked).toHaveBeenCalledWith();
      expect(plugin.registerHideSideMenu).not.toHaveBeenCalled();
    });

    it('registers nothing for a hidden bottom icon', () => {
      const plugin = makeBare({ isBottomIconHidden_: true, sideMenuElementName: 'menu', registerBottomMenuClicked: vi.fn(), registerHideSideMenu: vi.fn() });

      plugin.registerBottomIconHandlers_();

      expect(plugin.registerBottomMenuClicked).not.toHaveBeenCalled();
      expect(plugin.registerHideSideMenu).not.toHaveBeenCalled();
    });

    it('records the icon in each of its menu modes', () => {
      const plugin = makeBare({ menuMode: [MenuMode.EXPERIMENTAL, MenuMode.ALL], iconPlacement: IconPlacement.BOTTOM_ONLY, registerMenuMode: vi.fn() });
      const before = KeepTrackPlugin.registeredMenus[MenuMode.EXPERIMENTAL].length;

      plugin.registerMenuModeHandlers_();

      expect(plugin.registerMenuMode).toHaveBeenCalledTimes(1);
      expect(KeepTrackPlugin.registeredMenus[MenuMode.EXPERIMENTAL]).toHaveLength(before + 1);
      expect(KeepTrackPlugin.registeredMenus[MenuMode.EXPERIMENTAL].at(-1)).toBe('click-flow-icon');
      KeepTrackPlugin.registeredMenus[MenuMode.EXPERIMENTAL].pop();
      KeepTrackPlugin.registeredMenus[MenuMode.ALL].pop();
    });

    it('skips menu mode registration for utility-only icons', () => {
      const plugin = makeBare({ menuMode: [MenuMode.TOOLS], iconPlacement: IconPlacement.UTILITY_ONLY, registerMenuMode: vi.fn() });

      plugin.registerMenuModeHandlers_();

      expect(plugin.registerMenuMode).not.toHaveBeenCalled();
    });
  });

  describe('selection requirement handlers', () => {
    const run = (extra: Record<string, unknown>) => {
      const handlers = captureHandlers();
      const plugin = makeBare({ disableForMissingSelection_: vi.fn(), setBottomIconToEnabled: vi.fn(), ...extra });

      plugin.registerSelectionRequirementHandlers_();

      return { plugin, handlers };
    };

    it('registers nothing when no selection is required', () => {
      const { handlers } = run({});

      expect(Object.keys(handlers)).toHaveLength(0);
    });

    it('sensor and satellite: disables for a non-satellite and enables for a satellite with a sensor', () => {
      vi.spyOn(ServiceLocator, 'getSensorManager').mockReturnValue({ isSensorSelected: () => true } as never);
      const { plugin, handlers } = run({ isRequireSensorSelected: true, isRequireSatelliteSelected: true });

      handlers[EventBusEvent.selectSatData]({ isSatellite: () => false });
      expect(plugin.disableForMissingSelection_).toHaveBeenCalledTimes(1);
      expect(plugin.setBottomIconToEnabled).not.toHaveBeenCalled();

      handlers[EventBusEvent.selectSatData]({ isSatellite: () => true });
      expect(plugin.setBottomIconToEnabled).toHaveBeenCalledTimes(1);
    });

    it('sensor and satellite: disables when no sensor is selected and stays disabled while offline', () => {
      const sensorSelected = vi.fn(() => false);

      vi.spyOn(ServiceLocator, 'getSensorManager').mockReturnValue({ isSensorSelected: sensorSelected } as never);
      const { plugin, handlers } = run({ isRequireSensorSelected: true, isRequireSatelliteSelected: true, isOfflineDisabled_: true });

      handlers[EventBusEvent.selectSatData]({ isSatellite: () => true });
      expect(plugin.disableForMissingSelection_).toHaveBeenCalledTimes(1);

      sensorSelected.mockReturnValue(true);
      handlers[EventBusEvent.selectSatData]({ isSatellite: () => true });
      expect(plugin.setBottomIconToEnabled).not.toHaveBeenCalled();
    });

    it('satellite only: disables for no or unsupported selection and enables otherwise', () => {
      const supported = vi.fn(() => true);
      const { plugin, handlers } = run({ isRequireSatelliteSelected: true, isSelectionSupported_: supported });

      handlers[EventBusEvent.selectSatData](null);
      expect(plugin.disableForMissingSelection_).toHaveBeenCalledTimes(1);

      supported.mockReturnValue(false);
      handlers[EventBusEvent.selectSatData]({});
      expect(plugin.disableForMissingSelection_).toHaveBeenCalledTimes(2);

      supported.mockReturnValue(true);
      handlers[EventBusEvent.selectSatData]({});
      expect(plugin.setBottomIconToEnabled).toHaveBeenCalledTimes(1);
      expect(supported).toHaveBeenCalledTimes(2);
    });

    it('sensor only: disables with neither sensor nor id and enables otherwise', () => {
      const { plugin, handlers } = run({ isRequireSensorSelected: true });

      handlers[EventBusEvent.setSensor](null, null);
      expect(plugin.disableForMissingSelection_).toHaveBeenCalledTimes(1);

      handlers[EventBusEvent.setSensor](null, 'id');
      expect(plugin.setBottomIconToEnabled).toHaveBeenCalledTimes(1);
    });
  });

  describe('bottomMenuClick handling', () => {
    it('ignores clicks addressed to other icons', () => {
      const handlers = captureHandlers();
      const callback = vi.fn();
      const plugin = makeBare({ handleOwnBottomIconClick_: vi.fn(), registerSelectionRequirementHandlers_: vi.fn() });

      plugin.registerBottomMenuClicked(callback);
      handlers[EventBusEvent.bottomMenuClick]('other-icon');
      expect(plugin.handleOwnBottomIconClick_).not.toHaveBeenCalled();

      handlers[EventBusEvent.bottomMenuClick]('click-flow-icon');
      expect(plugin.handleOwnBottomIconClick_).toHaveBeenCalledWith(callback);
    });

    it('deactivates an active icon, hides the side menus and still runs the callback', () => {
      document.body.innerHTML = '<div id="click-flow-icon" class="bmenu-item-selected"></div><div id="ClickFlow-utility-icon" class="bmenu-item-selected"></div>';
      const callback = vi.fn();
      const plugin = makeBare({ isMenuButtonActive: true, sideMenuElementName: 'menu', hideSideMenus: vi.fn(), markMenuButtonInactive_: vi.fn() });

      plugin.handleOwnBottomIconClick_(callback);

      expect(plugin.hideSideMenus).toHaveBeenCalledTimes(1);
      expect(plugin.markMenuButtonInactive_).toHaveBeenCalledTimes(1);
      expect(document.getElementById('click-flow-icon')?.classList.contains('bmenu-item-selected')).toBe(false);
      expect(document.getElementById('ClickFlow-utility-icon')?.classList.contains('bmenu-item-selected')).toBe(false);
      expect(callback).toHaveBeenCalledTimes(1);
    });

    it('does not hide side menus when deactivating a plugin without a side menu', () => {
      const plugin = makeBare({ isMenuButtonActive: true, hideSideMenus: vi.fn(), markMenuButtonInactive_: vi.fn() });

      plugin.handleOwnBottomIconClick_(vi.fn());

      expect(plugin.hideSideMenus).not.toHaveBeenCalled();
    });

    it('skips the callback when activation is rejected', () => {
      const callback = vi.fn();
      const plugin = makeBare({ activateFromBottomIconClick_: vi.fn(() => false) });

      plugin.handleOwnBottomIconClick_(callback);

      expect(callback).not.toHaveBeenCalled();
    });

    it('runs the callback after a successful activation', () => {
      const callback = vi.fn();
      const plugin = makeBare({ activateFromBottomIconClick_: vi.fn(() => true) });

      plugin.handleOwnBottomIconClick_(callback);

      expect(callback).toHaveBeenCalledTimes(1);
    });
  });

  describe('activateFromBottomIconClick_', () => {
    it('rejects through the login gate without selecting anything', () => {
      const warn = vi.spyOn(errorManagerInstance, 'warn').mockImplementation(() => undefined);
      const plugin = makeBare({ isLoginRequired: true, isLoginGateValid_: () => false, shakeBottomIcon: vi.fn(), selectBottomIconAndOpenMenu_: vi.fn() });

      expect(plugin.activateFromBottomIconClick_()).toBe(false);
      expect(warn).toHaveBeenCalledTimes(1);
      expect(plugin.shakeBottomIcon).toHaveBeenCalledTimes(1);
      expect(plugin.selectBottomIconAndOpenMenu_).not.toHaveBeenCalled();
    });

    it('rejects when a required selection is missing', () => {
      const plugin = makeBare({ verifyRequiredSelections_: vi.fn(() => false), selectBottomIconAndOpenMenu_: vi.fn() });

      expect(plugin.activateFromBottomIconClick_()).toBe(false);
      expect(plugin.selectBottomIconAndOpenMenu_).not.toHaveBeenCalled();
    });

    it('selects the icon when it is enabled', () => {
      const plugin = makeBare({ isLoginRequired: true, isLoginGateValid_: () => true, isIconDisabled: false, selectBottomIconAndOpenMenu_: vi.fn() });

      expect(plugin.activateFromBottomIconClick_()).toBe(true);
      expect(plugin.selectBottomIconAndOpenMenu_).toHaveBeenCalledTimes(1);
    });

    it('accepts the click but does not select a disabled icon', () => {
      const plugin = makeBare({ isIconDisabled: true, selectBottomIconAndOpenMenu_: vi.fn() });

      expect(plugin.activateFromBottomIconClick_()).toBe(true);
      expect(plugin.selectBottomIconAndOpenMenu_).not.toHaveBeenCalled();
    });
  });

  describe('verifyRequiredSelections_', () => {
    it('passes when nothing is required', () => {
      expect(makeBare().verifyRequiredSelections_()).toBe(true);
    });

    it('fails on a missing sensor and does not check the satellite', () => {
      const plugin = makeBare({
        isRequireSensorSelected: true,
        isRequireSatelliteSelected: true,
        verifySensorSelected: vi.fn(() => false),
        verifySatelliteSelected: vi.fn(() => true),
      });

      expect(plugin.verifyRequiredSelections_()).toBe(false);
      expect(plugin.verifySatelliteSelected).not.toHaveBeenCalled();
    });

    it('fails on a missing satellite', () => {
      const plugin = makeBare({ isRequireSatelliteSelected: true, verifySatelliteSelected: vi.fn(() => false) });

      expect(plugin.verifyRequiredSelections_()).toBe(false);
    });

    it('passes when both required selections exist', () => {
      const plugin = makeBare({ isRequireSensorSelected: true, isRequireSatelliteSelected: true, verifySensorSelected: () => true, verifySatelliteSelected: () => true });

      expect(plugin.verifyRequiredSelections_()).toBe(true);
    });
  });

  describe('selectBottomIconAndOpenMenu_', () => {
    it('opens the side menu and marks both icons selected', () => {
      document.body.innerHTML = '<div id="click-flow-icon"></div><div id="ClickFlow-utility-icon"></div>';
      const plugin = makeBare({ sideMenuElementName: 'menu', openSideMenu: vi.fn(), hideSideMenus: vi.fn() });

      plugin.selectBottomIconAndOpenMenu_();

      expect(plugin.openSideMenu).toHaveBeenCalledTimes(1);
      expect(plugin.hideSideMenus).not.toHaveBeenCalled();
      expect(plugin.isMenuButtonActive).toBe(true);
      expect(document.getElementById('click-flow-icon')?.classList.contains('bmenu-item-selected')).toBe(true);
      expect(document.getElementById('ClickFlow-utility-icon')?.classList.contains('bmenu-item-selected')).toBe(true);
    });

    it('closes other side menus for a plugin that forces it and has no menu of its own', () => {
      const plugin = makeBare({ isForceHideSideMenus: true, openSideMenu: vi.fn(), hideSideMenus: vi.fn() });

      plugin.selectBottomIconAndOpenMenu_();

      expect(plugin.hideSideMenus).toHaveBeenCalledTimes(1);
      expect(plugin.openSideMenu).not.toHaveBeenCalled();
      expect(plugin.isMenuButtonActive).toBe(true);
    });
  });

  describe('setBottomIconToEnabledForOnline_', () => {
    const selectManager = (selectedSat: number, selectedObj: unknown = null) => {
      mockPrimaryFocus(selectedSat);

      return { selectedSat, getSelectedSat: () => selectedObj };
    };

    it('stays disabled while a required sensor is not selected', () => {
      vi.spyOn(ServiceLocator, 'getSensorManager').mockReturnValue({ isSensorSelected: () => false } as never);
      const plugin = makeBare({ isRequireSensorSelected: true, isOfflineDisabled_: true, setBottomIconToEnabled: vi.fn() });

      plugin.setBottomIconToEnabledForOnline_();

      expect(plugin.isOfflineDisabled_).toBe(false);
      expect(plugin.setBottomIconToEnabled).not.toHaveBeenCalled();
    });

    it('stays disabled while the satellite selection blocks it', () => {
      const plugin = makeBare({ isRequireSatelliteSelected: true, isSatelliteSelectionBlocking_: () => true, setBottomIconToEnabled: vi.fn(), showBottomIcon: vi.fn() });

      plugin.setBottomIconToEnabledForOnline_();

      expect(plugin.setBottomIconToEnabled).not.toHaveBeenCalled();
      expect(plugin.showBottomIcon).not.toHaveBeenCalled();
    });

    it('enables the icon when nothing blocks it', () => {
      settingsManager.offlineIconBehavior = OfflineIconBehavior.DISABLE;
      const plugin = makeBare({ setBottomIconToEnabled: vi.fn(), showBottomIcon: vi.fn() });

      plugin.setBottomIconToEnabledForOnline_();

      expect(plugin.setBottomIconToEnabled).toHaveBeenCalledTimes(1);
      expect(plugin.showBottomIcon).not.toHaveBeenCalled();
    });

    it('shows the icon in hide mode only when it belongs to the active menu mode', () => {
      settingsManager.offlineIconBehavior = OfflineIconBehavior.HIDE;
      settingsManager.activeMenuMode = MenuMode.TOOLS;
      const matching = makeBare({ menuMode: [MenuMode.TOOLS], setBottomIconToEnabled: vi.fn(), showBottomIcon: vi.fn() });
      const other = makeBare({ menuMode: [MenuMode.DISPLAY], setBottomIconToEnabled: vi.fn(), showBottomIcon: vi.fn() });

      matching.setBottomIconToEnabledForOnline_();
      other.setBottomIconToEnabledForOnline_();

      expect(matching.showBottomIcon).toHaveBeenCalledTimes(1);
      expect(other.showBottomIcon).not.toHaveBeenCalled();
      expect(matching.setBottomIconToEnabled).not.toHaveBeenCalled();
      settingsManager.offlineIconBehavior = OfflineIconBehavior.DISABLE;
    });

    it('isSatelliteSelectionBlocking_ is true without a select manager or without a selection', () => {
      const spy = vi.spyOn(PluginRegistry, 'getPluginByName').mockReturnValue(null as never);

      expect(makeBare().isSatelliteSelectionBlocking_()).toBe(true);

      spy.mockReturnValue(selectManager(-1) as never);
      expect(makeBare().isSatelliteSelectionBlocking_()).toBe(true);
    });

    it('isSatelliteSelectionBlocking_ reflects whether the selected object is supported', () => {
      const supported = vi.fn(() => true);
      const plugin = makeBare({ isSelectionSupported_: supported });
      const spy = vi.spyOn(PluginRegistry, 'getPluginByName').mockReturnValue(selectManager(3, { id: 3 }) as never);

      expect(plugin.isSatelliteSelectionBlocking_()).toBe(false);
      expect(supported).toHaveBeenCalledWith({ id: 3 });

      supported.mockReturnValue(false);
      expect(plugin.isSatelliteSelectionBlocking_()).toBe(true);

      spy.mockReturnValue(selectManager(3, null) as never);
      expect(plugin.isSatelliteSelectionBlocking_()).toBe(false);
    });
  });
});
