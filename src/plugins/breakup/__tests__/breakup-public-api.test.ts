import { Breakup } from '@app/plugins/breakup/breakup';
import { BREAKUP_PRESETS, DEFAULT_BREAKUP_PRESET } from '@app/plugins/breakup/breakup-core';
import * as runner from '@app/plugins/breakup/breakup-runner';
import { DEFAULT_IMPACT_TRANSFER_FRACTION } from '@app/plugins/breakup/breakup-runner';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { Satellite } from 'ootk';
import { vi } from 'vitest';

/** The typed public API other plugins (Satellite Interceptor) reach through `optionalPlugin_('Breakup')`. */
describe('Breakup public API', () => {
  beforeEach(() => {
    setupStandardEnvironment([]);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('exposes the presets, the default preset and the impact transfer fraction', () => {
    const plugin = new Breakup();

    expect(plugin.breakupPresets).toBe(BREAKUP_PRESETS);
    expect(plugin.defaultBreakupPresetId).toBe(DEFAULT_BREAKUP_PRESET);
    expect(plugin.defaultImpactTransferFraction).toBe(DEFAULT_IMPACT_TRANSFER_FRACTION);
    expect(plugin.getBreakupPreset(DEFAULT_BREAKUP_PRESET)?.id).toBe(DEFAULT_BREAKUP_PRESET);
    expect(plugin.getBreakupPreset('no-such-preset')).toBeNull();
  });

  it('parses raw form values into breakup parameters', () => {
    const { params } = new Breakup().parseBreakupParams({ radialDv: '10', inTrackDv: '20', crossTrackDv: '30', count: '7', startNum: '91000' }, 90000);

    expect(params.breakupCount).toBe(7);
    expect(params.startNum).toBe(91000);
  });

  it('runs a breakup through the runner', () => {
    const run = vi.spyOn(runner, 'runBreakup').mockReturnValue({ createdIds: [1, 2], reenteredCount: 0, failedCount: 0, error: null });
    const plugin = new Breakup();
    const { params } = plugin.parseBreakupParams({ radialDv: '1', inTrackDv: '1', crossTrackDv: '1', count: '2', startNum: '90000' }, 90000);
    const sat = {} as Satellite;
    const epoch = new Date(0);

    expect(plugin.runBreakup(sat, params, epoch).createdIds).toEqual([1, 2]);
    expect(run).toHaveBeenCalledWith(sat, params, epoch, undefined, undefined);
  });
});
