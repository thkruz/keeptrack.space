import { hasScenarioCapability } from '@app/engine/plugins/core/plugin-capabilities';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { beforeEach, describe, expect, it } from 'vitest';
import { NewLaunch } from '../new-launch';

describe('NewLaunch scenario capability', () => {
  beforeEach(() => {
    setupStandardEnvironment();
  });

  it('is detected as scenario capable and owns the launches key', () => {
    const plugin = new NewLaunch();

    expect(hasScenarioCapability(plugin)).toBe(true);
    expect(plugin.scenarioKeys).toContain('launches');
  });

  it('captures nothing until a launch ran, then the last launch parameters', () => {
    const plugin = new NewLaunch();

    expect(plugin.captureScenario()).toEqual({});
    plugin.lastLaunchParams = { templateSccNum: '1', launchSiteKey: 'CC', launchDirection: 'N', tle1: 'a', tle2: 'b', name: 'X' };
    expect(plugin.captureScenario()).toEqual({ launches: [plugin.lastLaunchParams] });
  });

  it('restores without warnings or side effects (satellites return with the catalog)', () => {
    const warnings: string[] = [];

    new NewLaunch().restoreScenario({ launches: [] }, warnings);
    expect(warnings).toEqual([]);
  });
});
