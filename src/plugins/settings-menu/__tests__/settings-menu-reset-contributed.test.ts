import { PluginRegistry } from '@app/engine/core/plugin-registry';
import { ISettingsContribution } from '@app/engine/plugins/core/plugin-capabilities';
import { OWN_SETTING_DEFAULTS, resetOwnSettings } from '@app/plugins/settings-menu/settings-menu-controls';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { vi } from 'vitest';

describe('resetOwnSettings applies contributed controls', () => {
  beforeEach(() => {
    setupStandardEnvironment();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  const contributor = (id: string, contribution: ISettingsContribution) => ({ id, getSettingsContribution: () => contribution });
  const usePlugins = (plugins: unknown[]) => {
    vi.spyOn(PluginRegistry, 'plugins', 'get').mockReturnValue(plugins as never);
  };

  it('runs the toggle set() of the Epoch Age control with the default, and the select set() of the covariance control with a string', () => {
    const setToggle = vi.fn();
    const setSelect = vi.fn();

    usePlugins([
      contributor('EpochAge', { sectionId: 'EpochAge', sectionLabel: 'E', controls: [{ type: 'toggle', id: 'showEpochAge', label: 'x', get: () => false, set: setToggle }] }),
      contributor('CovariancePlugin', {
        sectionId: 'CovariancePlugin',
        sectionLabel: 'C',
        controls: [{ type: 'select', id: 'confidenceLevel', label: 'y', options: [], get: () => '', set: setSelect }] as never,
      }),
    ]);

    resetOwnSettings();
    expect(setToggle).toHaveBeenCalledWith(OWN_SETTING_DEFAULTS.isShowEpochAge);
    expect(setSelect).toHaveBeenCalledWith(String(OWN_SETTING_DEFAULTS.covarianceConfidenceLevel));
  });

  it('ignores a control whose type does not match the value, and absent plugins', () => {
    const wrongToggle = vi.fn();

    // EpochAge exposes a select where a toggle is expected for a boolean value; the covariance plugin is not loaded
    usePlugins([
      contributor('EpochAge', {
        sectionId: 'EpochAge',
        sectionLabel: 'E',
        controls: [{ type: 'select', id: 'showEpochAge', label: 'x', options: [], get: () => '', set: wrongToggle }] as never,
      }),
    ]);

    expect(() => resetOwnSettings()).not.toThrow();
    expect(wrongToggle).not.toHaveBeenCalled();
  });

  it('ignores a toggle control found where a string value is applied', () => {
    const toggleForSelect = vi.fn();

    usePlugins([
      contributor('CovariancePlugin', {
        sectionId: 'CovariancePlugin',
        sectionLabel: 'C',
        controls: [{ type: 'toggle', id: 'confidenceLevel', label: 'y', get: () => false, set: toggleForSelect }],
      }),
    ]);

    resetOwnSettings();
    expect(toggleForSelect).not.toHaveBeenCalled();
  });
});
