import { PluginRegistry } from '@app/engine/core/plugin-registry';
import { GraphicsMenuPlugin } from '@app/plugins/graphics-menu/graphics-menu';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const sync = (id: string, on: boolean) => (GraphicsMenuPlugin as unknown as { syncToggleIcon_: (id: string, on: boolean) => void }).syncToggleIcon_(id, on);

describe('GraphicsMenuPlugin.syncToggleIcon_', () => {
  beforeEach(() => {
    setupStandardEnvironment();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('lights the other plugin icon when the flag turns on', () => {
    const target = { setBottomIconToSelected: vi.fn(), setBottomIconToUnselected: vi.fn() };
    const lookup = vi.spyOn(PluginRegistry, 'getPluginByName').mockReturnValue(target as never);

    sync('SomePlugin', true);

    expect(lookup).toHaveBeenCalledWith('SomePlugin');
    expect(target.setBottomIconToSelected).toHaveBeenCalledTimes(1);
    expect(target.setBottomIconToUnselected).not.toHaveBeenCalled();
  });

  it('dims it without closing the Graphics menu when the flag turns off', () => {
    const target = { setBottomIconToSelected: vi.fn(), setBottomIconToUnselected: vi.fn() };

    vi.spyOn(PluginRegistry, 'getPluginByName').mockReturnValue(target as never);

    sync('SomePlugin', false);

    expect(target.setBottomIconToUnselected).toHaveBeenCalledWith(false);
    expect(target.setBottomIconToSelected).not.toHaveBeenCalled();
  });

  it('ignores a plugin that is not registered', () => {
    const lookup = vi.spyOn(PluginRegistry, 'getPluginByName').mockReturnValue(null as never);

    sync('Missing', true);
    expect(lookup).toHaveBeenCalledWith('Missing');
  });
});
