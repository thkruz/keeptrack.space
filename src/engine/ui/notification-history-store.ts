import { ToastMsgType } from '@app/engine/core/interfaces';

/** One toast the user was shown. */
export interface NotificationEntry {
  /** Increasing id, unique for the session. */
  id: number;
  message: string;
  type: ToastMsgType;
  /** Epoch milliseconds when the toast was raised. */
  timestamp: number;
  /** Where it came from, when the caller said so. */
  source?: string;
}

/** Default number of entries kept. Overridable with `settingsManager.notificationHistoryLimit`. */
export const DEFAULT_NOTIFICATION_HISTORY_LIMIT = 50;

type Listener = () => void;

/**
 * The last N toasts, newest last, kept in memory for the session. UiManager records into it;
 * the NotificationHistory plugin reads it. No DOM work happens here.
 */
export class NotificationHistoryStore {
  private static entries_: NotificationEntry[] = [];
  private static unread_ = 0;
  private static nextId_ = 1;
  private static readonly listeners_ = new Set<Listener>();

  static get limit(): number {
    const configured = (globalThis as { settingsManager?: { notificationHistoryLimit?: unknown } }).settingsManager?.notificationHistoryLimit;

    return typeof configured === 'number' && Number.isFinite(configured) && configured >= 1 ? Math.floor(configured) : DEFAULT_NOTIFICATION_HISTORY_LIMIT;
  }

  static get unreadCount(): number {
    return NotificationHistoryStore.unread_;
  }

  /** Newest first. */
  static getEntries(): NotificationEntry[] {
    return [...NotificationHistoryStore.entries_].reverse();
  }

  static record(message: string, type: ToastMsgType, source?: string): void {
    const store = NotificationHistoryStore;

    store.entries_.push({ id: store.nextId_++, message, type, timestamp: Date.now(), source });
    store.unread_++;
    const excess = store.entries_.length - store.limit;

    if (excess > 0) {
      store.entries_.splice(0, excess);
    }
    store.unread_ = Math.min(store.unread_, store.entries_.length);
    store.notify_();
  }

  static markAllRead(): void {
    if (NotificationHistoryStore.unread_ === 0) {
      return;
    }
    NotificationHistoryStore.unread_ = 0;
    NotificationHistoryStore.notify_();
  }

  static clear(): void {
    NotificationHistoryStore.entries_ = [];
    NotificationHistoryStore.unread_ = 0;
    NotificationHistoryStore.notify_();
  }

  /** Subscribe to changes; returns the unsubscribe function. */
  static subscribe(listener: Listener): () => void {
    NotificationHistoryStore.listeners_.add(listener);

    return () => NotificationHistoryStore.listeners_.delete(listener);
  }

  /** Test hook. */
  static resetForTests(): void {
    NotificationHistoryStore.entries_ = [];
    NotificationHistoryStore.unread_ = 0;
    NotificationHistoryStore.nextId_ = 1;
    NotificationHistoryStore.listeners_.clear();
  }

  private static notify_(): void {
    for (const listener of NotificationHistoryStore.listeners_) {
      listener();
    }
  }
}
