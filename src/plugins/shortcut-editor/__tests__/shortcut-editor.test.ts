import { KeyboardShortcutRegistry } from '@app/engine/core/keyboard-shortcut-registry';
import { PluginRegistry } from '@app/engine/core/plugin-registry';
import { subscribeRemoteShortcutRefresh } from '@app/engine/core/shortcut-hints';
import { ShortcutOverrides, shortcutId } from '@app/engine/core/shortcut-overrides';
import { EventBus } from '@app/engine/events/event-bus';
import { EventBusEvent } from '@app/engine/events/event-bus-events';
import { KeepTrackPlugin } from '@app/engine/plugins/base-plugin';
import { KeyboardComponent } from '@app/engine/plugins/components/keyboard/keyboard-component';
import { PersistenceManager, StorageKey } from '@app/engine/utils/persistence-manager';
import { filterShortcuts, prettyPluginName, ShortcutEditor } from '@app/plugins/shortcut-editor/shortcut-editor';
import { mergeAccountValues } from '@test/environment/account-sync-merge';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { standardPluginSuite } from '@test/generic-tests';
import { vi } from 'vitest';

const key = (k: string, code = '', shift = false, ctrl = false) => EventBus.getInstance().emit(EventBusEvent.KeyDown, k, code, false, shift, ctrl, false);

describe('ShortcutEditor', () => {
  beforeEach(() => {
    setupStandardEnvironment();
  });

  standardPluginSuite(ShortcutEditor, 'ShortcutEditor');
});

