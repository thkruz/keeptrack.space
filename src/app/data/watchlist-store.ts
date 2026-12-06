import { GetSatType } from '@app/engine/core/interfaces';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { EventBus } from '@app/engine/events/event-bus';
import { EventBusEvent } from '@app/engine/events/event-bus-events';
import { PersistenceManager, StorageKey } from '@app/engine/utils/persistence-manager';

export interface WatchlistEntry {
  id: number;
  /** True while the satellite is in view of the current sensor (maintained by the overlay). */
  inView: boolean;
}

/**
 * The watchlist plugin registers itself here so the store can route edits through the UI-aware code
 * (re-render, search filter, multi-list handling in Pro). Without a delegate the store edits the list directly.
 */
export interface WatchlistDelegate {
  addSat(id: number): void;
  removeSat(id: number): void;
  clear(): void;
  /** Replace the active list with these entries and refresh the UI. */
  replace(entries: WatchlistEntry[], isSkipSearch: boolean): void;
  serialize(): string;
  /** Parse a serialized payload (sccNum array in OSS, full collection in Pro) and apply it. */
  restore(serialized: string): void;
}

/**
 * The satellites on the watchlist and their persistence. The plugin keeps menus, file open/save UI and the
 * in-view calculation; everything else reads the list from here.
 */
export class WatchlistStore {
  private static instance_: WatchlistStore | null = null;

  private entries_: WatchlistEntry[] = [];
  private delegate_: WatchlistDelegate | null = null;

  static getInstance(): WatchlistStore {
    WatchlistStore.instance_ ??= new WatchlistStore();

    return WatchlistStore.instance_;
  }

  /** Test helper: drop the singleton so the next getInstance() starts with an empty list. */
  static reset(): void {
    WatchlistStore.instance_ = null;
  }

  attach(delegate: WatchlistDelegate | null): void {
    this.delegate_ = delegate;
  }

  /** The live entries of the active list. Mutating inView in place is intended; replacing the list goes through setEntries. */
  get entries(): WatchlistEntry[] {
    return this.entries_;
  }

  /** Silent replacement (no events, no UI refresh). The plugin calls it from its own refresh path. */
  setEntries(entries: WatchlistEntry[]): void {
    this.entries_ = entries;
  }

  ids(): number[] {
    return this.entries_.map(({ id }) => id);
  }

  has(id: number): boolean {
    return typeof id === 'number' && this.entries_.some(({ id: id_ }) => id_ === id);
  }

  count(): number {
    return this.entries_.length;
  }

  hasAnyInView(): boolean {
    return this.entries_.some(({ inView }) => inView);
  }

  /** Adds a satellite through the plugin (UI refresh, duplicate warning) and emits onWatchlistAdd. */
  add(id: number): void {
    if (this.delegate_) {
      this.delegate_.addSat(id);

      return;
    }
    if (!this.has(id)) {
      this.entries_.push({ id, inView: false });
    }
    this.emitAdded();
  }

  remove(id: number): void {
    if (this.delegate_) {
      this.delegate_.removeSat(id);

      return;
    }
    const idx = this.entries_.findIndex(({ id: id_ }) => id_ === id);

    if (idx !== -1) {
      this.entries_.splice(idx, 1);
      this.emitRemoved();
    }
  }

  /** Empties the list. */
  clear(): void {
    if (this.delegate_) {
      this.delegate_.clear();

      return;
    }
    this.entries_ = [];
    this.emitRemoved();
  }

  /** Replaces the list with these satellites and refreshes the UI. */
  set(ids: number[], isSkipSearch = false): void {
    const entries = ids.map((id) => ({ id, inView: false }));

    if (this.delegate_) {
      this.delegate_.replace(entries, isSkipSearch);

      return;
    }
    this.entries_ = entries;
    if (entries.length > 0) {
      this.emitAdded();
    } else {
      this.emitRemoved();
    }
  }

  /** The payload persisted under StorageKey.WATCHLIST_LIST and synced to the account. */
  serialize(): string {
    return this.delegate_ ? this.delegate_.serialize() : this.serializeEntries();
  }

  /** The flat sccNum array of the active list: the OSS payload, and what Pro's collection falls back to for one list. */
  serializeEntries(): string {
    const catalogManager = ServiceLocator.getCatalogManager();
    const sccNums = this.entries_.map(({ id }) => catalogManager.getSat(id, GetSatType.EXTRA_ONLY)?.sccNum).filter((sccNum): sccNum is string => typeof sccNum === 'string');

    return JSON.stringify(sccNums);
  }

  /** Applies a serialized payload (see serialize). */
  load(serialized: string): void {
    this.delegate_?.restore(serialized);
  }

  /** Writes the current payload to local storage. */
  persist(): void {
    PersistenceManager.getInstance().saveItem(StorageKey.WATCHLIST_LIST, this.serialize());
  }

  emitAdded(): void {
    EventBus.getInstance().emit(EventBusEvent.onWatchlistAdd, this.entries_);
  }

  emitRemoved(): void {
    EventBus.getInstance().emit(EventBusEvent.onWatchlistRemove, this.entries_);
  }
}
