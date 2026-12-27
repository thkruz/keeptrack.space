/* eslint-disable dot-notation */
import { ServiceLocator } from '@app/engine/core/service-locator';
import { GlUtils } from '@app/engine/rendering/gl-utils';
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
  const makeGl = () =>
    ({
      FRAMEBUFFER: 1,
      ONE_MINUS_SRC_COLOR: 2,
      BLEND: 3,
      DEPTH_TEST: 4,
      TRIANGLES: 5,
      UNSIGNED_SHORT: 6,
      SRC_ALPHA: 7,
      ONE_MINUS_SRC_ALPHA: 8,
      TEXTURE0: 9,
      TEXTURE_2D: 10,
      bindFramebuffer: vi.fn(),
      uniformMatrix3fv: vi.fn(),
      uniformMatrix4fv: vi.fn(),
      uniform3fv: vi.fn(),
      uniform1i: vi.fn(),
      uniform1f: vi.fn(),
      activeTexture: vi.fn(),
      bindTexture: vi.fn(),
      bindVertexArray: vi.fn(),
      blendFunc: vi.fn(),
      enable: vi.fn(),
      disable: vi.fn(),
      drawElements: vi.fn(),
    }) as unknown as WebGL2RenderingContext & Record<string, ReturnType<typeof vi.fn>>;

  const use = vi.fn();
  let sky: SkyBoxSphere;
  let gl: ReturnType<typeof makeGl>;

  beforeEach(() => {
    gl = makeGl();
    sky = new SkyBoxSphere();
    sky['gl_'] = gl;
    sky['isLoaded_'] = true;
    sky['isTexturesReady_'] = true;
    sky['settings_'] = { isDrawMilkyWay: true } as never;
    sky.mesh = {
      program: { use },
      material: { uniforms: { normalMatrix: 'NM', modelViewMatrix: 'MV', projectionMatrix: 'PM', worldOffset: 'WO', u_texMilkyWay: 'TEX', u_fMilkyWay: 'FM' } },
      geometry: { vao: 'VAO', indexLength: 24 },
    } as never;
    sky.textureMilkyWay[MilkyWayTextureQuality.MEDIUM] = 'MW' as never;
    settingsManager.milkyWayTextureQuality = MilkyWayTextureQuality.MEDIUM;
    settingsManager.isDisableSkybox = false;
    vi.spyOn(ServiceLocator, 'getRenderer').mockReturnValue({ projectionCameraMatrix: 'PROJ' } as never);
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
      expect(gl.drawElements).not.toHaveBeenCalled();
    });

    it('draws the sphere additively with depth testing off, then restores state', () => {
      sky.render();

      expect(use).toHaveBeenCalledTimes(1);
      expect(gl.bindFramebuffer).not.toHaveBeenCalled();
      expect(gl.blendFunc).toHaveBeenNthCalledWith(1, 2, 2);
      expect(gl.disable).toHaveBeenNthCalledWith(1, 4);
      expect(gl.drawElements).toHaveBeenCalledWith(5, 24, 6, 0);
      expect(gl.enable).toHaveBeenLastCalledWith(4);
      expect(gl.disable).toHaveBeenLastCalledWith(3);
      expect(gl.blendFunc).toHaveBeenLastCalledWith(7, 8);
      expect(gl.bindVertexArray).toHaveBeenLastCalledWith(null);
    });

    it('binds the target framebuffer when given and uploads the milky way texture and camera offset', () => {
      sky.render('FB' as never);

      expect(gl.bindFramebuffer).toHaveBeenCalledWith(1, 'FB');
      expect(gl.uniformMatrix4fv).toHaveBeenCalledWith('PM', false, 'PROJ');
      expect(gl.uniform3fv).toHaveBeenCalledWith('WO', [1, 2, 3]);
      expect(gl.bindTexture).toHaveBeenCalledWith(10, 'MW');
      expect(gl.uniform1f).toHaveBeenCalledWith('FM', 2);
    });
  });

  it('is not turned: the picture has right ascension 0h in the middle, as the sphere does on its x axis', () => {
    sky.update();

    expect([...sky['mvMatrix_']]).toEqual([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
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
      expect(gl.drawElements).not.toHaveBeenCalled();
    });

    it('leaves the background to the picture when it does not draw', () => {
      SkyBoxSphere.backgroundHook = { hasDetailFor: () => true, draw: () => false };
      sky.render();

      expect(gl.drawElements).toHaveBeenCalledTimes(1);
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
      const init = vi.spyOn(GlUtils, 'initTexture').mockResolvedValue('TEX' as never);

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
      const init = vi.spyOn(GlUtils, 'initTexture').mockResolvedValue('TEX' as never);
      const settings = { isDrawMilkyWay: true, isGraySkybox: false } as { milkyWayTextureQuality?: MilkyWayTextureQuality };

      sky['settings_'] = settings as never;
      sky['initTextures_']();

      expect(settings.milkyWayTextureQuality).toBe(sky.DEFAULT_RESOLUTION);
      expect(init).not.toHaveBeenCalled();
    });

    it('does not load the milky way when it is off', () => {
      const init = vi.spyOn(GlUtils, 'initTexture').mockResolvedValue('TEX' as never);

      sky['settings_'] = { isDrawMilkyWay: true, isGraySkybox: false, milkyWayTextureQuality: MilkyWayTextureQuality.OFF } as never;
      sky['initTextures_']();

      expect(init).not.toHaveBeenCalled();
    });

    it('loads the gray skybox once', async () => {
      const init = vi.spyOn(GlUtils, 'initTexture').mockResolvedValue('GRAY' as never);

      sky['isTexturesReady_'] = false;
      sky['settings_'] = { isDrawMilkyWay: false, isGraySkybox: true, installDirectory: '/app/' } as never;
      sky['initTextures_']();
      await flush();
      sky['initTextures_']();

      expect(init).toHaveBeenCalledTimes(1);
      expect(init.mock.calls[0][1]).toBe('/app/textures/skybox1k-gray.jpg');
      expect(sky['textureGraySkybox_']).toBe('GRAY');
      expect(sky['isReadyGraySkybox_']).toBe(true);
      expect(sky['isTexturesReady_']).toBe(true);
    });

    it('warns instead of throwing when a texture fails to load', async () => {
      const warn = vi.spyOn(errorManagerInstance, 'warn').mockImplementation(() => undefined);

      vi.spyOn(GlUtils, 'initTexture').mockRejectedValue(new Error('net'));
      sky['isTexturesReady_'] = false;
      sky['settings_'] = { isDrawMilkyWay: false, isGraySkybox: true, installDirectory: '/app/' } as never;
      sky['initTextures_']();
      await flush();

      expect(warn).toHaveBeenCalledTimes(1);
      expect(sky['isTexturesReady_']).toBe(false);
    });
  });
});
