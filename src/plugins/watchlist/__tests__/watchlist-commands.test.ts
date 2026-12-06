import { PluginRegistry } from '@app/engine/core/plugin-registry';
import { SelectSatManager } from '@app/plugins/select-sat-manager/select-sat-manager';
import { WatchlistPlugin } from '@app/plugins/watchlist/watchlist';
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
    const select = vi.spyOn(PluginRegistry, 'getPluginById').mockReturnValue({ selectedSat: -1 } as never);

    expect(add.id).toBe('WatchlistPlugin.addSelected');
    expect(add.isAvailable?.()).toBe(false);
    select.mockReturnValue({ selectedSat: 25544 } as never);
    expect(add.isAvailable?.()).toBe(true);
    add.callback();
    expect(addSat).toHaveBeenCalledWith(25544);
    expect(SelectSatManager).toBeDefined();

    expect(clear.isAvailable?.()).toBe(false);
    plugin.watchlistList = [{ id: 1, inView: false }];
    expect(clear.isAvailable?.()).toBe(true);
  });
});
