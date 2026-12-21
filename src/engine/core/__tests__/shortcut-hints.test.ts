import { KeyboardShortcutRegistry } from '@app/engine/core/keyboard-shortcut-registry';
import {
  bindShortcutTooltip,
  getPluginShortcutText,
  refreshShortcutHints,
  shortcutHintHtml,
  subscribeRemoteShortcutRefresh,
  tooltipWithShortcut,
} from '@app/engine/core/shortcut-hints';
import { ShortcutOverrides, shortcutId } from '@app/engine/core/shortcut-overrides';
import { EventBus } from '@app/engine/events/event-bus';
import { EventBusEvent } from '@app/engine/events/event-bus-events';
import { PersistenceManager, StorageKey } from '@app/engine/utils/persistence-manager';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { vi } from 'vitest';

describe('shortcut hints', () => {
  const shortcut = { key: 'N', callback: vi.fn() };
  const id = () => shortcutId('NightToggle', shortcut);

  beforeEach(() => {
    setupStandardEnvironment();
    localStorage.clear();
    PersistenceManager.getInstance().removeItem(StorageKey.SHORTCUT_OVERRIDES);
    KeyboardShortcutRegistry.clear();
    KeyboardShortcutRegistry.register('NightToggle', [shortcut]);
    document.body.innerHTML = '';
  });

  it('shows the default combo and nothing for a plugin without a shortcut', () => {
    expect(getPluginShortcutText('NightToggle')).toBe('Shift+N');
    expect(getPluginShortcutText('NoSuchPlugin')).toBeUndefined();
    expect(shortcutHintHtml('NoSuchPlugin')).toBe('');
    expect(shortcutHintHtml('NightToggle')).toContain('<kbd class="kt-shortcut-hint');
    expect(shortcutHintHtml('NightToggle')).toContain('Shift+N');
  });

  it('uses the rebound combo', () => {
    ShortcutOverrides.set(id(), { key: 'q', code: 'KeyQ', ctrl: true, shift: false, alt: false });

    expect(getPluginShortcutText('NightToggle')).toBe('Ctrl+Q');
    expect(tooltipWithShortcut('Night mode', 'NightToggle')).toBe('Night mode (Ctrl+Q)');
  });

  it('updates rendered hints and tooltips in place when a binding changes, and hides them after a reset to none', () => {
    document.body.innerHTML = `<div id="host">${shortcutHintHtml('NightToggle')}</div><button id="btn"></button>`;
    bindShortcutTooltip(document.getElementById('btn') as HTMLElement, 'Night', 'NightToggle');
    const hint = document.querySelector('kbd') as HTMLElement;

    expect(hint.textContent).toBe('Shift+N');
    expect(document.getElementById('btn')?.getAttribute('kt-tooltip')).toBe('Night (Shift+N)');

    // onChange listener wired by the module refreshes the document with no explicit call
    ShortcutOverrides.set(id(), { key: 'j', code: 'KeyJ', ctrl: false, shift: false, alt: true });

    expect(hint.textContent).toBe('Alt+J');
    expect(document.getElementById('btn')?.getAttribute('kt-tooltip')).toBe('Night (Alt+J)');

    ShortcutOverrides.reset(id());
    expect(hint.textContent).toBe('Shift+N');

    KeyboardShortcutRegistry.clear();
    refreshShortcutHints();
    expect(hint.hidden).toBe(true);
  });

  it('notifies onChange listeners and stops after unsubscribe', () => {
    const listener = vi.fn();
    const off = ShortcutOverrides.onChange(listener);

    ShortcutOverrides.set(id(), { key: 'k', ctrl: false, shift: false, alt: false });
    ShortcutOverrides.resetAll();
    expect(listener).toHaveBeenCalledTimes(2);
    off();
    ShortcutOverrides.resetAll();
    expect(listener).toHaveBeenCalledTimes(2);
  });

  it('refreshes rendered hints when overrides change from outside the editor', () => {
    document.body.innerHTML = `<div id="host">${shortcutHintHtml('NightToggle')}</div>`;
    const hint = document.querySelector('kbd') as HTMLElement;
    const override = { key: 'q', code: 'KeyQ', ctrl: true, shift: false, alt: false };

    subscribeRemoteShortcutRefresh(); // the standard environment clears the bus
    // An account sync writes storage directly, then reports the keys it changed.
    PersistenceManager.getInstance().saveItem(StorageKey.SHORTCUT_OVERRIDES, JSON.stringify({ [id()]: override }));
    EventBus.getInstance().emit(EventBusEvent.remoteSettingsApplied, [StorageKey.SHORTCUT_OVERRIDES]);
    expect(hint.textContent).toBe('Ctrl+Q');

    // Another tab writes: a storage event for the key.
    PersistenceManager.getInstance().removeItem(StorageKey.SHORTCUT_OVERRIDES);
    globalThis.dispatchEvent(new StorageEvent('storage', { key: StorageKey.SHORTCUT_OVERRIDES }));
    expect(hint.textContent).toBe('Shift+N');
  });
});