describe('ShortcutEditor behaviour', () => {
  const alpha = vi.fn();
  const beta = vi.fn();
  let editor: ShortcutEditor;

  beforeEach(() => {
    setupStandardEnvironment();
    localStorage.clear();
    PersistenceManager.getInstance().removeItem(StorageKey.SHORTCUT_OVERRIDES);
    KeyboardShortcutRegistry.clear();
    EventBus.getInstance().unregisterAllEvents();
    alpha.mockClear();
    beta.mockClear();
    new KeyboardComponent('AlphaPlugin', [{ key: 'x', code: 'KeyX', description: 'Do alpha', callback: alpha }]).init();
    new KeyboardComponent('BetaPlugin', [{ key: 'y', code: 'KeyY', description: 'Do beta', callback: beta }]).init();
    editor = new ShortcutEditor();
    // Loaded the way the host loads it: the shortcut commands act only for the registered owner instance.
    PluginRegistry.unregisterAllPlugins();
    PluginRegistry.addPlugin(editor);
  });

  const alphaId = () => shortcutId('AlphaPlugin', { key: 'x', callback: alpha });
  const betaId = () => shortcutId('BetaPlugin', { key: 'y', callback: beta });

  describe('an account sync changes a binding while the panel is open', () => {
    const q = { key: 'q', code: 'KeyQ', ctrl: false, shift: false, alt: false };
    const combo = (id: string) => document.querySelector<HTMLElement>(`[data-se-row="${id}"] .se-combo`);

    beforeEach(() => {
      document.body.insertAdjacentHTML(
        'beforeend',
        '<div id="se-test"><div id="shortcut-editor-message"></div><span id="shortcut-editor-count"></span><div id="shortcut-editor-list"></div></div>'
      );
      subscribeRemoteShortcutRefresh();
      editor.onSideMenuOpen();
    });

    afterEach(() => {
      editor.onBottomIconDeselect();
      document.getElementById('se-test')?.remove();
    });

    it('rows the user is not editing show the new binding in place; the row being captured stays as it is', async () => {
      editor.startCapture(betaId());
      const alphaButton = combo(alphaId());
      const capturingText = combo(betaId())?.textContent;

      await mergeAccountValues({ [StorageKey.SHORTCUT_OVERRIDES]: JSON.stringify({ [alphaId()]: q }) });

      expect(combo(alphaId())).toBe(alphaButton);
      expect(combo(alphaId())?.textContent).toBe(KeyboardShortcutRegistry.formatShortcut({ ...q, callback: alpha }));
      expect(combo(betaId())?.textContent).toBe(capturingText);
    });

    it('a binding saved from the panel writes only that binding: the synced one stays', async () => {
      await mergeAccountValues({ [StorageKey.SHORTCUT_OVERRIDES]: JSON.stringify({ [alphaId()]: q }) });
      const z = { key: 'z', code: 'KeyZ', ctrl: false, shift: false, alt: false };

      expect(editor.rebind(betaId(), z)).toBe(true);

      expect(ShortcutOverrides.getAll()).toEqual({ [alphaId()]: q, [betaId()]: z });
    });
  });
  const press = (k: string, init: KeyboardEventInit = {}) => new KeyboardEvent('keydown', { key: k, code: `Key${k.toUpperCase()}`, ...init });

  it('uses the override in dispatch and drops the old key', () => {
    expect(editor.rebind(alphaId(), { key: 'q', code: 'KeyQ', ctrl: false, shift: false, alt: false })).toBe(true);
    key('q', 'KeyQ');
    expect(alpha).toHaveBeenCalledTimes(1);
    key('x', 'KeyX');
    expect(alpha).toHaveBeenCalledTimes(1);
  });

  it('refuses a combo another shortcut owns and names the owner', () => {
    const ok = editor.rebind(alphaId(), { key: 'y', code: 'KeyY', ctrl: false, shift: false, alt: false });

    expect(ok).toBe(false);
    expect(ShortcutOverrides.get(alphaId())).toBeUndefined();
    key('x', 'KeyX');
    expect(alpha).toHaveBeenCalledTimes(1);
    expect(KeyboardShortcutRegistry.findOwner({ key: 'y', code: 'KeyY', callback: vi.fn() })?.pluginId).toBe('BetaPlugin');
  });

  it('allows re-binding a shortcut to its own current combo', () => {
    expect(editor.rebind(alphaId(), { key: 'x', code: 'KeyX', ctrl: false, shift: false, alt: false })).toBe(true);
  });

  it('resets one shortcut and all shortcuts', () => {
    editor.rebind(alphaId(), { key: 'q', code: 'KeyQ', ctrl: false, shift: false, alt: false });
    editor.resetShortcut(alphaId());
    key('x', 'KeyX');
    expect(alpha).toHaveBeenCalledTimes(1);

    editor.rebind(alphaId(), { key: 'q', code: 'KeyQ', ctrl: false, shift: false, alt: false });
    editor.resetAll();
    expect(ShortcutOverrides.getAll()).toEqual({});
    key('x', 'KeyX');
    expect(alpha).toHaveBeenCalledTimes(2);
  });

  it('persists overrides under the account-scoped storage key', () => {
    editor.rebind(alphaId(), { key: 'q', code: 'KeyQ', ctrl: false, shift: false, alt: false });
    const raw = PersistenceManager.getInstance().getItem(StorageKey.SHORTCUT_OVERRIDES);

    expect(JSON.parse(raw as string)[alphaId()].key).toBe('q');
    // A fresh read from storage (as after a reload) still applies it.
    expect(KeyboardShortcutRegistry.getAll().find((e) => e.pluginId === 'AlphaPlugin')?.shortcut.key).toBe('q');
  });

  it('ignores corrupt stored data', () => {
    PersistenceManager.getInstance().saveItem(StorageKey.SHORTCUT_OVERRIDES, '{not json');
    expect(ShortcutOverrides.getAll()).toEqual({});
  });

  it('capture: a bare modifier waits, Escape cancels, a key binds', () => {
    editor.startCapture(alphaId());
    editor.handleCaptureKey(press('Shift', { shiftKey: true }));
    expect(ShortcutOverrides.get(alphaId())).toBeUndefined();
    editor.handleCaptureKey(press('Escape'));
    expect(ShortcutOverrides.get(alphaId())).toBeUndefined();

    editor.startCapture(alphaId());
    editor.handleCaptureKey(press('q'));
    expect(ShortcutOverrides.get(alphaId())?.key).toBe('q');
  });

  it('filters by name, key and plugin', () => {
    const all = KeyboardShortcutRegistry.getAllForDisplay();

    expect(filterShortcuts(all, 'alpha').map((e) => e.pluginId)).toEqual(['AlphaPlugin']);
    expect(filterShortcuts(all, 'Y').map((e) => e.pluginId)).toContain('BetaPlugin');
    expect(filterShortcuts(all, 'beta plugin').map((e) => e.pluginId)).toEqual(['BetaPlugin']);
    expect(filterShortcuts(all, 'zzzz')).toEqual([]);
    expect(filterShortcuts(all, '  ')).toHaveLength(all.length);
    expect(prettyPluginName('BestPassPlugin')).toBe('Best Pass');
  });

  it('offers an open-editor palette command', () => {
    expect(editor.getCommandPaletteCommands().map((c) => c.id)).toContain('ShortcutEditor.open');
  });

  describe('key capture lifecycle', () => {
    // Whether the capture handler still sees a key press on window.
    const swallowed = () => {
      const spy = vi.spyOn(editor, 'handleCaptureKey').mockImplementation(() => undefined);

      window.dispatchEvent(press('q'));
      const wasCalled = spy.mock.calls.length > 0;

      spy.mockRestore();

      return wasCalled;
    };

    it('swallows keys while capturing', () => {
      editor.startCapture(alphaId());
      expect(swallowed()).toBe(true);
      editor.onBottomIconDeselect();
    });

    it('stops capturing when the bottom icon is deselected (menu closed)', () => {
      editor.startCapture(alphaId());
      editor.onBottomIconDeselect();
      expect(swallowed()).toBe(false);
      expect(ShortcutOverrides.get(alphaId())).toBeUndefined();
    });

    it('stops capturing when the side menu closes', () => {
      vi.spyOn(KeepTrackPlugin.prototype, 'closeSideMenu').mockImplementation(() => undefined);
      editor.startCapture(alphaId());
      editor.closeSideMenu();
      expect(swallowed()).toBe(false);
    });

    it('stops capturing on window blur', () => {
      editor.startCapture(alphaId());
      window.dispatchEvent(new Event('blur'));
      expect(swallowed()).toBe(false);
    });

    it('stops capturing when the tab becomes hidden', () => {
      editor.startCapture(alphaId());
      const spy = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');

      document.dispatchEvent(new Event('visibilitychange'));
      spy.mockRestore();
      expect(swallowed()).toBe(false);
    });
  });

  it('is reachable in OSS: bottom icon in the settings group and a Ctrl+Alt+K shortcut', () => {
    expect(editor.getBottomIconConfig().elementName).toBe('shortcut-editor-bottom-icon');
    expect(editor.getKeyboardShortcuts()[0]).toMatchObject({ key: 'k', ctrl: true, alt: true });
    const owner = KeyboardShortcutRegistry.findOwner({ ...editor.getKeyboardShortcuts()[0] });

    expect(owner).toBeNull();
  });
});
