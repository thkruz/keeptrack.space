/* eslint-disable dot-notation */
import { bindFreshEngineSettings } from '@test/environment/bind-engine-settings';
import { vi } from 'vitest';

const calls = vi.hoisted(() => ({ sphere: vi.fn(), material: vi.fn(), initVao: vi.fn() }));

describe('Sun.init', () => {
  let Sun: typeof import('../sun').Sun;
  let GlUtils: typeof import('@app/engine/rendering/gl-utils').GlUtils;
  let EventBus: typeof import('@app/engine/events/event-bus').EventBus;
  let EventBusEvent: typeof import('@app/engine/events/event-bus-events').EventBusEvent;

  beforeEach(async () => {
    vi.resetModules();
    calls.sphere.mockClear();
    calls.material.mockClear();
    calls.initVao.mockClear();
    vi.doMock('@app/engine/rendering/sphere-geometry', () => ({
      SphereGeometry: class {
        vao = 'VAO';
        constructor(...args: unknown[]) {
          calls.sphere(...args);
        }
      },
    }));
    vi.doMock('@app/engine/rendering/shader-material', () => ({
      ShaderMaterial: class {
        constructor(...args: unknown[]) {
          calls.material(...args);
        }
      },
    }));
    vi.doMock('@app/engine/rendering/mesh', () => ({
      Mesh: class {
        program = { use: vi.fn() };
        geometry = { initVao: calls.initVao };
      },
    }));
    // Load order: the plugin chain must initialise before the engine modules, now that engine files no longer import SelectSatManager.
    await import('@app/plugins/select-sat-manager/select-sat-manager');
    ({ Sun } = await import('../sun'));
    ({ GlUtils } = await import('@app/engine/rendering/gl-utils'));
    ({ EventBus } = await import('@app/engine/events/event-bus'));
    ({ EventBusEvent } = await import('@app/engine/events/event-bus-events'));
    await bindFreshEngineSettings();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.doUnmock('@app/engine/rendering/sphere-geometry');
    vi.doUnmock('@app/engine/rendering/shader-material');
    vi.doUnmock('@app/engine/rendering/mesh');
    settingsManager.isDrawSun = true;
  });

  it('builds the sphere, loads the texture for the chosen quality and marks the sun loaded', async () => {
    const sun = new Sun();
    const initTexture = vi.spyOn(GlUtils, 'initTexture').mockResolvedValue('TEX' as never);

    settingsManager.isDrawSun = true;
    settingsManager.sunTextureQuality = '2k' as never;
    await sun.init({} as WebGL2RenderingContext);

    expect(sun['isLoaded_']).toBe(true);
    expect(calls.sphere.mock.calls[0][1]).toMatchObject({ radius: 696340 });
    expect(initTexture.mock.calls[0][1]).toContain('textures/sun2k.jpg');
    expect(calls.material.mock.calls[0][1].map).toBe('TEX');
    expect(calls.initVao).toHaveBeenCalledWith(sun.mesh.program);
  });

  it('skips the texture fetch when the sun is not drawn', async () => {
    const sun = new Sun();
    const initTexture = vi.spyOn(GlUtils, 'initTexture');

    settingsManager.isDrawSun = false;
    await sun.init({} as WebGL2RenderingContext);

    expect(initTexture).not.toHaveBeenCalled();
    expect(calls.material.mock.calls[0][1].map).toBeNull();
  });

  it('refreshes the sun ECI whenever the static time offset changes', async () => {
    const sun = new Sun();
    let handler: () => void = () => undefined;

    vi.spyOn(GlUtils, 'initTexture').mockResolvedValue('TEX' as never);
    vi.spyOn(EventBus.getInstance(), 'on').mockImplementation(((evt: unknown, cb: () => void) => {
      if (evt === EventBusEvent.staticOffsetChange) {
        handler = cb;
      }
    }) as never);
    const updateEci = vi.spyOn(sun, 'updateEci').mockImplementation(() => undefined);

    await sun.init({} as WebGL2RenderingContext);
    handler();

    expect(updateEci).toHaveBeenCalledTimes(1);
  });
});
