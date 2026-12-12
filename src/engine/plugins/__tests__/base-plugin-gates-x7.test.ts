import { MenuMode } from '@app/engine/core/interfaces';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { EventBus } from '@app/engine/events/event-bus';
import { EventBusEvent } from '@app/engine/events/event-bus-events';
import { KeepTrackPlugin } from '@app/engine/plugins/base-plugin';
import { IconPlacement, UtilityGroup } from '@app/engine/plugins/core/plugin-capabilities';
import { OfflineIconBehavior } from '@app/settings/core-settings';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyPlugin = any;

const makeBare = (extra: Record<string, unknown> = {}): AnyPlugin => {
  const plugin = Object.create(KeepTrackPlugin.prototype) as AnyPlugin;

  plugin.id = 'GatesX7';
  plugin.sideMenuElementName = 'gates-x7-menu';
  plugin.bottomIconElementName = 'gates-x7-icon';
  Object.assign(plugin, extra);

  return plugin;
};

describe('KeepTrackPlugin gates x7', () => {
  beforeEach(() => {
    setupStandardEnvironment();
    document.body.innerHTML = '';
  });

  afterEach(() => {
    vi.restoreAllMocks();
    document.body.innerHTML = '';
  });

  describe('initBottomIconComponent_', () => {
    it('returns without touching state when the plugin has no bottom icon config', () => {
      const plugin = makeBare();

      plugin.initBottomIconComponent_();
      expect(plugin.bottomIconComponent_).toBeUndefined();
      expect(plugin.bottomIconLabel).toBeUndefined();
    });

    it('syncs legacy fields from a full config and routes clicks to onBottomIconClick', () => {
      const onClick = vi.fn(() => 'clicked');
      const plugin = makeBare({
        isIconDisabledOnLoad: false,
        getBottomIconConfig: () => ({
          elementName: 'cfg-icon',
          label: 'Cfg Label',
          image: 'cfg.png',
          isDisabledOnLoad: true,
          menuMode: [MenuMode.TOOLS],
          order: 42,
          placement: IconPlacement.UTILITY_ONLY,
          utilityGroup: UtilityGroup.SETTINGS,
        }),
        onBottomIconClick: onClick,
      });

      plugin.initBottomIconComponent_();

      expect(plugin.bottomIconElementName).toBe('cfg-icon');
      expect(plugin.bottomIconLabel).toBe('Cfg Label');
      expect(plugin.bottomIconImg).toBe('cfg.png');
      expect(plugin.isIconDisabledOnLoad).toBe(true);
      expect(plugin.menuMode).toEqual([MenuMode.TOOLS]);
      expect(plugin.bottomIconOrder).toBe(42);
      expect(plugin.iconPlacement).toBe(IconPlacement.UTILITY_ONLY);
      expect(plugin.utilityGroup).toBe(UtilityGroup.SETTINGS);
      expect(plugin.bottomIconComponent_).toBeDefined();
      expect(plugin.bottomIconComponent_.callbacks.onClick()).toBe('clicked');
      expect(onClick).toHaveBeenCalledTimes(1);
    });

    it('click callback returns undefined when the plugin has no onBottomIconClick', () => {
      const plugin = makeBare({ getBottomIconConfig: () => ({ elementName: 'cfg-icon', label: 'L', image: 'i.png' }) });

      plugin.initBottomIconComponent_();
      expect(plugin.bottomIconComponent_.callbacks.onClick()).toBeUndefined();
    });

    it('keeps existing legacy fields when the config omits the optional ones', () => {
      const plugin = makeBare({
        isIconDisabledOnLoad: true,
        menuMode: [MenuMode.ALL],
        bottomIconOrder: 7,
        iconPlacement: IconPlacement.BOTH,
        utilityGroup: UtilityGroup.SETTINGS,
        getBottomIconConfig: () => ({ elementName: 'cfg-icon', label: 'L', image: 'i.png' }),
      });

      plugin.initBottomIconComponent_();

      expect(plugin.isIconDisabledOnLoad).toBe(true);
      expect(plugin.menuMode).toEqual([MenuMode.ALL]);
      expect(plugin.bottomIconOrder).toBe(7);
      expect(plugin.iconPlacement).toBe(IconPlacement.BOTH);
      expect(plugin.utilityGroup).toBe(UtilityGroup.SETTINGS);
    });
  });

  describe('addSideMenuWithCloseButton_', () => {
    it('wraps modern inner content and wires the close button on uiManagerFinal', () => {
      const plugin = makeBare({ sideMenuElementHtml: '<div>inner</div>', sideMenuTitle: 'Title', hasHelp_: false });
      const addSideMenu = vi.fn();
      const wrapped = '<div id="gates-x7-menu"><button id="gates-x7-menu-close-btn"></button><button id="gates-x7-menu-help-btn" hidden></button></div>';

      plugin.generateSideMenuHtml_ = vi.fn(() => wrapped);
      plugin.addSideMenu = addSideMenu;
      plugin.hideSideMenus = vi.fn();
      const onSpy = vi.spyOn(EventBus.getInstance(), 'on');

      plugin.addSideMenuWithCloseButton_();
      expect(addSideMenu).toHaveBeenCalledWith(wrapped);

      document.body.innerHTML = wrapped;
      const cb = onSpy.mock.calls.find(([evt]) => evt === EventBusEvent.uiManagerFinal)![1] as () => void;

      cb();
      (document.getElementById('gates-x7-menu-close-btn') as HTMLElement).click();
      expect(plugin.hideSideMenus).toHaveBeenCalledTimes(1);
    });

    it('injects a title bar into legacy side-menu-parent html, lifting the title from the h5', () => {
      const legacy = '<div id="gates-x7-menu" class="side-menu-parent"><div class="side-menu"><h5 class="center-align">Legacy Title</h5><p>body</p></div></div>';
      const plugin = makeBare({ sideMenuElementHtml: legacy, sideMenuTitle: '' });
      const addSideMenu = vi.fn();

      plugin.generateTitleBarHtml_ = vi.fn(() => '<span id="title-bar"></span>');
      plugin.addSideMenu = addSideMenu;

      plugin.addSideMenuWithCloseButton_();

      expect(plugin.sideMenuTitle).toBe('Legacy Title');
      const injected = addSideMenu.mock.calls[0][0] as string;

      expect(injected).not.toContain('<h5');
      expect(injected).toContain('<span id="title-bar"></span>');
      expect(injected.indexOf('title-bar')).toBeGreaterThan(injected.indexOf('class="side-menu"'));
    });

    it('keeps an explicit title for legacy html', () => {
      const legacy = '<div class="side-menu-parent"><div class="side-menu"><h5 class="center-align">Other</h5></div></div>';
      const plugin = makeBare({ sideMenuElementHtml: legacy, sideMenuTitle: 'Explicit' });

      plugin.generateTitleBarHtml_ = vi.fn(() => '');
      plugin.addSideMenu = vi.fn();
      plugin.addSideMenuWithCloseButton_();
      expect(plugin.sideMenuTitle).toBe('Explicit');
    });
  });

  describe('addContextMenuLevel1Item', () => {
    it('appends the last non-whitespace child to the L1 container on rightBtnMenuAdd', () => {
      document.body.innerHTML = `<div id="${KeepTrackPlugin.rmbMenuL1ContainerId}"></div>`;
      const plugin = makeBare();
      const onSpy = vi.spyOn(EventBus.getInstance(), 'on');

      plugin.addContextMenuLevel1Item('  <li id="x7-item">Item</li>  ');
      const cb = onSpy.mock.calls.find(([evt]) => evt === EventBusEvent.rightBtnMenuAdd)![1] as () => void;

      cb();
      const container = document.getElementById(KeepTrackPlugin.rmbMenuL1ContainerId)!;

      expect(container.children).toHaveLength(1);
      expect(container.firstElementChild!.id).toBe('x7-item');
    });

    it('appends nothing for empty html', () => {
      const plugin = makeBare();
      const onSpy = vi.spyOn(EventBus.getInstance(), 'on');

      plugin.addContextMenuLevel1Item('   ');
      const cb = onSpy.mock.calls.find(([evt]) => evt === EventBusEvent.rightBtnMenuAdd)![1] as () => void;

      document.body.innerHTML = `<div id="${KeepTrackPlugin.rmbMenuL1ContainerId}"></div>`;
      cb();
      expect(document.getElementById(KeepTrackPlugin.rmbMenuL1ContainerId)!.children).toHaveLength(0);
    });
  });

  describe('silentDisabledReason_', () => {
    it('asks for a sensor when one is required but none is selected', () => {
      const plugin = makeBare({ isRequireSensorSelected: true, isRequireSatelliteSelected: false });

      vi.spyOn(ServiceLocator, 'getSensorManager').mockReturnValue({ isSensorSelected: () => false } as never);
      expect(plugin.silentDisabledReason_()).toBe('Select a sensor first');
    });

    it('asks for a satellite when one is required but none is selected', () => {
      const plugin = makeBare({ isRequireSensorSelected: false, isRequireSatelliteSelected: true });

      plugin.verifySatelliteSelected = vi.fn(() => false);
      expect(plugin.silentDisabledReason_()).toBe('Select a satellite first');
      expect(plugin.verifySatelliteSelected).toHaveBeenCalledWith(false);
    });

    it('falls through to getDisabledReason, and to an empty string when it has none', () => {
      const plugin = makeBare({ isRequireSensorSelected: true, isRequireSatelliteSelected: true });

      vi.spyOn(ServiceLocator, 'getSensorManager').mockReturnValue({ isSensorSelected: () => true } as never);
      plugin.verifySatelliteSelected = vi.fn(() => true);
      plugin.getDisabledReason = vi.fn(() => 'custom reason');
      expect(plugin.silentDisabledReason_()).toBe('custom reason');
      plugin.getDisabledReason = vi.fn(() => null);
      expect(plugin.silentDisabledReason_()).toBe('');
    });
  });

  describe('setBottomIconToDisabledForOffline_', () => {
    it('disables the icon and marks the plugin offline by default', () => {
      const plugin = makeBare({ isMenuButtonActive: true });

      plugin.setBottomIconToDisabled = vi.fn();
      plugin.hideBottomIcon = vi.fn();
      plugin.hideSideMenus = vi.fn();
      settingsManager.offlineIconBehavior = OfflineIconBehavior.DISABLE;

      plugin.setBottomIconToDisabledForOffline_();

      expect(plugin.isOfflineDisabled_).toBe(true);
      expect(plugin.setBottomIconToDisabled).toHaveBeenCalledTimes(1);
      expect(plugin.hideBottomIcon).not.toHaveBeenCalled();
    });

    it('hides the icon, closing an open menu first, in HIDE mode', () => {
      const plugin = makeBare({ isMenuButtonActive: true });

      plugin.setBottomIconToDisabled = vi.fn();
      plugin.hideBottomIcon = vi.fn();
      plugin.hideSideMenus = vi.fn();
      settingsManager.offlineIconBehavior = OfflineIconBehavior.HIDE;

      plugin.setBottomIconToDisabledForOffline_();
      expect(plugin.hideSideMenus).toHaveBeenCalledTimes(1);
      expect(plugin.hideBottomIcon).toHaveBeenCalledTimes(1);
      expect(plugin.setBottomIconToDisabled).not.toHaveBeenCalled();

      plugin.isMenuButtonActive = false;
      plugin.hideSideMenus.mockClear();
      plugin.setBottomIconToDisabledForOffline_();
      expect(plugin.hideSideMenus).not.toHaveBeenCalled();
    });
  });

  describe('openSecondaryMenu', () => {
    const setup = (leftOffset: number | null) => {
      document.body.innerHTML = '<div id="gates-x7-menu"></div><div id="gates-x7-menu-secondary"></div>';
      const side = document.getElementById('gates-x7-menu')!;

      side.getBoundingClientRect = () => ({ right: 321 }) as DOMRect;
      const plugin = makeBare({ sideMenuSecondaryOptions: { leftOffset }, onSecondaryMenuOpen: vi.fn() });

      return { plugin, secondary: document.getElementById('gates-x7-menu-secondary')! };
    };

    it('positions the panel at the primary menu right edge and fires the open hook', () => {
      const { plugin, secondary } = setup(null);

      plugin.openSecondaryMenu();
      expect(plugin.isSideMenuSettingsOpen).toBe(true);
      expect(secondary.style.left).toBe('321px');
      expect(secondary.style.maxWidth).toBe(`${window.innerWidth - 321}px`);
      expect(plugin.onSecondaryMenuOpen).toHaveBeenCalledTimes(1);
    });

    it('uses a numeric leftOffset when provided', () => {
      const { plugin, secondary } = setup(100);

      plugin.openSecondaryMenu();
      expect(secondary.style.left).toBe('100px');
    });

    it('tolerates a plugin without an open hook', () => {
      const { plugin, secondary } = setup(null);

      delete plugin.onSecondaryMenuOpen;
      plugin.openSecondaryMenu();
      expect(secondary.style.left).toBe('321px');
    });
  });
});
