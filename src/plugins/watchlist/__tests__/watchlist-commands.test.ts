import { PluginRegistry } from '@app/engine/core/plugin-registry';
import { SelectSatManager } from '@app/plugins/select-sat-manager/select-sat-manager';
import { WatchlistPlugin } from '@app/plugins/watchlist/watchlist';
import { mockSelection } from '@test/environment/selection-requests';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { vi } from 'vitest';

describe('WatchlistPlugin palette commands', () => {
  beforeEach(() => {
    setupStandardEnvironment();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('adds the selected satellite, only when one is selected, and clears the list only when it has entries', () => {
    const plugin = new WatchlistPlugin();
    const [add, clear] = plugin.getCommandPaletteCommands();
    const addSat = vi.spyOn(plugin, 'addSat').mockImplementation(() => undefined);
    mockSelection({ selectedSat: -1 });

    expect(add.id).toBe('WatchlistPlugin.addSelected');
    expect(add.isAvailable?.()).toBe(false);
    mockSelection({ selectedSat: 25544 });
    expect(add.isAvailable?.()).toBe(true);
    add.callback();
    expect(addSat).toHaveBeenCalledWith(25544);
    expect(SelectSatManager).toBeDefined();

    expect(clear.isAvailable?.()).toBe(false);
    plugin.watchlistList = [{ id: 1, inView: false }];
    expect(clear.isAvailable?.()).toBe(true);
  });
});
