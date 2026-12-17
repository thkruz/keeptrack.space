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
 * (re-render, search filter, multi-list handling in Pro). Without a delegate (plugin disabled) every edit, emit and persist is a no-op and reads see an empty list.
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

  /** Adds a satellite through the plugin (UI refresh, duplicate warning) and emits onWatchlistAdd. No-op without a plugin. */
  add(id: number): void {
    this.delegate_?.addSat(id);
  }

  remove(id: number): void {
    this.delegate_?.removeSat(id);
  }

  /** Empties the list. */
  clear(): void {
    this.delegate_?.clear();
  }

  /** Replaces the list with these satellites and refreshes the UI. */
  set(ids: number[], isSkipSearch = false): void {
    this.delegate_?.replace(
      ids.map((id) => ({ id, inView: false })),
      isSkipSearch
    );
  }

  /** The payload persisted under StorageKey.WATCHLIST_LIST and synced to the account. Empty string when the plugin is not running. */
  serialize(): string {
    return this.delegate_ ? this.delegate_.serialize() : '';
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
    if (!this.delegate_) {
      return;
    }
    PersistenceManager.getInstance().saveItem(StorageKey.WATCHLIST_LIST, this.serialize());
  }

  emitAdded(): void {
    if (!this.delegate_) {
      return;
    }
    EventBus.getInstance().emit(EventBusEvent.onWatchlistAdd, this.entries_);
  }

  /** Tells listeners the list was re-rendered (entries and in-view flags are current). The watchlist plugin that owns the list calls this. */
  emitUpdated(): void {
    if (!this.delegate_) {
      return;
    }
    EventBus.getInstance().emit(EventBusEvent.onWatchlistUpdated, this.entries_);
  }

  emitRemoved(): void {
    if (!this.delegate_) {
      return;
    }
    EventBus.getInstance().emit(EventBusEvent.onWatchlistRemove, this.entries_);
  }
}
