import * as graphicsStartup from '@app/engine/rendering/graphics-startup';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MobileManager } from '../mobileManager';

describe('high resolution Earth plugins on phones', () => {
  const saved = settingsManager.plugins;

  beforeEach(() => {
    settingsManager.plugins = { TiledEarth: { enabled: true }, EarthAtmosphere: { enabled: true }, SantaTrackerPlugin: { enabled: true }, StarsPlugin: { enabled: true } } as never;
  });

  afterEach(() => {
    settingsManager.plugins = saved;
    vi.restoreAllMocks();
  });

  it.each([true, false])('keeps the Earth and cloud tile plugins only while the phone can use them (%s)', (isHighRes) => {
    vi.spyOn(graphicsStartup, 'startHighResEarth').mockReturnValue(isHighRes);
    // eslint-disable-next-line dot-notation
    MobileManager['disableDesktopPlugins_']();

    const plugins = settingsManager.plugins as Record<string, unknown>;

    expect(plugins.TiledEarth).toEqual(isHighRes ? { enabled: true } : false);
    expect(plugins.EarthAtmosphere).toEqual(isHighRes ? { enabled: true } : false);
    expect(plugins.SantaTrackerPlugin).toEqual({ enabled: true });
    expect(plugins.StarsPlugin).toBe(false);
  });
});
