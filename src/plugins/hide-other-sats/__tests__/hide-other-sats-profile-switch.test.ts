import { EventBus } from '@app/engine/events/event-bus';
import { applyAccountKey } from '@app/engine/persistence/account-key-appliers';
import { StorageKey } from '@app/engine/persistence/storage-key';
import { HideOtherSatellitesPlugin } from '@app/plugins/hide-other-sats/hide-other-sats';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

describe('HideOtherSatellitesPlugin applied across a profile switch', () => {
  beforeEach(() => {
    setupStandardEnvironment();
    settingsManager.colors = { ...settingsManager.colors, transparent: [...HideOtherSatellitesPlugin.DIM_COLOR] } as typeof settingsManager.colors;
    const plugin = new HideOtherSatellitesPlugin();

    vi.spyOn(plugin as never, 'recolor_').mockImplementation(() => undefined);
    plugin.addJs();
  });

  afterEach(() => {
    EventBus.getInstance().unregisterAllEvents();
    vi.restoreAllMocks();
  });

  it('hides other satellites for a profile that stores true, and shows them again for one that stores nothing', () => {
    const dimAlpha = settingsManager.colors.transparent[3];

    applyAccountKey(StorageKey.SETTINGS_HIDE_OTHER_SATS, 'true');
    expect(settingsManager.colors.transparent[3]).toBe(0);

    applyAccountKey(StorageKey.SETTINGS_HIDE_OTHER_SATS, null);
    expect(settingsManager.colors.transparent[3]).toBe(dimAlpha);
  });
});
