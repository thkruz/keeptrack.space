/* eslint-disable dot-notation */
import { SolarBody } from '@app/engine/core/interfaces';
import { vi } from 'vitest';

const calls = vi.hoisted(() => ({ material: vi.fn(), meshOpts: vi.fn(), initVao: vi.fn() }));

describe('CelestialBody.init success path', () => {
  let Base: typeof import('../celestial-body').CelestialBody;
  let GlUtils: typeof import('@app/engine/rendering/gl-utils').GlUtils;
  let ServiceLocator: typeof import('@app/engine/core/service-locator').ServiceLocator;
  let EventBus: typeof import('@app/engine/events/event-bus').EventBus;
  let EventBusEvent: typeof import('@app/engine/events/event-bus-events').EventBusEvent;

  const makeBody = (bumpPath: string | null) => {
    class Body extends Base {
      readonly RADIUS = 1000;
      protected readonly NUM_HEIGHT_SEGS = 4;
      protected readonly NUM_WIDTH_SEGS = 4;
      getName(): SolarBody {
        return SolarBody.Mars;
      }
      getTexturePath(): string {
        return 'tex.jpg';
      }
      useHighestQualityTexture(): void {
        // not needed
      }
      protected getBumpTexturePath_(): string | null {
        return bumpPath;
      }
      protected createGeometry_() {
        return { initVao: calls.initVao } as never;
      }
    }

    return new Body();
  };

  beforeEach(async () => {
    vi.resetModules();
    calls.material.mockClear();
    calls.meshOpts.mockClear();
    calls.initVao.mockClear();
    vi.doMock('@app/engine/rendering/shader-material', () => ({
      ShaderMaterial: class {
        constructor(...args: unknown[]) {
          calls.material(...args);
        }
      },
    }));
    vi.doMock('@app/engine/rendering/mesh', () => ({
      Mesh: class {
        program = 'PROGRAM';
        geometry: unknown;
        constructor(_gl: unknown, geometry: unknown, _material: unknown, opts: unknown) {
          this.geometry = geometry;
          calls.meshOpts(opts);
        }
      },
    }));
    // Load order: the plugin chain must initialise before the engine modules, now that engine files no longer import SelectSatManager.
    await import('@app/plugins/select-sat-manager/select-sat-manager');
    await import('@app/engine/core/scene');
    ({ CelestialBody: Base } = await import('../celestial-body'));
    ({ GlUtils } = await import('@app/engine/rendering/gl-utils'));
    ({ ServiceLocator } = await import('@app/engine/core/service-locator'));
    ({ EventBus } = await import('@app/engine/events/event-bus'));
    ({ EventBusEvent } = await import('@app/engine/events/event-bus-events'));
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.doUnmock('@app/engine/rendering/shader-material');
    vi.doUnmock('@app/engine/rendering/mesh');
  });

  const flush = async () => {
    for (let i = 0; i < 4; i++) {
      await Promise.resolve();
    }
  };

  it('loads the colour texture, builds the mesh named after the body and marks the body loaded', async () => {
    const body = makeBody(null);
    const initTexture = vi.spyOn(GlUtils, 'initTexture').mockResolvedValue('TEX' as never);
    const gl = {} as WebGL2RenderingContext;

    await body.init(gl);

    expect(body['isLoaded_']).toBe(true);
    expect(body['gl_']).toBe(gl);
    expect(initTexture).toHaveBeenCalledTimes(1);
    expect(initTexture).toHaveBeenCalledWith(gl, 'tex.jpg');
    expect(calls.material.mock.calls[0][1].map).toBe('TEX');
    expect(calls.meshOpts.mock.calls[0][0]).toMatchObject({ name: SolarBody.Mars, precision: 'highp' });
    expect(calls.initVao).toHaveBeenCalledWith('PROGRAM');
  });

  it('defers relief until approach and starts only one request across draws', async () => {
    const body = makeBody('bump.jpg');
    const initTexture = vi.spyOn(GlUtils, 'initTexture').mockImplementation((async (_gl: unknown, path: string) => (path === 'bump.jpg' ? 'BUMP' : 'TEX')) as never);

    await body.init({} as WebGL2RenderingContext);
    let distance = 1e6;

    vi.spyOn(ServiceLocator, 'getMainCamera').mockReturnValue({ getDistFromEntity: () => distance } as never);
    body['drawWithThree_'] = () => true;
    body.draw([1, 0, 0]);
    expect(initTexture).toHaveBeenCalledTimes(1);
    distance = 2000;
    body.draw([1, 0, 0]);
    body.draw([1, 0, 0]);
    await flush();

    expect(initTexture).toHaveBeenCalledTimes(2);
    expect(body['bumpTexture_']).toBe('BUMP');
  });

  it('does not fetch a relief map for a body without one', async () => {
    const body = makeBody(null);
    const initTexture = vi.spyOn(GlUtils, 'initTexture').mockResolvedValue('TEX' as never);

    await body.init({} as WebGL2RenderingContext);
    await flush();

    expect(initTexture).toHaveBeenCalledTimes(1);
    expect(body['bumpTexture_']).toBeNull();
  });

  it('keeps the body loaded when only the relief map fails to load', async () => {
    const body = makeBody('bump.jpg');

    vi.spyOn(GlUtils, 'initTexture').mockImplementation((async (_gl: unknown, path: string) => {
      if (path === 'bump.jpg') {
        throw new Error('404');
      }

      return 'TEX';
    }) as never);

    await body.init({} as WebGL2RenderingContext);
    vi.spyOn(ServiceLocator, 'getMainCamera').mockReturnValue({ getDistFromEntity: () => 2000 } as never);
    body['drawWithThree_'] = () => true;
    body.draw([1, 0, 0]);
    await flush();
    body.draw([1, 0, 0]);
    expect(GlUtils.initTexture).toHaveBeenCalledTimes(2);

    expect(body['isLoaded_']).toBe(true);
    expect(body['bumpTexture_']).toBeNull();
  });

  it('hides the orbit path and garbage-marks the Earth-centred path when lines are cleared', async () => {
    const body = makeBody(null);
    let onCleared: () => void = () => undefined;

    vi.spyOn(GlUtils, 'initTexture').mockResolvedValue('TEX' as never);
    vi.spyOn(EventBus.getInstance(), 'on').mockImplementation(((evt: unknown, cb: () => void) => {
      if (evt === EventBusEvent.onLinesCleared) {
        onCleared = cb;
      }
    }) as never);
    const hide = vi.spyOn(body, 'hideFullOrbitPath').mockImplementation(() => undefined);

    await body.init({} as WebGL2RenderingContext);
    body.fullOrbitPathEarthCentered = { isGarbage: false } as never;
    onCleared();

    expect(hide).toHaveBeenCalledTimes(1);
    expect(body.fullOrbitPathEarthCentered?.isGarbage).toBe(true);

    body.fullOrbitPathEarthCentered = null;
    onCleared();

    expect(hide).toHaveBeenCalledTimes(2);
  });
});
