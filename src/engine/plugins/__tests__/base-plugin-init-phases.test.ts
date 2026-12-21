import { MenuMode } from '@app/engine/core/interfaces';
import { PluginRegistry } from '@app/engine/core/plugin-registry';
import { KeepTrackPlugin } from '@app/engine/plugins/base-plugin';
import { ContextMenuComponent } from '@app/engine/plugins/components/context-menu/context-menu-component';
import { HelpComponent } from '@app/engine/plugins/components/help/help-component';
import { KeyboardComponent } from '@app/engine/plugins/components/keyboard/keyboard-component';
import { errorManagerInstance } from '@app/engine/utils/errorManager';
import { setLoginRequiredForTest } from '@keeptrack/plugin-api/testing';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyPlugin = any;

const makeBare = (extra: Record<string, unknown> = {}): AnyPlugin => {
  const plugin = Object.create(KeepTrackPlugin.prototype) as AnyPlugin;

  plugin.id = 'InitPhases';
  const { isLoginRequired, ...rest } = extra;

  Object.assign(plugin, rest);
  if (isLoginRequired) {
    setLoginRequiredForTest(plugin, true);
  }

  return plugin;
};

describe('KeepTrackPlugin init phases', () => {
  beforeEach(() => {
    setupStandardEnvironment();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    delete settingsManager.plugins.InitPhases;
  });

  describe('init', () => {
    it('runs the steps in order: dependencies, settings, components, html, js, help, registry', () => {
      const steps = ['checkDependencies', 'applySettingsOverrides_', 'detectAndInitializeComponents_', 'addHtml', 'addJs', 'registerHelpOnInit_'];
      const plugin = makeBare({ isInitialized_: false });

      for (const step of steps) {
        plugin[step] = vi.fn();
      }
      const register = vi.spyOn(PluginRegistry, 'addPlugin').mockImplementation(() => undefined as never);

      plugin.init();

      const order = [...steps.map((step) => plugin[step].mock.invocationCallOrder[0]), register.mock.invocationCallOrder[0]];

      expect(order.every((n) => typeof n === 'number')).toBe(true);
      expect(order).toEqual([...order].sort((a, b) => a - b));
      expect(new Set(order).size).toBe(order.length);
      expect(plugin.isInitialized_).toBe(true);
    });
  });

  describe('applySettingsOverrides_', () => {
    it('copies menu mode, order and hidden flag from the plugin settings', () => {
      settingsManager.plugins.InitPhases = { enabled: true, menuMode: [MenuMode.TOOLS], order: 7, hideBottomIcon: true };
      const plugin = makeBare({ menuMode: [MenuMode.ALL] });

      plugin.applySettingsOverrides_();

      expect(plugin.menuMode).toEqual([MenuMode.TOOLS]);
      expect(plugin.bottomIconOrder).toBe(7);
      expect(plugin.isBottomIconHidden_).toBe(true);
    });

    it('keeps the menu mode and uses null order and visible icon when settings omit them', () => {
      settingsManager.plugins.InitPhases = { enabled: true };
      const plugin = makeBare({ menuMode: [MenuMode.ALL] });

      plugin.applySettingsOverrides_();

      expect(plugin.menuMode).toEqual([MenuMode.ALL]);
      expect(plugin.bottomIconOrder).toBeNull();
      expect(plugin.isBottomIconHidden_).toBe(false);
    });
  });

  describe('registerHelpOnInit_', () => {
    it('registers the legacy help title and body', () => {
      const plugin = makeBare({ helpTitle: 'T', helpBody: 'B', registerHelp: vi.fn() });

      plugin.registerHelpOnInit_();

      expect(plugin.registerHelp).toHaveBeenCalledWith('T', 'B');
    });

    it('throws when only the help body is defined', () => {
      const plugin = makeBare({ helpBody: 'B', registerHelp: vi.fn() });

      expect(() => plugin.registerHelpOnInit_()).toThrow('InitPhases help title and body must both be defined.');
      expect(plugin.registerHelp).not.toHaveBeenCalled();
    });

    it('does nothing when no help is defined', () => {
      const plugin = makeBare({ registerHelp: vi.fn() });

      plugin.registerHelpOnInit_();

      expect(plugin.registerHelp).not.toHaveBeenCalled();
      expect(plugin.helpComponent_).toBeUndefined();
    });

    it('builds a help component from the config method', () => {
      const plugin = makeBare({ getHelpConfig: () => ({ title: 'Cfg', body: 'cfg body' }), isHelpTarget_: () => true });

      plugin.registerHelpOnInit_();

      expect(plugin.hasHelp_).toBe(true);
      expect(plugin.helpComponent_).toBeInstanceOf(HelpComponent);
    });
  });

  describe('initSideMenuConfig_', () => {
    it('does nothing without a side menu config method', () => {
      const plugin = makeBare();

      plugin.initSideMenuConfig_();

      expect(plugin.sideMenuElementName).toBeUndefined();
    });

    it('syncs the legacy side menu fields and drag options', () => {
      const dragOptions = { isDraggable: true };
      const plugin = makeBare({ getSideMenuConfig: () => ({ elementName: 'el', title: 'Title', html: '<p>x</p>', dragOptions }) });

      plugin.initSideMenuConfig_();

      expect(plugin.sideMenuElementName).toBe('el');
      expect(plugin.sideMenuTitle).toBe('Title');
      expect(plugin.sideMenuElementHtml).toBe('<p>x</p>');
      expect(plugin.dragOptions).toBe(dragOptions);
    });

    it('leaves drag options alone when the config has none', () => {
      const plugin = makeBare({ getSideMenuConfig: () => ({ elementName: 'el', title: 'Title', html: 'h' }) });

      plugin.initSideMenuConfig_();

      expect(plugin.dragOptions).toBeUndefined();
    });
  });

  describe('initSecondaryMenuConfig_', () => {
    const sideMenu = () => ({ elementName: 'el', title: 'T', html: 'h' });

    it('does nothing when the plugin has no side menu', () => {
      const plugin = makeBare({ getSecondaryMenuConfig: () => ({ html: 's', title: 'S' }) });

      plugin.initSecondaryMenuConfig_();

      expect(plugin.sideMenuSecondaryHtml).toBeUndefined();
    });

    it('applies default width, offset and z-index', () => {
      const plugin = makeBare({ getSideMenuConfig: sideMenu, getSecondaryMenuConfig: () => ({ html: 's', title: 'S' }) });

      plugin.initSecondaryMenuConfig_();

      expect(plugin.sideMenuSecondaryHtml).toBe('s');
      expect(plugin.sideMenuSecondaryTitle).toBe('S');
      expect(plugin.sideMenuSecondaryOptions).toEqual({ width: 300, leftOffset: null, zIndex: 3 });
      expect(plugin.secondaryMenuIcon).toBeUndefined();
    });

    it('uses configured sizes, icon and drag options', () => {
      const dragOptions = { isDraggable: false };
      const plugin = makeBare({
        getSideMenuConfig: sideMenu,
        getSecondaryMenuConfig: () => ({ html: 's', title: 'S', width: 120, leftOffset: 5, zIndex: 9, icon: 'icon.png', dragOptions }),
      });

      plugin.initSecondaryMenuConfig_();

      expect(plugin.sideMenuSecondaryOptions).toEqual({ width: 120, leftOffset: 5, zIndex: 9 });
      expect(plugin.secondaryMenuIcon).toBe('icon.png');
      expect(plugin.dragOptionsSecondary).toBe(dragOptions);
    });
  });

  describe('context menu', () => {
    it('syncContextMenuLegacyProps_ applies defaults for omitted fields', () => {
      const plugin = makeBare();

      plugin.syncContextMenuLegacyProps_({ level1Html: '<l1>', level1ElementName: 'l1' });

      expect(plugin.rmbL1Html).toBe('<l1>');
      expect(plugin.rmbL1ElementName).toBe('l1');
      expect(plugin.rmbL2Html).toBe('');
      expect(plugin.rmbL2ElementName).toBe('');
      expect(plugin.rmbMenuOrder).toBe(100);
      expect(plugin.isRmbOnEarth).toBe(false);
      expect(plugin.isRmbOffEarth).toBe(false);
      expect(plugin.isRmbOnSat).toBe(false);
    });

    it('syncContextMenuLegacyProps_ copies provided fields', () => {
      const plugin = makeBare();

      plugin.syncContextMenuLegacyProps_({
        level1Html: 'a',
        level1ElementName: 'b',
        level2Html: 'c',
        level2ElementName: 'd',
        order: 4,
        isVisibleOnEarth: true,
        isVisibleOffEarth: true,
        isVisibleOnSatellite: true,
      });

      expect([plugin.rmbL2Html, plugin.rmbL2ElementName, plugin.rmbMenuOrder]).toEqual(['c', 'd', 4]);
      expect([plugin.isRmbOnEarth, plugin.isRmbOffEarth, plugin.isRmbOnSat]).toEqual([true, true, true]);
    });

    it('initContextMenuComponent_ does nothing without the config method', () => {
      const plugin = makeBare();

      plugin.initContextMenuComponent_();

      expect(plugin.contextMenuComponent_).toBeUndefined();
    });

    it('initContextMenuComponent_ builds the component and routes actions and open hooks', () => {
      const initSpy = vi.spyOn(ContextMenuComponent.prototype, 'init').mockImplementation(() => undefined);
      const onContextMenuAction = vi.fn();
      const onContextMenuOpen = vi.fn();
      const plugin = makeBare({
        getContextMenuConfig: () => ({ level1Html: 'a', level1ElementName: 'b' }),
        onContextMenuAction,
        onContextMenuOpen,
      });

      plugin.initContextMenuComponent_();

      expect(initSpy).toHaveBeenCalledTimes(1);
      expect(plugin.contextMenuComponent_).toBeInstanceOf(ContextMenuComponent);
      expect(plugin.rmbL1ElementName).toBe('b');
      const callbacks = plugin.contextMenuComponent_.callbacks;

      callbacks.onAction('target', 12);
      expect(onContextMenuAction).toHaveBeenCalledWith('target', 12);
      callbacks.onOpen({ x: 1 });
      expect(onContextMenuOpen).toHaveBeenCalledWith({ x: 1 });
    });

    it('initContextMenuComponent_ passes no onOpen when the plugin has no open hook', () => {
      vi.spyOn(ContextMenuComponent.prototype, 'init').mockImplementation(() => undefined);
      const plugin = makeBare({ getContextMenuConfig: () => ({ level1Html: 'a', level1ElementName: 'b' }), onContextMenuAction: vi.fn() });

      plugin.initContextMenuComponent_();

      expect(plugin.contextMenuComponent_.callbacks.onOpen).toBeUndefined();
    });
  });

  describe('describeLoneShortcut_', () => {
    it('describes a lone shortcut on a plugin with a bottom icon label', () => {
      const plugin = makeBare({ bottomIconLabel: 'Fallback Label' });
      const shortcuts = [{ key: 'x', callback: vi.fn() }];

      plugin.describeLoneShortcut_(shortcuts);

      expect(typeof (shortcuts[0] as { description?: string }).description).toBe('string');
      expect((shortcuts[0] as { description?: string }).description).not.toBe('');
    });

    it('keeps an existing description', () => {
      const plugin = makeBare({ bottomIconLabel: 'Label' });
      const shortcuts = [{ key: 'x', description: 'mine', callback: vi.fn() }];

      plugin.describeLoneShortcut_(shortcuts);

      expect(shortcuts[0].description).toBe('mine');
    });

    it('leaves several shortcuts and label-less plugins untouched', () => {
      const several = [
        { key: 'x', callback: vi.fn() },
        { key: 'y', callback: vi.fn() },
      ];

      makeBare({ bottomIconLabel: 'Label' }).describeLoneShortcut_(several);
      expect((several[0] as { description?: string }).description).toBeUndefined();

      const lone = [{ key: 'x', callback: vi.fn() }];

      makeBare().describeLoneShortcut_(lone);
      expect((lone[0] as { description?: string }).description).toBeUndefined();
    });
  });

  describe('initKeyboardComponent_', () => {
    it('does nothing without the keyboard capability', () => {
      const plugin = makeBare();

      plugin.initKeyboardComponent_();

      expect(plugin.keyboardComponent_).toBeUndefined();
    });

    it('creates an ungated keyboard component when login is not required', () => {
      const initSpy = vi.spyOn(KeyboardComponent.prototype, 'init').mockImplementation(() => undefined);
      const plugin = makeBare({ getKeyboardShortcuts: () => [{ key: 'q', description: 'd', callback: vi.fn() }], isLoginRequired: false });

      plugin.initKeyboardComponent_();

      expect(plugin.keyboardComponent_).toBeInstanceOf(KeyboardComponent);
      expect(plugin.keyboardComponent_.loginGateCheck_).toBeUndefined();
      expect(plugin.keyboardComponent_.onLoginGateRejected_).toBeUndefined();
      expect(initSpy).toHaveBeenCalledTimes(1);
    });

    it('wires the login gate and rejection handler when login is required', () => {
      vi.spyOn(KeyboardComponent.prototype, 'init').mockImplementation(() => undefined);
      const warn = vi.spyOn(errorManagerInstance, 'warn').mockImplementation(() => undefined);
      const shakeBottomIcon = vi.fn();
      const plugin = makeBare({
        getKeyboardShortcuts: () => [{ key: 'q', description: 'd', callback: vi.fn() }],
        isLoginRequired: true,
        isGateOpen: () => false,
        shakeBottomIcon,
      });

      plugin.initKeyboardComponent_();

      expect(plugin.keyboardComponent_.loginGateCheck_()).toBe(false);
      plugin.keyboardComponent_.onLoginGateRejected_();
      expect(warn).toHaveBeenCalledTimes(1);
      expect(warn.mock.calls[0][1]).toBe(true);
      expect(shakeBottomIcon).toHaveBeenCalledTimes(1);
    });
  });

  describe('syncFormAndDownloadCallbacks_', () => {
    it('does nothing for plugins without form or download capability', () => {
      const plugin = makeBare();

      plugin.syncFormAndDownloadCallbacks_();

      expect(plugin.submitCallback).toBeUndefined();
      expect(plugin.downloadIconCb).toBeUndefined();
    });

    it('wires the submit and download callbacks to the plugin hooks', () => {
      const onFormSubmit = vi.fn();
      const onDownload = vi.fn();
      const plugin = makeBare({ onFormSubmit, onDownload });

      plugin.syncFormAndDownloadCallbacks_();
      plugin.submitCallback();
      plugin.downloadIconCb();

      expect(onFormSubmit).toHaveBeenCalledTimes(1);
      expect(onDownload).toHaveBeenCalledTimes(1);
    });

    it('keeps a download callback the subclass already assigned', () => {
      const existing = vi.fn();
      const onDownload = vi.fn();
      const plugin = makeBare({ onDownload, downloadIconCb: existing });

      plugin.syncFormAndDownloadCallbacks_();

      expect(plugin.downloadIconCb).toBe(existing);
    });
  });
});
