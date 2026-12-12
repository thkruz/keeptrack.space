import { ServiceLocator } from '@app/engine/core/service-locator';
import * as isThisNodeMod from '@app/engine/utils/isThisNode';
import { VideoDirectorPlugin } from '@app/plugins/video-director/video-director';
import { SPEED_CONFIGS } from '@app/plugins/video-director/video-director-core';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { vi } from 'vitest';

describe('VideoDirectorPlugin.syncFormFromSettings_ with no form rendered', () => {
  beforeEach(() => {
    setupStandardEnvironment();
    // getEl throws for a missing id under node; the browser returns null.
    vi.spyOn(isThisNodeMod, 'isThisNode').mockReturnValue(false);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('leaves settings untouched and still refreshes the rotate label', () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const plugin = new VideoDirectorPlugin() as any;
    const labelSpy = vi.spyOn(plugin, 'updateRotateButtonLabel_').mockImplementation(() => undefined);
    const before = (settingsManager as unknown as Record<string, number>)[SPEED_CONFIGS[0].flag];

    ServiceLocator.getMainCamera().state.isAutoRotate = true;
    plugin.syncFormFromSettings_();

    expect((settingsManager as unknown as Record<string, number>)[SPEED_CONFIGS[0].flag]).toBe(before);
    expect(labelSpy).toHaveBeenCalledWith(true);
  });
});
