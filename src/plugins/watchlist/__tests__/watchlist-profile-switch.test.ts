import { EventBus } from '@app/engine/events/event-bus';
import { applyAccountKey } from '@app/engine/persistence/account-key-appliers';
import { StorageKey } from '@app/engine/persistence/storage-key';
import { SatInfoBox } from '@app/plugins/sat-info-box/sat-info-box';
import { SelectSatManager } from '@app/plugins/select-sat-manager/select-sat-manager';
import { WatchlistPlugin } from '@app/plugins/watchlist/watchlist';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { websiteInit } from '@test/generic-tests';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

describe('WatchlistPlugin applied across a profile switch', () => {
  let plugin: WatchlistPlugin;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const p = () => plugin as any;

  beforeEach(() => {
    setupStandardEnvironment([SelectSatManager, SatInfoBox]);
    plugin = new WatchlistPlugin();
    websiteInit(plugin);
  });

  afterEach(() => {
    EventBus.getInstance().unregisterAllEvents();
    vi.restoreAllMocks();
  });

  it('reloads the watchlist from the applied value, and with an empty list when none is stored', () => {
    const reload = vi.spyOn(p(), 'reloadFromPersistence_').mockImplementation(() => undefined);

    applyAccountKey(StorageKey.WATCHLIST_LIST, '[]');
    expect(reload).toHaveBeenLastCalledWith('[]');

    applyAccountKey(StorageKey.WATCHLIST_LIST, null);
    expect(reload).toHaveBeenLastCalledWith(null);
  });

  it('treats a null applied value as an empty watchlist', () => {
    const update = vi.spyOn(p(), 'updateWatchlist').mockImplementation(() => undefined);
    const create = vi.spyOn(p(), 'createNewWatchlist');

    applyAccountKey(StorageKey.WATCHLIST_LIST, null);
    expect(create).toHaveBeenCalledWith('[]');
    expect(update).toHaveBeenCalledWith(expect.objectContaining({ updateWatchlistList: [] }));
  });
});
