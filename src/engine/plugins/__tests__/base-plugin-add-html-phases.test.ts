import { ServiceLocator } from '@app/engine/core/service-locator';
import { EventBus } from '@app/engine/events/event-bus';
import { EventBusEvent } from '@app/engine/events/event-bus-events';
import { KeepTrackPlugin } from '@app/engine/plugins/base-plugin';
import { IconPlacement, UtilityGroup } from '@app/engine/plugins/core/plugin-capabilities';
import { setLoginRequiredForTest } from '@keeptrack/plugin-api/testing';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyPlugin = any;

const makeBare = (extra: Record<string, unknown> = {}): AnyPlugin => {
  const plugin = Object.create(KeepTrackPlugin.prototype) as AnyPlugin;

  plugin.id = 'AddHtmlPhases';
  plugin.sideMenuSecondaryOptions = { width: 250, leftOffset: null, zIndex: 4 };
  plugin.isSettingsMenuEnabled_ = true;
  const { isLoginRequired, ...rest } = extra;

  Object.assign(plugin, rest);
  if (isLoginRequired) {
    setLoginRequiredForTest(plugin, true);
  }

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

describe('KeepTrackPlugin addHtml phases', () => {
  beforeEach(() => {
    setupStandardEnvironment();
    document.body.innerHTML = '';
  });

  afterEach(() => {
    vi.restoreAllMocks();
    document.body.innerHTML = '';
    document.body.className = '';
  });

  describe('validateBottomIconDefinition_', () => {
    it('defaults the element name from the label', () => {
      const plugin = makeBare({ bottomIconLabel: 'My Label' });

      plugin.validateBottomIconDefinition_();

      expect(plugin.bottomIconElementName).toBe(KeepTrackPlugin.defaultBottomIconElementName('AddHtmlPhases', 'My Label'));
    });

    it('keeps an existing element name', () => {
      const plugin = makeBare({ bottomIconLabel: 'My Label', bottomIconElementName: 'custom-el' });

      plugin.validateBottomIconDefinition_();

      expect(plugin.bottomIconElementName).toBe('custom-el');
    });

    it('throws when an image has no label or element name', () => {
      const plugin = makeBare({ bottomIconImg: 'img.png' });

      expect(() => plugin.validateBottomIconDefinition_()).toThrow('AddHtmlPhases bottom icon element name, image, and label must all be defined.');
    });

    it('accepts a plugin with no bottom icon at all', () => {
      const plugin = makeBare();

      plugin.validateBottomIconDefinition_();

      expect(plugin.bottomIconElementName).toBeUndefined();
    });
  });

  describe('addBottomAndUtilityIcons_', () => {
    const iconPlugin = (placement: IconPlacement, extra: Record<string, unknown> = {}) =>
      makeBare({
        bottomIconImg: 'img.png',
        bottomIconLabel: 'Label',
        bottomIconElementName: 'el',
        iconPlacement: placement,
        isIconDisabledOnLoad: true,
        addBottomIcon: vi.fn(),
        addUtilityIcon: vi.fn(),
        ...extra,
      });

    it('adds only the bottom icon for bottom placement', () => {
      const plugin = iconPlugin(IconPlacement.BOTTOM_ONLY);

      plugin.addBottomAndUtilityIcons_();

      expect(plugin.addBottomIcon).toHaveBeenCalledWith('img.png', true);
      expect(plugin.addUtilityIcon).not.toHaveBeenCalled();
      expect(plugin.isIconDisabled).toBe(true);
    });

    it('adds only the utility icon for utility-only placement', () => {
      const plugin = iconPlugin(IconPlacement.UTILITY_ONLY);

      plugin.addBottomAndUtilityIcons_();

      expect(plugin.addBottomIcon).not.toHaveBeenCalled();
      expect(plugin.addUtilityIcon).toHaveBeenCalledWith('img.png', true);
    });

    it('adds both icons for both placement', () => {
      const plugin = iconPlugin(IconPlacement.BOTH);

      plugin.addBottomAndUtilityIcons_();

      expect(plugin.addBottomIcon).toHaveBeenCalledTimes(1);
      expect(plugin.addUtilityIcon).toHaveBeenCalledTimes(1);
    });

    it('adds nothing when the bottom icon is hidden', () => {
      const plugin = iconPlugin(IconPlacement.BOTH, { isBottomIconHidden_: true });

      plugin.addBottomAndUtilityIcons_();

      expect(plugin.addBottomIcon).not.toHaveBeenCalled();
      expect(plugin.addUtilityIcon).not.toHaveBeenCalled();
      expect(plugin.isIconDisabled).toBeUndefined();
    });
  });

  describe('addPrimarySideMenu_ and registerDragOptions_', () => {
    it('adds the side menu when name and html are both defined', () => {
      const plugin = makeBare({ sideMenuElementName: 'menu', sideMenuElementHtml: '<p></p>', addSideMenuWithCloseButton_: vi.fn() });

      plugin.addPrimarySideMenu_();

      expect(plugin.addSideMenuWithCloseButton_).toHaveBeenCalledTimes(1);
    });

    it('throws when only one of name and html is defined', () => {
      const plugin = makeBare({ sideMenuElementName: 'menu', addSideMenuWithCloseButton_: vi.fn() });

      expect(() => plugin.addPrimarySideMenu_()).toThrow('AddHtmlPhases side menu element name and html must both be defined.');
      expect(plugin.addSideMenuWithCloseButton_).not.toHaveBeenCalled();
    });

    it('does nothing when neither is defined', () => {
      const plugin = makeBare({ addSideMenuWithCloseButton_: vi.fn() });

      plugin.addPrimarySideMenu_();

      expect(plugin.addSideMenuWithCloseButton_).not.toHaveBeenCalled();
    });

    it('registers primary and secondary drag options', () => {
      const primary = { isDraggable: true };
      const secondary = { isDraggable: false };
      const plugin = makeBare({
        dragOptions: primary,
        dragOptionsSecondary: secondary,
        registerClickAndDragOptions: vi.fn(),
        registerClickAndDragOptionsSecondary: vi.fn(),
      });

      plugin.registerDragOptions_();

      expect(plugin.registerClickAndDragOptions).toHaveBeenCalledWith(primary);
      expect(plugin.registerClickAndDragOptionsSecondary).toHaveBeenCalledWith(secondary);
    });

    it('skips drag registration when no options exist', () => {
      const plugin = makeBare({ registerClickAndDragOptions: vi.fn(), registerClickAndDragOptionsSecondary: vi.fn() });

      plugin.registerDragOptions_();

      expect(plugin.registerClickAndDragOptions).not.toHaveBeenCalled();
      expect(plugin.registerClickAndDragOptionsSecondary).not.toHaveBeenCalled();
    });
  });

  describe('addSecondaryMenu_', () => {
    it('wraps the secondary html with ids, z-index and width, then wires the buttons', () => {
      const plugin = makeBare({
        sideMenuElementName: 'menu',
        sideMenuSecondaryHtml: '<span id="sec-body"></span>',
        sideMenuSecondaryTitle: 'Secondary',
        addSideMenu: vi.fn(),
        registerSecondaryMenuButtons_: vi.fn(),
      });

      plugin.addSecondaryMenu_();

      const wrapped = plugin.addSideMenu.mock.calls[0][0] as string;

      expect(wrapped).toContain('id="menu-secondary"');
      expect(wrapped).toContain('id="menu-secondary-close-btn"');
      expect(wrapped).toContain('z-index: 4;');
      expect(wrapped).toContain('width: 250px;');
      expect(wrapped).toContain('secondary-title-text">Secondary</h5>');
      expect(wrapped).toContain('<span id="sec-body"></span>');
      expect(plugin.registerSecondaryMenuButtons_).toHaveBeenCalledTimes(1);
    });

    it('omits the title and width on mobile', () => {
      const wasMobile = settingsManager.isMobileModeEnabled;

      settingsManager.isMobileModeEnabled = true;
      const plugin = makeBare({
        sideMenuElementName: 'menu',
        sideMenuSecondaryHtml: 'body',
        addSideMenu: vi.fn(),
        registerSecondaryMenuButtons_: vi.fn(),
      });

      plugin.addSecondaryMenu_();
      settingsManager.isMobileModeEnabled = wasMobile;

      const wrapped = plugin.addSideMenu.mock.calls[0][0] as string;

      expect(wrapped).not.toContain('width:');
      expect(wrapped).not.toContain('secondary-title-text');
    });
  });

  describe('registerSecondaryMenuButtons_', () => {
    const setup = (extra: Record<string, unknown> = {}) => {
      const handlers = captureHandlers();

      document.body.innerHTML = '<button id="menu-secondary-btn"></button><button id="menu-secondary-close-btn"></button>';
      const plugin = makeBare({ sideMenuElementName: 'menu', openSecondaryMenu: vi.fn(), closeSecondaryMenu: vi.fn(), ...extra });

      plugin.registerSecondaryMenuButtons_();
      handlers[EventBusEvent.uiManagerFinal]();

      return plugin;
    };

    it('opens the secondary menu from the gear button and tints it', () => {
      const plugin = setup();

      (document.getElementById('menu-secondary-btn') as HTMLElement).click();

      expect(plugin.openSecondaryMenu).toHaveBeenCalledTimes(1);
      expect(plugin.closeSecondaryMenu).not.toHaveBeenCalled();
      expect((document.getElementById('menu-secondary-btn') as HTMLElement).style.color).toBe('var(--statusDarkNormal)');
    });

    it('closes the secondary menu from the gear button when it is open', () => {
      const plugin = setup({ isSideMenuSettingsOpen: true });

      (document.getElementById('menu-secondary-btn') as HTMLElement).click();

      expect(plugin.closeSecondaryMenu).toHaveBeenCalledTimes(1);
      expect(plugin.openSecondaryMenu).not.toHaveBeenCalled();
      expect((document.getElementById('menu-secondary-btn') as HTMLElement).style.color).toBe('var(--color-dark-text-accent)');
    });

    it('ignores the gear button when the settings menu is disabled', () => {
      const plugin = setup({ isSettingsMenuEnabled_: false });

      (document.getElementById('menu-secondary-btn') as HTMLElement).click();

      expect(plugin.openSecondaryMenu).not.toHaveBeenCalled();
      expect(plugin.closeSecondaryMenu).not.toHaveBeenCalled();
    });

    it('closes the secondary menu from the close button', () => {
      const plugin = setup();

      (document.getElementById('menu-secondary-close-btn') as HTMLElement).click();

      expect(plugin.closeSecondaryMenu).toHaveBeenCalledTimes(1);
      expect((document.getElementById('menu-secondary-btn') as HTMLElement).style.color).toBe('var(--color-dark-text-accent)');
    });
  });

  describe('registerDownloadButtonClick_', () => {
    it('plays the export sound and runs the download callback when the button is clicked', () => {
      const handlers = captureHandlers();
      const play = vi.fn();

      vi.spyOn(ServiceLocator, 'getSoundManager').mockReturnValue({ play } as never);
      document.body.innerHTML = '<button id="menu-download-btn"></button>';
      const downloadIconCb = vi.fn();
      const plugin = makeBare({ sideMenuElementName: 'menu', downloadIconCb });

      plugin.registerDownloadButtonClick_();
      handlers[EventBusEvent.uiManagerFinal]();
      (document.getElementById('menu-download-btn') as HTMLElement).click();

      expect(downloadIconCb).toHaveBeenCalledTimes(1);
      expect(play).toHaveBeenCalledTimes(1);
    });
  });

  describe('addLegacyContextMenu_', () => {
    it('throws when html is defined without a callback', () => {
      const plugin = makeBare({ rmbL1Html: '<l1>' });

      expect(() => plugin.addLegacyContextMenu_()).toThrow('AddHtmlPhases right mouse button callback must be defined if right mouse button html is defined.');
    });

    it('registers the menu item and both levels when everything is defined', () => {
      const rmbMenuItems: unknown[] = [];

      vi.spyOn(ServiceLocator, 'getInputManager').mockReturnValue({ rmbMenuItems } as never);
      const plugin = makeBare({
        rmbCallback: vi.fn(),
        rmbL1Html: '<l1>',
        rmbL1ElementName: 'l1',
        rmbL2Html: '<l2>',
        rmbL2ElementName: 'l2',
        rmbMenuOrder: 12,
        isRmbOnEarth: true,
        isRmbOffEarth: false,
        isRmbOnSat: true,
        addContextMenuLevel1Item: vi.fn(),
        addContextMenuLevel2Item: vi.fn(),
      });

      plugin.addLegacyContextMenu_();

      expect(rmbMenuItems).toEqual([{ elementIdL1: 'l1', elementIdL2: 'l2', order: 12, isRmbOnEarth: true, isRmbOffEarth: false, isRmbOnSat: true }]);
      expect(plugin.addContextMenuLevel1Item).toHaveBeenCalledWith('<l1>');
      expect(plugin.addContextMenuLevel2Item).toHaveBeenCalledWith('l2', '<l2>');
    });

    it('throws when the context menu definition is partial', () => {
      const plugin = makeBare({ rmbCallback: vi.fn(), rmbL1ElementName: 'l1' });

      expect(() => plugin.addLegacyContextMenu_()).toThrow('right mouse button level 1 html, element name, level 2 html, and element name must all be defined.');
    });

    it('does nothing when no context menu is defined', () => {
      const rmbMenuItems: unknown[] = [];

      vi.spyOn(ServiceLocator, 'getInputManager').mockReturnValue({ rmbMenuItems } as never);
      const plugin = makeBare();

      plugin.addLegacyContextMenu_();

      expect(rmbMenuItems).toHaveLength(0);
    });
  });

  describe('utility icon', () => {
    const buildIcon = (extra: Record<string, unknown> = {}) => {
      const handlers = captureHandlers();
      const plugin = makeBare({ bottomIconLabel: 'Util Label', bottomIconElementName: 'util-el', bottomIconOrder: 5, ...extra });

      plugin.addUtilityIcon('icon.png', extra.disabled as boolean);
      handlers[EventBusEvent.uiManagerInit]();

      return { plugin, item: document.getElementById('AddHtmlPhases-utility-icon') };
    };

    it('appends the icon to the layer container by default', () => {
      document.body.innerHTML = `<div id="${KeepTrackPlugin.utilityLayerContainerId}"></div>`;

      const { item } = buildIcon();

      expect(item?.parentElement?.id).toBe(KeepTrackPlugin.utilityLayerContainerId);
      expect(item?.dataset.order).toBe('5');
      expect(item?.classList.contains('bmenu-filter-item')).toBe(true);
      expect(item?.innerHTML).toContain('delayedsrc="icon.png"');
      expect(item?.innerHTML).toContain('kt-tooltip="Util Label"');
    });

    it('does nothing in drawer mode', () => {
      document.body.classList.add('drawer-mode');
      document.body.insertAdjacentHTML('beforeend', `<div id="${KeepTrackPlugin.utilityLayerContainerId}"></div>`);

      const { item } = buildIcon();

      expect(item).toBeNull();
    });

    it('marks disabled and login-gated icons', () => {
      document.body.innerHTML = `<div id="${KeepTrackPlugin.utilityLayerContainerId}"></div>`;
      const wasDisabled = settingsManager.isDisableLoginGate;

      settingsManager.isDisableLoginGate = false;
      const { item } = buildIcon({ disabled: true, isLoginRequired: true, bottomIconOrder: null });

      settingsManager.isDisableLoginGate = wasDisabled;

      expect(item?.classList.contains('bmenu-item-disabled')).toBe(true);
      expect(item?.classList.contains('bmenu-item-pro')).toBe(true);
      expect(item?.dataset.proGated).toBe('');
      expect(item?.dataset.order).toBe('100');
    });

    it('does not add the pro class when the login gate is disabled', () => {
      document.body.innerHTML = `<div id="${KeepTrackPlugin.utilityLayerContainerId}"></div>`;
      const wasDisabled = settingsManager.isDisableLoginGate;

      settingsManager.isDisableLoginGate = true;
      const { item } = buildIcon({ isLoginRequired: true });

      settingsManager.isDisableLoginGate = wasDisabled;

      expect(item?.dataset.proGated).toBe('');
      expect(item?.classList.contains('bmenu-item-pro')).toBe(false);
    });

    it('emits bottomMenuClick when an enabled icon is clicked', () => {
      document.body.innerHTML = `<div id="${KeepTrackPlugin.utilityLayerContainerId}"></div>`;
      const play = vi.fn();

      vi.spyOn(ServiceLocator, 'getSoundManager').mockReturnValue({ play } as never);
      const { item } = buildIcon();
      const emit = vi.spyOn(EventBus.getInstance(), 'emit').mockImplementation(() => undefined);

      item?.click();

      expect(emit).toHaveBeenCalledWith(EventBusEvent.bottomMenuClick, 'util-el');
      expect(play).toHaveBeenCalledTimes(1);
    });

    it('explains instead of emitting when a disabled icon is clicked', () => {
      document.body.innerHTML = `<div id="${KeepTrackPlugin.utilityLayerContainerId}"></div>`;
      const explainDisabledIcon = vi.fn();
      const { item } = buildIcon({ explainDisabledIcon });
      const emit = vi.spyOn(EventBus.getInstance(), 'emit').mockImplementation(() => undefined);

      item?.classList.add(KeepTrackPlugin.iconDisabledClassString);
      item?.click();

      expect(explainDisabledIcon).toHaveBeenCalledTimes(1);
      expect(emit).not.toHaveBeenCalled();
    });

    it('picks the container id from the utility group', () => {
      expect(makeBare({ utilityGroup: UtilityGroup.CAMERA_MODE }).getUtilityContainerId_()).toBe(KeepTrackPlugin.utilityCameraContainerId);
      expect(makeBare({ utilityGroup: UtilityGroup.SETTINGS_TOGGLE }).getUtilityContainerId_()).toBe(KeepTrackPlugin.utilitySettingsContainerId);
      expect(makeBare({ utilityGroup: undefined }).getUtilityContainerId_()).toBe(KeepTrackPlugin.utilityLayerContainerId);
    });
  });

  describe('addHtml', () => {
    it('throws when HTML was already added', () => {
      const plugin = makeBare({ isHtmlAdded: true });

      expect(() => plugin.addHtml()).toThrow('AddHtmlPhases HTML already added.');
    });

    it('runs the phases for a plugin with a secondary menu, download and submit callbacks', () => {
      const submit = vi.fn();
      const plugin = makeBare({
        sideMenuSecondaryHtml: '<i></i>',
        downloadIconCb: vi.fn(),
        submitCallback: submit,
        registerSubmitButtonClicked: vi.fn(),
        localizeLabels_: vi.fn(),
        addBottomAndUtilityIcons_: vi.fn(),
        addPrimarySideMenu_: vi.fn(),
        addSecondaryMenu_: vi.fn(),
        registerDownloadButtonClick_: vi.fn(),
        registerDragOptions_: vi.fn(),
        addLegacyContextMenu_: vi.fn(),
      });

      plugin.addHtml();

      expect(plugin.addSecondaryMenu_).toHaveBeenCalledTimes(1);
      expect(plugin.registerDownloadButtonClick_).toHaveBeenCalledTimes(1);
      expect(plugin.registerSubmitButtonClicked).toHaveBeenCalledWith(submit);
      expect(plugin.addLegacyContextMenu_).toHaveBeenCalledTimes(1);
      expect(plugin.isHtmlAdded).toBe(true);
    });

    it('runs the html steps in order', () => {
      const steps = [
        'localizeLabels_',
        'addBottomAndUtilityIcons_',
        'addPrimarySideMenu_',
        'addSecondaryMenu_',
        'registerDownloadButtonClick_',
        'registerSubmitButtonClicked',
        'registerDragOptions_',
        'addLegacyContextMenu_',
      ];
      const plugin = makeBare({ sideMenuSecondaryHtml: '<i></i>', downloadIconCb: vi.fn(), submitCallback: vi.fn() });

      for (const step of steps) {
        plugin[step] = vi.fn();
      }

      plugin.addHtml();

      const order = steps.map((step) => plugin[step].mock.invocationCallOrder[0]);

      expect(order.every((n) => typeof n === 'number')).toBe(true);
      expect(order).toEqual([...order].sort((a, b) => a - b));
    });

    it('runs the js steps in order', () => {
      const steps = ['registerBottomIconHandlers_', 'registerRmbCallback', 'registerMenuModeHandlers_', 'registerConnectivityHandlers_'];
      const plugin = makeBare({ rmbCallback: vi.fn(), requiresInternet: true });

      for (const step of steps) {
        plugin[step] = vi.fn();
      }

      plugin.addJs();

      const order = steps.map((step) => plugin[step].mock.invocationCallOrder[0]);

      expect(order.every((n) => typeof n === 'number')).toBe(true);
      expect(order).toEqual([...order].sort((a, b) => a - b));
      expect(plugin.isJsAdded).toBe(true);
    });

    it('skips the legacy context menu when a context menu component exists', () => {
      const plugin = makeBare({
        contextMenuComponent_: {},
        localizeLabels_: vi.fn(),
        addBottomAndUtilityIcons_: vi.fn(),
        addPrimarySideMenu_: vi.fn(),
        registerDragOptions_: vi.fn(),
        addLegacyContextMenu_: vi.fn(),
        addSecondaryMenu_: vi.fn(),
      });

      plugin.addHtml();

      expect(plugin.addLegacyContextMenu_).not.toHaveBeenCalled();
      expect(plugin.addSecondaryMenu_).not.toHaveBeenCalled();
      expect(plugin.isHtmlAdded).toBe(true);
    });
  });
});
