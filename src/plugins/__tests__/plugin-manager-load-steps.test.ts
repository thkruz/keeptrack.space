import { errorManagerInstance } from '@app/engine/utils/errorManager';
import type { PluginDescriptor } from '@app/plugins/plugin-descriptor';
import { pluginManifest } from '@app/plugins/plugin-manifest';
import { PluginManager } from '@app/plugins/plugins';
import { vi } from 'vitest';

type Resolved = { mod: Record<string, unknown>; usedPro: boolean } | null;
const PM = PluginManager as unknown as {
  selectEnabledDescriptors_(plugins: Record<string, { enabled: boolean } | undefined>): PluginDescriptor[];
  initResolvedPlugins_(descriptors: PluginDescriptor[], resolved: Resolved[]): void;
};

const makeDescriptor = (configKey: string, className: string): PluginDescriptor => ({
  configKey,
  ossClassName: className,
  defaultConfig: { enabled: true },
});

describe('PluginManager.selectEnabledDescriptors_', () => {
  const optional = pluginManifest.find((d) => !d.alwaysEnabled)!;
  const always = pluginManifest.filter((d) => d.alwaysEnabled);

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('keeps always-enabled descriptors even when the config is empty', () => {
    const selected = PM.selectEnabledDescriptors_({});

    expect(selected).toEqual(always);
  });

  it('adds an optional descriptor only when its config is enabled, in manifest order', () => {
    const optionals = pluginManifest.filter((d) => !d.alwaysEnabled);
    const first = optionals[0];
    const last = optionals[optionals.length - 1];
    // Enable them in reverse of manifest order so insertion order cannot explain the result
    const selected = PM.selectEnabledDescriptors_({ [last.configKey]: { enabled: true }, [first.configKey]: { enabled: true } });

    expect(selected).toEqual(pluginManifest.filter((d) => d.alwaysEnabled || d === first || d === last));
    expect(selected).toContain(optional);
  });

  it('leaves out an optional descriptor whose config is disabled', () => {
    const selected = PM.selectEnabledDescriptors_({ [optional.configKey]: { enabled: false } });

    expect(selected).not.toContain(optional);
  });
});

describe('PluginManager.initResolvedPlugins_', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('inits resolved plugins in order, skips null entries and warns for a throwing init', () => {
    const order: string[] = [];
    const warn = vi.spyOn(errorManagerInstance, 'warn').mockImplementation(() => undefined);
    const pluginClass = (run: () => void) =>
      class {
        init() {
          run();
        }
      };
    const Good = pluginClass(() => order.push('Good'));
    const Bad = pluginClass(() => {
      throw new Error('boom');
    });
    const Last = pluginClass(() => order.push('Last'));
    const descriptors = [makeDescriptor('GoodKey', 'Good'), makeDescriptor('SkippedKey', 'Skipped'), makeDescriptor('BadKey', 'Bad'), makeDescriptor('LastKey', 'Last')];

    PM.initResolvedPlugins_(descriptors, [{ mod: { Good }, usedPro: false }, null, { mod: { Bad }, usedPro: false }, { mod: { Last }, usedPro: false }]);

    expect(order).toEqual(['Good', 'Last']);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0][0]).toContain('BadKey');
    expect(warn.mock.calls[0][0]).toContain('boom');
  });
});
