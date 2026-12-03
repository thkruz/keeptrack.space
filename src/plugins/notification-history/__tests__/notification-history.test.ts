import { ToastMsgType } from '@app/engine/core/interfaces';
import { NotificationHistoryStore } from '@app/engine/ui/notification-history-store';
import { formatRelativeTime, NotificationHistory } from '@app/plugins/notification-history/notification-history';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { standardPluginSuite } from '@test/generic-tests';
import { vi } from 'vitest';

describe('NotificationHistory', () => {
  beforeEach(() => {
    setupStandardEnvironment();
    NotificationHistoryStore.resetForTests();
  });

  standardPluginSuite(NotificationHistory, 'NotificationHistory');
});

describe('NotificationHistoryStore', () => {
  beforeEach(() => {
    setupStandardEnvironment();
    NotificationHistoryStore.resetForTests();
  });

  it('captures message, level and time, newest first', () => {
    NotificationHistoryStore.record('first', ToastMsgType.normal);
    NotificationHistoryStore.record('second', ToastMsgType.error, 'Test');
    const entries = NotificationHistoryStore.getEntries();

    expect(entries.map((e) => e.message)).toEqual(['second', 'first']);
    expect(entries[0].type).toBe(ToastMsgType.error);
    expect(entries[0].source).toBe('Test');
    expect(entries[0].timestamp).toBeGreaterThan(0);
  });

  it('keeps only the last N entries', () => {
    settingsManager.notificationHistoryLimit = 3;
    for (let i = 0; i < 5; i++) {
      NotificationHistoryStore.record(`m${i}`, ToastMsgType.normal);
    }
    expect(NotificationHistoryStore.getEntries().map((e) => e.message)).toEqual(['m4', 'm3', 'm2']);
    expect(NotificationHistoryStore.unreadCount).toBe(3);
    settingsManager.notificationHistoryLimit = 50;
  });

  it('counts unread and clears the count on markAllRead', () => {
    NotificationHistoryStore.record('a', ToastMsgType.normal);
    NotificationHistoryStore.record('b', ToastMsgType.normal);
    expect(NotificationHistoryStore.unreadCount).toBe(2);
    NotificationHistoryStore.markAllRead();
    expect(NotificationHistoryStore.unreadCount).toBe(0);
    expect(NotificationHistoryStore.getEntries()).toHaveLength(2);
  });

  it('clear empties the list and the count and notifies listeners', () => {
    const listener = vi.fn();

    NotificationHistoryStore.subscribe(listener);
    NotificationHistoryStore.record('a', ToastMsgType.normal);
    NotificationHistoryStore.clear();
    expect(NotificationHistoryStore.getEntries()).toHaveLength(0);
    expect(NotificationHistoryStore.unreadCount).toBe(0);
    expect(listener).toHaveBeenCalledTimes(2);
  });
});

describe('NotificationHistory behaviour', () => {
  let plugin: NotificationHistory;

  beforeEach(() => {
    setupStandardEnvironment();
    NotificationHistoryStore.resetForTests();
    plugin = new NotificationHistory();
    plugin.init();
  });

  afterEach(() => {
    plugin.closePanel();
  });

  it('offers a bell status item that shows the unread count', () => {
    const [item] = plugin.getStatusBarItems();

    expect(item.id).toBe('NotificationHistory.bell');
    expect(item.alignment).toBe('right');
    NotificationHistoryStore.record('a', ToastMsgType.normal);
    expect(plugin.getStatusBarItems()[0].text).toContain('1');
  });

  it('opens the panel newest first and marks everything read', () => {
    NotificationHistoryStore.record('old', ToastMsgType.normal);
    NotificationHistoryStore.record('new', ToastMsgType.critical);
    plugin.openPanel();
    const rows = Array.from(document.querySelectorAll('.kt-notification-row'));

    expect(rows.map((r) => r.querySelector('.kt-notification-message')?.textContent)).toEqual(['new', 'old']);
    expect((rows[0] as HTMLElement).dataset.level).toBe('critical');
    expect(NotificationHistoryStore.unreadCount).toBe(0);
  });

  it('re-renders when a toast arrives while open, and closes on Escape or an outside click', () => {
    plugin.openPanel();
    NotificationHistoryStore.record('late', ToastMsgType.normal);
    expect(document.querySelectorAll('.kt-notification-row')).toHaveLength(1);
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(plugin.isOpen).toBe(false);
    plugin.openPanel();
    document.body.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    expect(plugin.isOpen).toBe(false);
  });

  it('Clear button empties history', () => {
    NotificationHistoryStore.record('a', ToastMsgType.normal);
    plugin.openPanel();
    (document.querySelector('.kt-notification-clear') as HTMLButtonElement).click();
    expect(NotificationHistoryStore.getEntries()).toHaveLength(0);
    expect(document.querySelector('.kt-notification-empty')).not.toBeNull();
  });

  it('registers the show and clear palette commands', () => {
    const commands = plugin.getCommandPaletteCommands();
    const show = commands.find((c) => c.id === 'NotificationHistory.show');
    const clear = commands.find((c) => c.id === 'NotificationHistory.clear');

    expect(clear?.isAvailable?.()).toBe(false);
    NotificationHistoryStore.record('a', ToastMsgType.normal);
    expect(clear?.isAvailable?.()).toBe(true);
    show?.callback();
    expect(plugin.isOpen).toBe(true);
    clear?.callback();
    expect(NotificationHistoryStore.getEntries()).toHaveLength(0);
  });

  it('formats relative time', () => {
    const now = Date.now();

    expect(formatRelativeTime(now - 2000, now)).toMatch(/now/u);
    expect(formatRelativeTime(now - 5 * 60_000, now)).toMatch(/5/u);
  });
});
