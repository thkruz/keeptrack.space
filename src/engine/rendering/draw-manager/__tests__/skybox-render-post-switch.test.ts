/* eslint-disable dot-notation */
import { ServiceLocator } from '@app/engine/core/service-locator';
import { StaticImages } from '@app/engine/rendering/three/static-images';
import { errorManagerInstance } from '@app/engine/utils/errorManager';
import { vi } from 'vitest';
import { PostProcessingManager } from '../post-processing';
import { MilkyWayTextureQuality, SkyBoxSphere } from '../skybox-sphere';

describe('PostProcessingManager.switchFrameBuffer', () => {
  const make = () => {
    const pp = new PostProcessingManager();

    pp['frameBufferInfos'] = {
      one: { frameBuffer: 'ONE' },
      two: { frameBuffer: 'TWO' },
    } as never;

    return pp;
  };

  it('makes buffer two current and buffer one secondary when starting from one', () => {
    const pp = make();

    pp.curBuffer = 'ONE' as never;
    pp.switchFrameBuffer();

    expect(pp.curBuffer).toBe('TWO');
    expect(pp.secBuffer).toBe('ONE');
  });

  it('makes buffer one current when starting from anything else, and ping-pongs back', () => {
    const pp = make();

    pp.curBuffer = null;
    pp.switchFrameBuffer();
    expect(pp.curBuffer).toBe('ONE');
    expect(pp.secBuffer).toBe('TWO');

    pp.switchFrameBuffer();
    expect(pp.curBuffer).toBe('TWO');
    expect(pp.secBuffer).toBe('ONE');
  });
});

