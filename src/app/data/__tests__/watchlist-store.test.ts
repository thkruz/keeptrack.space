import { WatchlistDelegate, WatchlistStore } from '@app/app/data/watchlist-store';
import { EventBus } from '@app/engine/events/event-bus';
import { EventBusEvent } from '@app/engine/events/event-bus-events';
import { beforeEach, describe, expect, it, vi } from 'vitest';

describe('WatchlistStore', () => {
  let store: WatchlistStore;

  beforeEach(() => {
    WatchlistStore.reset();
    store = WatchlistStore.getInstance();
  });

  it('reads ids, membership, count and in-view state from the entries', () => {
    store.setEntries([
      { id: 4, inView: false },
      { id: 9, inView: true },
    ]);

    expect(store.ids()).toEqual([4, 9]);
    expect(store.has(9)).toBe(true);
    expect(store.has(5)).toBe(false);
    expect(store.has('x' as never)).toBe(false);
    expect(store.count()).toBe(2);
    expect(store.hasAnyInView()).toBe(true);
  });

  it('edits directly and emits the add/remove events when no plugin is attached', () => {
    const added = vi.fn();
    const removed = vi.fn();

    EventBus.getInstance().on(EventBusEvent.onWatchlistAdd, added);
    EventBus.getInstance().on(EventBusEvent.onWatchlistRemove, removed);

    store.add(3);
    store.add(3);
    expect(store.ids()).toEqual([3]);
    expect(added).toHaveBeenCalledTimes(2);

    store.remove(3);
    expect(store.count()).toBe(0);
    expect(removed).toHaveBeenCalledTimes(1);

    store.set([1, 2]);
    expect(store.ids()).toEqual([1, 2]);
    store.clear();
    expect(store.count()).toBe(0);
    expect(removed).toHaveBeenCalledTimes(2);
  });

  it('routes edits, serialize and load through the attached delegate', () => {
    const delegate: WatchlistDelegate = {
      addSat: vi.fn(),
      removeSat: vi.fn(),
      clear: vi.fn(),
      replace: vi.fn(),
      serialize: vi.fn(() => '{"lists":[]}'),
      restore: vi.fn(),
    };

    store.attach(delegate);
    store.add(1);
    store.remove(2);
    store.clear();
    store.set([5, 6], true);
    store.load('["25544"]');

    expect(delegate.addSat).toHaveBeenCalledWith(1);
    expect(delegate.removeSat).toHaveBeenCalledWith(2);
    expect(delegate.clear).toHaveBeenCalled();
    expect(delegate.replace).toHaveBeenCalledWith(
      [
        { id: 5, inView: false },
        { id: 6, inView: false },
      ],
      true
    );
    expect(delegate.restore).toHaveBeenCalledWith('["25544"]');
    expect(store.serialize()).toBe('{"lists":[]}');
  });
});
