import { WatchlistStore } from '@app/app/data/watchlist-store';
import { PluginRegistry } from '@app/engine/core/plugin-registry';
import { EventBus } from '@app/engine/events/event-bus';
import { EventBusEvent } from '@app/engine/events/event-bus-events';
import { WatchlistPlugin } from '@app/plugins/watchlist/watchlist';
import { getCapability } from '@keeptrack/plugin-api';
import { resetCapabilitiesForTest } from '@keeptrack/plugin-api/internal';
import { defaultSat } from '@test/environment/apiMocks';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { vi } from 'vitest';

describe('watchlist capability', () => {
  beforeEach(() => {
    setupStandardEnvironment([]);
    WatchlistStore.reset();
    PluginRegistry.unregisterAllPlugins();
    resetCapabilitiesForTest();
  });

  afterEach(() => {
    PluginRegistry.unregisterAllPlugins();
    resetCapabilitiesForTest();
    vi.restoreAllMocks();
  });

  it('offers a read view and validated add and remove commands', () => {
    const plugin = new WatchlistPlugin();

    PluginRegistry.addPlugin(plugin);
    const cap = getCapability('watchlist', 'WatchlistPlugin');

    expect(cap).toBeTruthy();
    expect(cap?.getSatelliteIds()).toEqual([]);
    const add = vi.spyOn(plugin, 'addSat').mockImplementation(() => undefined);
    const remove = vi.spyOn(plugin, 'removeSat').mockImplementation(() => undefined);

    expect(() => cap?.addSat(-1)).toThrow(RangeError);
    expect(() => cap?.addSat(1.5)).toThrow(RangeError);
    expect(() => cap?.addSat('x' as never)).toThrow(RangeError);
    expect(() => cap?.removeSat(Number.NaN)).toThrow(RangeError);
    expect(add).not.toHaveBeenCalled();
    expect(remove).not.toHaveBeenCalled();

    cap?.addSat(defaultSat.id);
    expect(add).toHaveBeenCalledWith(defaultSat.id);
    cap?.removeSat(defaultSat.id);
    expect(remove).toHaveBeenCalledWith(defaultSat.id);
  });

  it('reads membership and ids as a frozen copy', () => {
    const plugin = new WatchlistPlugin();

    PluginRegistry.addPlugin(plugin);
    const cap = getCapability('watchlist', 'WatchlistPlugin');

    plugin.watchlistList = [{ id: 3, inView: false }];

    expect(cap?.hasSat(3)).toBe(true);
    expect(cap?.hasSat(4)).toBe(false);
    const ids = cap?.getSatelliteIds() as number[];

    expect(ids).toEqual([3]);
    expect(Object.isFrozen(ids)).toBe(true);
  });

  it('the owning plugin raises onWatchlistUpdated through the store with the entries', () => {
    const plugin = new WatchlistPlugin();

    PluginRegistry.addPlugin(plugin);
    const seen = vi.fn();

    plugin.watchlistList = [{ id: 3, inView: false }];
    EventBus.getInstance().on(EventBusEvent.onWatchlistUpdated, seen);
    WatchlistStore.getInstance().emitUpdated();

    expect(seen).toHaveBeenCalledWith([{ id: 3, inView: false }]);
  });
});
