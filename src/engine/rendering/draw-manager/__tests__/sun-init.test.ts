/* eslint-disable dot-notation */
import { graphicsFor } from '@app/engine/rendering/graphics-device';
import { bindFreshEngineSettings } from '@test/environment/bind-engine-settings';
import { vi } from 'vitest';

describe('Sun.init', () => {
  let Sun: typeof import('../sun').Sun;
  let StaticImages: typeof import('@app/engine/rendering/three/static-images').StaticImages;
  let EventBus: typeof import('@app/engine/events/event-bus').EventBus;
  let EventBusEvent: typeof import('@app/engine/events/event-bus-events').EventBusEvent;

  beforeEach(async () => {
    vi.resetModules();
    // Load order: the plugin chain must initialise before the engine modules, now that engine files no longer import SelectSatManager.
    await import('@app/plugins/select-sat-manager/select-sat-manager');
    ({ Sun } = await import('../sun'));
    ({ StaticImages } = await import('@app/engine/rendering/three/static-images'));
    ({ EventBus } = await import('@app/engine/events/event-bus'));
    ({ EventBusEvent } = await import('@app/engine/events/event-bus-events'));
    await bindFreshEngineSettings();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    settingsManager.isDrawSun = true;
  });

  it('builds the sphere, loads the texture for the chosen quality and marks the sun loaded', async () => {
    const sun = new Sun();
    const initTexture = vi.spyOn(StaticImages, 'load').mockResolvedValue('TEX' as never);

    settingsManager.isDrawSun = true;
    settingsManager.sunTextureQuality = '2k' as never;
    await sun.init(graphicsFor({} as WebGL2RenderingContext));

    expect(sun['isLoaded_']).toBe(true);
    expect(sun['shape_'].vertices[16 * 33 * 8]).toBe(696340);
    expect(initTexture.mock.calls[0][1]).toContain('textures/sun2k.jpg');
    expect(sun['picture_']).toBe('TEX');
    expect(sun).not.toHaveProperty('mesh');
  });

  it('defers the texture until the Sun is enabled and starts just one fetch', async () => {
    const sun = new Sun();
    const initTexture = vi.spyOn(StaticImages, 'load').mockResolvedValue('DEFERRED' as never);

    settingsManager.isDrawSun = false;
    await sun.init(graphicsFor({} as WebGL2RenderingContext));

    expect(initTexture).not.toHaveBeenCalled();
    expect(sun['picture_']).toBeNull();
    settingsManager.isDrawSun = true;
    expect(sun.surface([0, 0, 1])).toBeNull();
    expect(sun.surface([0, 0, 1])).toBeNull();
    await Promise.resolve();
    await Promise.resolve();
    expect(initTexture).toHaveBeenCalledOnce();
    expect(sun['picture_']).toBe('DEFERRED');
  });

  it('refreshes the sun ECI whenever the static time offset changes', async () => {
    const sun = new Sun();
    let handler: () => void = () => undefined;

    vi.spyOn(StaticImages, 'load').mockResolvedValue('TEX' as never);
    vi.spyOn(EventBus.getInstance(), 'on').mockImplementation(((evt: unknown, cb: () => void) => {
      if (evt === EventBusEvent.staticOffsetChange) {
        handler = cb;
      }
    }) as never);
    const updateEci = vi.spyOn(sun, 'updateEci').mockImplementation(() => undefined);

    await sun.init(graphicsFor({} as WebGL2RenderingContext));
    handler();

    expect(updateEci).toHaveBeenCalledTimes(1);
  });
});
