import { TopMenu } from '@app/plugins/top-menu/top-menu';
import { VcrPlugin } from '@app/plugins/vcr/vcr';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { vi } from 'vitest';

describe('VcrPlugin palette commands', () => {
  beforeEach(() => {
    setupStandardEnvironment([TopMenu]);
  });

  it('offers play/pause, fast forward, rewind and real time, each wired to the toolbar handlers', () => {
    const plugin = new VcrPlugin();
    const commands = plugin.getCommandPaletteCommands();

    expect(commands.map((c) => c.id)).toEqual(['VcrPlugin.playPause', 'VcrPlugin.fastForward', 'VcrPlugin.rewind', 'VcrPlugin.realTime']);
    expect(new Set(commands.map((c) => c.label)).size).toBe(4);

    const pp = vi.spyOn(plugin, 'handlePlayPause').mockImplementation(() => undefined);
    const ff = vi.spyOn(plugin, 'handleFastForward').mockImplementation(() => undefined);
    const rw = vi.spyOn(plugin, 'handleRewind').mockImplementation(() => undefined);

    commands[0].callback();
    commands[1].callback();
    commands[2].callback();
    expect(pp).toHaveBeenCalledTimes(1);
    expect(ff).toHaveBeenCalledTimes(1);
    expect(rw).toHaveBeenCalledTimes(1);
  });
});
