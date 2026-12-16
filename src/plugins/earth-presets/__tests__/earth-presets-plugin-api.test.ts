import { EarthPresetsPlugin } from '@app/plugins/earth-presets/earth-presets';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { vi } from 'vitest';

describe('EarthPresetsPlugin plugin API (used through getPlugin by the Pro graphics menu)', () => {
  beforeEach(() => {
    setupStandardEnvironment();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('listPresets returns every preset id with its label', () => {
    const list = new EarthPresetsPlugin().listPresets();

    expect(list.map((p) => p.id)).toEqual(EarthPresetsPlugin.PRESETS.map((p) => p.id));
    expect(list.every((p) => typeof p.label === 'string' && p.label.length > 0)).toBe(true);
  });

  it('applyPreset applies a known preset and getAppliedPresetId reads the preset in effect', () => {
    const plugin = new EarthPresetsPlugin();
    const apply = vi.spyOn(EarthPresetsPlugin, 'applyPreset');

    expect(plugin.applyPreset('engineer')).toBe(true);
    expect(apply).toHaveBeenCalledWith('engineer');
    expect(plugin.getAppliedPresetId()).toBe(EarthPresetsPlugin.lastAppliedPresetId);
  });

  it('applyPreset refuses an unknown id and applies nothing', () => {
    const apply = vi.spyOn(EarthPresetsPlugin, 'applyPreset');

    expect(new EarthPresetsPlugin().applyPreset('nope' as never)).toBe(false);
    expect(apply).not.toHaveBeenCalled();
  });
});
