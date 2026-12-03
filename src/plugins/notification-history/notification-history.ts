import { ToastMsgType } from '@app/engine/core/interfaces';
import { EventBus } from '@app/engine/events/event-bus';
import { EventBusEvent } from '@app/engine/events/event-bus-events';
import { KeepTrackPlugin } from '@app/engine/plugins/base-plugin';
import { ICommandPaletteCommand, IStatusBarItem, IStatusBarItemHandle } from '@app/engine/plugins/core/plugin-capabilities';
import { NotificationHistoryStore } from '@app/engine/ui/notification-history-store';
import { t7e } from '@app/locales/keys';
import i18next from 'i18next';
import './notification-history.css';

const l = (key: string): string => t7e(`plugins.NotificationHistory.${key}` as Parameters<typeof t7e>[0]);

const PANEL_ID = 'notification-history-panel';

/** Seconds per relative-time unit, largest first. */
const UNITS: [Intl.RelativeTimeFormatUnit, number][] = [
  ['day', 86400],
  ['hour', 3600],
  ['minute', 60],
];

/** "5 minutes ago" in the current language; "now" under ten seconds. */
export const formatRelativeTime = (timestamp: number, now = Date.now()): string => {
  const seconds = Math.max(0, Math.round((now - timestamp) / 1000));
  const rtf = new Intl.RelativeTimeFormat(i18next.language || 'en', { numeric: 'auto' });

  if (seconds < 10) {
    return rtf.format(0, 'second');
  }
  for (const [unit, size] of UNITS) {
    if (seconds >= size) {
      return rtf.format(-Math.floor(seconds / size), unit);
    }
  }

  return rtf.format(-seconds, 'second');
};

/**
 * Keeps the last N toasts and shows them from a bell item on the status bar. The count of
 * unread toasts sits on the item; clicking it (or the "Notifications: Show history" command)
 * opens a panel above the bar, which marks everything read. The list is drawn only when the
 * panel opens or a toast arrives while it is open.
 */
export class NotificationHistory extends KeepTrackPlugin {
  readonly id = 'NotificationHistory';
  dependencies_: string[] = [];

  private itemHandle_: IStatusBarItemHandle | null = null;
  private panelEl_: HTMLElement | null = null;
  private unsubscribe_: (() => void) | null = null;
  private readonly onDocPointerDown_ = (evt: PointerEvent): void => {
    const target = evt.target as Node | null;

    if (this.panelEl_ && target && !this.panelEl_.contains(target) && !(target as HTMLElement).closest?.('[data-item-id="NotificationHistory.bell"]')) {
      this.closePanel();
    }
  };
  private readonly onDocKeyDown_ = (evt: KeyboardEvent): void => {
    if (evt.key === 'Escape' && this.panelEl_) {
      evt.stopPropagation();
      this.closePanel();
    }
  };

  get isOpen(): boolean {
    return this.panelEl_ !== null;
  }

  addJs(): void {
    super.addJs();
    this.unsubscribe_ ??= NotificationHistoryStore.subscribe(() => this.onStoreChanged_());
    EventBus.getInstance().on(EventBusEvent.uiManagerFinal, () => this.refreshBell_());
  }

  getStatusBarItems(): IStatusBarItem[] {
    return [
      {
        id: 'NotificationHistory.bell',
        name: l('statusBar.name'),
        alignment: 'right',
        priority: -100,
        text: this.bellText_(),
        tooltip: l('statusBar.tooltip'),
        tone: this.bellTone_(),
        onClick: () => this.togglePanel(),
        update: (item) => {
          // Keep the handle for event-driven refreshes; the polled write is a no-op when nothing changed.
          this.itemHandle_ ??= item;
          this.refreshBell_();
        },
      },
    ];
  }

  getCommandPaletteCommands(): ICommandPaletteCommand[] {
    return [
      {
        id: 'NotificationHistory.show',
        label: l('commandPalette.show'),
        category: 'View',
        keywords: ['notifications', 'toasts', 'messages', 'history'],
        callback: () => this.openPanel(),
      },
      {
        id: 'NotificationHistory.clear',
        label: l('commandPalette.clear'),
        category: 'View',
        keywords: ['notifications', 'toasts', 'messages', 'history'],
        callback: () => this.clearHistory(),
        isAvailable: () => NotificationHistoryStore.getEntries().length > 0,
      },
    ];
  }

  togglePanel(): void {
    if (this.panelEl_) {
      this.closePanel();
    } else {
      this.openPanel();
    }
  }

  openPanel(): void {
    if (this.panelEl_) {
      return;
    }
    const panel = document.createElement('div');

    panel.id = PANEL_ID;
    panel.className = 'kt-notification-panel';
    panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-label', l('panel.title'));
    document.body.appendChild(panel);
    this.panelEl_ = panel;
    document.addEventListener('pointerdown', this.onDocPointerDown_, true);
    document.addEventListener('keydown', this.onDocKeyDown_, true);
    NotificationHistoryStore.markAllRead();
    this.renderPanel_();
  }

  closePanel(): void {
    this.panelEl_?.remove();
    this.panelEl_ = null;
    document.removeEventListener('pointerdown', this.onDocPointerDown_, true);
    document.removeEventListener('keydown', this.onDocKeyDown_, true);
  }

  clearHistory(): void {
    NotificationHistoryStore.clear();
  }

  private onStoreChanged_(): void {
    if (this.panelEl_) {
      // A toast arriving while the panel is open is read as soon as it is listed.
      NotificationHistoryStore.markAllRead();
      this.renderPanel_();
    }
    this.refreshBell_();
  }

  private bellText_(): string {
    const unread = NotificationHistoryStore.unreadCount;

    return unread > 0 ? l('statusBar.textUnread').replace('{count}', String(unread)) : l('statusBar.text');
  }

  private bellTone_(): 'accent' | 'default' {
    return NotificationHistoryStore.unreadCount > 0 ? 'accent' : 'default';
  }

  private refreshBell_(): void {
    this.itemHandle_?.setText(this.bellText_());
    this.itemHandle_?.setTone(this.bellTone_());
  }

  private renderPanel_(): void {
    const panel = this.panelEl_;

    if (!panel) {
      return;
    }
    const header = document.createElement('div');

    header.className = 'kt-notification-header';
    const title = document.createElement('span');

    title.className = 'kt-notification-title';
    title.textContent = l('panel.title');
    const clearBtn = document.createElement('button');

    clearBtn.type = 'button';
    clearBtn.className = 'kt-notification-clear';
    clearBtn.textContent = l('panel.clear');
    clearBtn.addEventListener('click', () => this.clearHistory());
    header.append(title, clearBtn);

    const list = document.createElement('ul');

    list.className = 'kt-notification-list';
    const entries = NotificationHistoryStore.getEntries();
    const now = Date.now();

    if (entries.length === 0) {
      const empty = document.createElement('li');

      empty.className = 'kt-notification-empty';
      empty.textContent = l('panel.empty');
      list.appendChild(empty);
    }
    for (const entry of entries) {
      const row = document.createElement('li');

      row.className = 'kt-notification-row';
      row.dataset.level = entry.type ?? ToastMsgType.normal;
      const msg = document.createElement('span');

      msg.className = 'kt-notification-message';
      msg.textContent = entry.message;
      const time = document.createElement('span');

      time.className = 'kt-notification-time';
      time.textContent = formatRelativeTime(entry.timestamp, now);
      row.append(msg, time);
      list.appendChild(row);
    }
    panel.replaceChildren(header, list);
  }
}