describe('SkyBoxSphere', () => {
  const use = vi.fn();
  const makeGl = () => ({}) as WebGL2RenderingContext;
  let sky: SkyBoxSphere;
  let gl: ReturnType<typeof makeGl>;

  beforeEach(() => {
    gl = makeGl();
    sky = new SkyBoxSphere();
    sky['gl_'] = gl;
    sky['isLoaded_'] = true;
    sky['isTexturesReady_'] = true;
    sky['settings_'] = { isDrawMilkyWay: true } as never;
    sky.textureMilkyWay[MilkyWayTextureQuality.MEDIUM] = 'MW' as never;
    settingsManager.milkyWayTextureQuality = MilkyWayTextureQuality.MEDIUM;
    settingsManager.isDisableSkybox = false;
    vi.spyOn(ServiceLocator, 'getRenderer').mockReturnValue({ projectionCameraMatrix: 'PROJ', threeHost: { scenery: { add: use } } } as never);
    vi.spyOn(ServiceLocator, 'getMainCamera').mockReturnValue({ getCamPos: () => [1, 2, 3] } as never);
    use.mockClear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    settingsManager.isDisableSkybox = false;
  });

  describe('render', () => {
    it.each([
      ['not loaded', () => (sky['isLoaded_'] = false)],
      ['textures not ready', () => (sky['isTexturesReady_'] = false)],
      ['skybox disabled in settings', () => (settingsManager.isDisableSkybox = true)],
      ['milky way off', () => (sky['settings_'] = { isDrawMilkyWay: false } as never)],
    ])('draws nothing when %s', (_name, arrange) => {
      arrange();
      sky.render();

      expect(use).not.toHaveBeenCalled();
    });

    it('submits the panorama with the camera offset and zero longitude at the image center', () => {
      sky.render('FB' as never);
      expect(use).toHaveBeenCalledTimes(1);
      const part = use.mock.calls[0][0];
      expect(part).toMatchObject({ kind: 'sky', offset: [1, 2, 3], pictures: { map: { source: 'MW' } } });
      expect(Array.from(part.shape.vertices.slice(8 * 17 * 8 + 6, 8 * 17 * 8 + 8))).toEqual([0.5, 0.5]);
    });
  });

  describe('background hook', () => {
    afterEach(() => {
      SkyBoxSphere.backgroundHook = null;
    });

    it('draws in place of the picture, on the same target', () => {
      const draw = vi.fn(() => true);

      SkyBoxSphere.backgroundHook = { hasDetailFor: () => true, draw };
      sky.render('FB' as never);

      expect(draw).toHaveBeenCalledWith({ gl, projectionCameraMatrix: 'PROJ', framebuffer: 'FB', isSecondaryPass: false });
      expect(use).not.toHaveBeenCalled();
    });

    it('leaves the background to the picture when it does not draw', () => {
      SkyBoxSphere.backgroundHook = { hasDetailFor: () => true, draw: () => false };
      sky.render();

      expect(use).toHaveBeenCalledTimes(1);
    });

    it('draws without the picture, which may have failed to load', () => {
      const draw = vi.fn(() => true);

      SkyBoxSphere.backgroundHook = { hasDetailFor: () => true, draw };
      sky['isTexturesReady_'] = false;
      sky.render();

      expect(draw).toHaveBeenCalledTimes(1);
    });

    it('leaves the picture that is loaded in place when the hook goes away', () => {
      settingsManager.milkyWayTextureQuality = MilkyWayTextureQuality.ULTRA;
      sky['textureMilkyWay'] = { [MilkyWayTextureQuality.MEDIUM]: 'TEX_4K' } as never;

      expect(sky['loadedPicture_']()).toBe(MilkyWayTextureQuality.MEDIUM);
    });

    it('uses no loaded picture when the picture is turned off', () => {
      settingsManager.milkyWayTextureQuality = MilkyWayTextureQuality.OFF;
      sky['textureMilkyWay'] = { [MilkyWayTextureQuality.MEDIUM]: 'TEX_4K' } as never;

      expect(sky['loadedPicture_']()).toBe(MilkyWayTextureQuality.OFF);
    });

    it('is not asked while the Milky Way is off', () => {
      const draw = vi.fn(() => true);

      SkyBoxSphere.backgroundHook = { hasDetailFor: () => true, draw };
      sky['settings_'] = { isDrawMilkyWay: false } as never;
      sky.render();

      expect(draw).not.toHaveBeenCalled();
    });

    it('replaces only the largest pictures', () => {
      expect(SkyBoxSphere.pictureQuality(MilkyWayTextureQuality.ULTRA)).toBe(MilkyWayTextureQuality.ULTRA);
      SkyBoxSphere.backgroundHook = { hasDetailFor: () => true, draw: () => false };
      expect(SkyBoxSphere.pictureQuality(MilkyWayTextureQuality.ULTRA)).toBe(MilkyWayTextureQuality.MEDIUM);
      expect(SkyBoxSphere.pictureQuality(MilkyWayTextureQuality.LOW)).toBe(MilkyWayTextureQuality.LOW);
      expect(SkyBoxSphere.pictureQuality(MilkyWayTextureQuality.OFF)).toBe(MilkyWayTextureQuality.OFF);
    });
  });

  describe('getSrc_', () => {
    it('builds the texture path from the install directory, base and resolution', () => {
      settingsManager.installDirectory = '/app/';

      expect(sky['getSrc_']('skybox', '8k')).toBe('/app/textures/skybox8k.jpg');
      expect(sky['getSrc_']('skybox', undefined, 'png')).toBe(`/app/textures/skybox${sky.DEFAULT_RESOLUTION}.png`);
    });

    it('throws without an install directory', () => {
      const saved = settingsManager.installDirectory;

      settingsManager.installDirectory = '' as never;

      expect(() => sky['getSrc_']('skybox', '4k')).toThrow('installDirectory is undefined');
      settingsManager.installDirectory = saved;
    });
  });

  describe('initTextures_', () => {
    const flush = async () => {
      for (let i = 0; i < 4; i++) {
        await Promise.resolve();
      }
    };

    beforeEach(() => {
      settingsManager.installDirectory = '/app/';
    });

    it('loads the milky way texture for the chosen quality and marks textures ready', async () => {
      const init = vi.spyOn(StaticImages, 'load').mockResolvedValue('TEX' as never);

      sky['isTexturesReady_'] = false;
      sky['settings_'] = { isDrawMilkyWay: true, isGraySkybox: false, milkyWayTextureQuality: MilkyWayTextureQuality.HIGH } as never;
      sky.textureMilkyWay[MilkyWayTextureQuality.HIGH] = null as never;
      sky['initTextures_']();
      await flush();

      expect(init).toHaveBeenCalledTimes(1);
      expect(init.mock.calls[0][1]).toBe('/app/textures/skybox8k.jpg');
      expect(sky.textureMilkyWay[MilkyWayTextureQuality.HIGH]).toBe('TEX');
      expect(sky['isTexturesReady_']).toBe(true);
    });

    it('defaults the quality, and does not refetch a texture it already has', () => {
      const init = vi.spyOn(StaticImages, 'load').mockResolvedValue('TEX' as never);
      const settings = { isDrawMilkyWay: true, isGraySkybox: false } as { milkyWayTextureQuality?: MilkyWayTextureQuality };

      sky['settings_'] = settings as never;
      sky['initTextures_']();

      expect(settings.milkyWayTextureQuality).toBe(sky.DEFAULT_RESOLUTION);
      expect(init).not.toHaveBeenCalled();
    });

    it('does not load the milky way when it is off', () => {
      const init = vi.spyOn(StaticImages, 'load').mockResolvedValue('TEX' as never);

      sky['settings_'] = { isDrawMilkyWay: true, isGraySkybox: false, milkyWayTextureQuality: MilkyWayTextureQuality.OFF } as never;
      sky['initTextures_']();

      expect(init).not.toHaveBeenCalled();
    });

    it('loads the gray skybox once', async () => {
      const init = vi.spyOn(StaticImages, 'load').mockResolvedValue('GRAY' as never);

      sky['isTexturesReady_'] = false;
      sky['settings_'] = { isDrawMilkyWay: false, isGraySkybox: true, installDirectory: '/app/' } as never;
      sky['initTextures_']();
      await flush();
      sky['initTextures_']();

      expect(init).toHaveBeenCalledTimes(1);
      expect(init.mock.calls[0][1]).toBe('/app/textures/skybox1k-gray.jpg');
      expect(sky['textureGraySkybox_']).toBe('GRAY');
      expect(sky['isTexturesReady_']).toBe(true);
    });

    it('warns instead of throwing when a texture fails to load', async () => {
      const warn = vi.spyOn(errorManagerInstance, 'warn').mockImplementation(() => undefined);

      vi.spyOn(StaticImages, 'load').mockRejectedValue(new Error('net'));
      sky['isTexturesReady_'] = false;
      sky['settings_'] = { isDrawMilkyWay: false, isGraySkybox: true, installDirectory: '/app/' } as never;
      sky['initTextures_']();
      await flush();

      expect(warn).toHaveBeenCalledTimes(1);
      expect(sky['isTexturesReady_']).toBe(false);
    });
  });
});
