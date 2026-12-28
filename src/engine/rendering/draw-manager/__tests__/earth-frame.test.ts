/* eslint-disable dot-notation */

import { FocusTarget } from '@app/engine/core/focus-target';
import { SolarBody } from '@app/engine/core/interfaces';
import { Scene } from '@app/engine/core/scene';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { EventBus } from '@app/engine/events/event-bus';
import { EventBusEvent } from '@app/engine/events/event-bus-events';
import { Earth, type EarthAtmosphereRenderHook, type EarthCloudLayerContext, type EarthCloudLayerHook } from '@app/engine/rendering/draw-manager/earth';
import {
  EarthBumpTextureQuality,
  EarthCloudTextureQuality,
  EarthDayTextureQuality,
  EarthNightTextureQuality,
  EarthSpecTextureQuality,
} from '@app/engine/rendering/draw-manager/earth-quality-enums';
import { NIGHT_AS_DAY_SUN_COSINE } from '@app/engine/rendering/draw-manager/night-as-day';
import { GlUtils } from '@app/engine/rendering/gl-utils';
import { GraphicsStartup } from '@app/engine/rendering/graphics-startup';
import type { SceneryPart } from '@app/engine/rendering/three/scenery-types';
import { WGS84_A_KM, WGS84_B_KM } from '@app/engine/utils/constants';
import { errorManagerInstance } from '@app/engine/utils/errorManager';
import { mat3, mat4 } from 'gl-matrix';
import { vi } from 'vitest';

type Call = [string, ...unknown[]];

/** A GL stub that records every method call; upper-case properties read back as their own name. */
const recordingGl = () => {
  const calls: Call[] = [];
  const gl = new Proxy({} as Record<string, unknown>, {
    get: (target, prop) => {
      if (typeof prop !== 'string') {
        return undefined;
      }
      if (prop in target) {
        return target[prop];
      }
      if (/^[A-Z0-9_]+$/u.test(prop)) {
        return prop;
      }

      return (...args: unknown[]) => {
        calls.push([prop, ...args]);

        return prop === 'createVertexArray' ? 'NEWVAO' : undefined;
      };
    },
    set: (target, prop, value) => {
      target[prop as string] = value;

      return true;
    },
  });

  return { gl: gl as unknown as WebGL2RenderingContext, calls };
};

const named = (calls: Call[], name: string) => calls.filter((c) => c[0] === name);

describe('Earth.update', () => {
  let earth: Earth;
  let gmst: number;
  const localMv = mat4.fromTranslation(mat4.create(), [1, 2, 3]);
  let camera: { getCamPosEarthCentered: () => number[]; cameraType: unknown };

  beforeEach(() => {
    earth = new Earth();
    gmst = 0.5;
    earth.surfaceMesh = { geometry: { localMvMatrix: localMv } } as never;
    camera = { getCamPosEarthCentered: () => [WGS84_A_KM + 1000, 0, 0], cameraType: 0 };
    vi.spyOn(ServiceLocator, 'getTimeManager').mockImplementation(() => ({ gmst, simulationTimeObj: new Date(Date.UTC(2025, 5, 21, 12)) }) as never);
    vi.spyOn(ServiceLocator, 'getMainCamera').mockImplementation(() => camera as never);
    vi.spyOn(Scene, 'getInstance').mockReturnValue({ worldShift: [10, 20, 30], isCenteredOn: (body: string) => settingsManager.centerBody === body } as never);
    FocusTarget.getInstance().reset();
    settingsManager.centerBody = SolarBody.Earth;
    settingsManager.cloudEvolutionStrength = 0;
    settingsManager.cloudMaxOpacity = 1;
  });

  afterEach(() => {
    vi.restoreAllMocks();
    FocusTarget.getInstance().reset();
    settingsManager.centerBody = SolarBody.Earth;
    settingsManager.cloudEvolutionStrength = 0;
  });

  it('sets a unit light direction toward the sun', () => {
    earth.update();
    const [x, y, z] = earth.lightDirection;

    expect(Math.hypot(x, y, z)).toBeCloseTo(1, 9);
    // Near the June solstice the sun is far north of the equator in ECI.
    expect(z).toBeGreaterThan(0.3);
  });

  it('points at the Sun in the axes of the scene: on its equator at the equinox', () => {
    // The equinox of March 2027 is on the 20th at 20:25 UTC. There, the Sun crosses the x axis of the date, and not that of J2000.
    vi.mocked(ServiceLocator.getTimeManager).mockImplementation(() => ({ gmst, simulationTimeObj: new Date(Date.UTC(2027, 2, 20, 20, 25)) }) as never);
    earth.update();
    const [x, y, z] = earth.lightDirection;

    expect(x).toBeGreaterThan(0.99);
    expect(Math.abs(y)).toBeLessThan(2e-4);
    expect(Math.abs(z)).toBeLessThan(2e-4);
  });

  it('rotates the local model matrix by gmst and builds the normal matrix, without a world shift for an unselected Earth view', () => {
    earth.update();
    const expected = mat4.rotateZ(mat4.create(), mat4.copy(mat4.create(), localMv), gmst);

    expect(Array.from(earth['modelViewMatrix_'])).toEqual(Array.from(expected));
    expect(Array.from(earth['normalMatrix_'])).toEqual(Array.from(mat3.normalFromMat4(mat3.create(), expected)));
  });

  it('applies the world shift when the centre body is not Earth', () => {
    settingsManager.centerBody = SolarBody.Mars;
    earth.update();
    const expected = mat4.translate(mat4.create(), localMv, [10, 20, 30]);

    mat4.rotateZ(expected, expected, gmst);
    expect(Array.from(earth['modelViewMatrix_'])).toEqual(Array.from(expected));
  });

  it('applies the world shift when a satellite is selected', () => {
    FocusTarget.getInstance().setPrimaryId(25544);
    earth.update();
    const expected = mat4.translate(mat4.create(), localMv, [10, 20, 30]);

    mat4.rotateZ(expected, expected, gmst);
    expect(Array.from(earth['modelViewMatrix_'])).toEqual(Array.from(expected));
  });

  it('applies the world shift in a plain Earth view when the camera brings its own origin', () => {
    Object.assign(camera, { worldShiftOverride: [10, 20, 30] });
    earth.update();
    expect(earth['modelViewMatrix_'][12]).toBeCloseTo(11, 9);
    expect(earth['modelViewMatrix_'][13]).toBeCloseTo(22, 9);
    expect(earth['modelViewMatrix_'][14]).toBeCloseTo(33, 9);
  });

  it('does not shift when the selected satellite id is the none marker', () => {
    FocusTarget.getInstance().setPrimaryId(-1);
    earth.update();
    expect(earth['modelViewMatrix_'][12]).toBeCloseTo(1, 9);
  });

  it('does not shift for a numeric -1 focus id (the old check compared a number with the string -1 and always shifted)', () => {
    FocusTarget.getInstance().setPrimaryId(-1);
    earth.update();
    expect(earth['modelViewMatrix_'][12]).toBeCloseTo(1, 9);
  });

  it('draws the full orbit path only for a non-Earth, non-Moon centre body with the path on', () => {
    const draw = vi.spyOn(earth, 'drawFullOrbitPath').mockImplementation(() => undefined);

    earth.isDrawOrbitPath = true;
    settingsManager.centerBody = SolarBody.Mars;
    earth.update();
    expect(draw).toHaveBeenCalledTimes(1);

    settingsManager.centerBody = SolarBody.Moon;
    earth.update();
    settingsManager.centerBody = SolarBody.Earth;
    earth.update();
    earth.isDrawOrbitPath = false;
    settingsManager.centerBody = SolarBody.Mars;
    earth.update();
    expect(draw).toHaveBeenCalledTimes(1);
  });

  it('pulses the aurora glow upward and reverses direction at both ends', () => {
    earth.update();
    expect(earth['glowNumber_']).toBeCloseTo(0.0025, 9);
    expect(earth['glowDirection_']).toBe(1);

    earth['glowNumber_'] = 1.0001;
    earth.update();
    expect(earth['glowDirection_']).toBe(-1);

    earth['glowNumber_'] = 0.001;
    earth['glowDirection_'] = -1;
    earth.update();
    expect(earth['glowNumber_']).toBeLessThan(0);
    expect(earth['glowDirection_']).toBe(1);
  });

  it('derives cloud time, position, opacity and political fade from the simulation time and camera', () => {
    const nowMs = Date.UTC(2025, 5, 21, 12);
    const period = 5 * 24 * 60 * 60 * 1000;

    earth.update();

    expect(earth.cloudTimeDays_).toBe(nowMs / 86400000);
    expect(earth.cloudPosition_).toBeCloseTo((nowMs % period) / period, 12);
    expect(earth.cloudOpacity_).toBeGreaterThanOrEqual(0);
    expect(earth.cloudOpacity_).toBeLessThanOrEqual(1);
    expect(earth.politicalFade_).toBeGreaterThanOrEqual(0);
    expect(earth.politicalFade_).toBeLessThanOrEqual(1);
  });

  it('hides the clouds from a low Earth-locked camera unless the altitude fade is off', () => {
    camera.getCamPosEarthCentered = () => [WGS84_A_KM + 500, 0, 0];
    settingsManager.cloudMaxOpacity = 0.8;
    earth.update();
    expect(earth.cloudOpacity_).toBe(0);

    earth.isCloudAltitudeFade = false;
    earth.update();
    expect(earth.cloudOpacity_).toBe(0.8);

    earth.isCloudAltitudeFade = true;
    earth.update();
    expect(earth.cloudOpacity_).toBe(0);
  });

  it('pins the cloud position to 0 while cloud evolution is on', () => {
    settingsManager.cloudEvolutionStrength = 0.5;
    earth.update();
    expect(earth.cloudPosition_).toBe(0);
  });
});

describe('Earth cloud layer', () => {
  let earth: Earth;
  const texture = { id: 'cloud-tex' } as unknown as WebGLTexture;
  let hook: EarthCloudLayerHook & { draw: ReturnType<typeof vi.fn>; isActive: ReturnType<typeof vi.fn> };

  beforeEach(() => {
    earth = new Earth();
    hook = { isActive: vi.fn(() => true), draw: vi.fn() };
    earth.cloudLayerHook = hook;
    settingsManager.isDrawCloudsMap = true;
    settingsManager.earthCloudTextureQuality = EarthCloudTextureQuality.MEDIUM;
    earth.textureClouds[EarthCloudTextureQuality.MEDIUM] = texture;
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('activeCloudLayerTexture_ returns the texture when everything is on', () => {
    expect(earth['activeCloudLayerTexture_']()).toBe(texture);
    expect(earth.isCloudLayerReplacingPaintedClouds()).toBe(true);
  });

  it('keeps the painted clouds while the hook is active but not ready, however often it is asked', () => {
    earth.cloudLayerHook = { ...hook, isReady: () => false };
    for (let i = 0; i < 3; i++) {
      expect(earth.isCloudLayerReplacingPaintedClouds()).toBe(false);
    }
    expect(earth['activeCloudLayerTexture_']()).toBe(texture);
  });

  it('activeCloudLayerTexture_ is null without a hook, after a failure, with clouds or ambient lighting off, with no texture, or with an idle hook', () => {
    earth.cloudLayerHook = null;
    expect(earth['activeCloudLayerTexture_']()).toBeNull();
    earth.cloudLayerHook = hook;

    earth['cloudLayerFailed_'] = true;
    expect(earth['activeCloudLayerTexture_']()).toBeNull();
    earth['cloudLayerFailed_'] = false;

    settingsManager.isDrawCloudsMap = false;
    expect(earth['activeCloudLayerTexture_']()).toBeNull();
    settingsManager.isDrawCloudsMap = true;

    settingsManager.isEarthAmbientLighting = false;
    expect(earth['activeCloudLayerTexture_']()).toBeNull();
    expect(earth.isCloudLayerReplacingPaintedClouds()).toBe(false);
    settingsManager.isEarthAmbientLighting = true;

    earth.textureClouds[EarthCloudTextureQuality.MEDIUM] = null as never;
    expect(earth['activeCloudLayerTexture_']()).toBeNull();
    earth.textureClouds[EarthCloudTextureQuality.MEDIUM] = texture;

    hook.isActive.mockReturnValue(false);
    expect(earth['activeCloudLayerTexture_']()).toBeNull();
    expect(earth.isCloudLayerReplacingPaintedClouds()).toBe(false);
  });

  describe('drawCloudLayer_', () => {
    const view = mat4.lookAt(mat4.create(), [7000, 0, 0], [0, 0, 0], [0, 0, 1]);
    const projection = new Float32Array(16).fill(2);
    let rec: ReturnType<typeof recordingGl>;

    beforeEach(() => {
      rec = recordingGl();
      earth['modelViewMatrix_'] = mat4.create();
      earth.lightDirection = [0, 1, 0];
      earth.cloudPosition_ = 0.25;
      earth.cloudTimeDays_ = 7;
      earth.cloudOpacity_ = 0.6;
      earth.politicalFade_ = 0.4;
      earth.isHdrSceneTarget = true;
      settingsManager.cloudEvolutionStrength = 0.3;
      settingsManager.isDrawPoliticalMap = false;
      vi.spyOn(ServiceLocator, 'getMainCamera').mockReturnValue({ matrixWorldInverse: view, getCamPosEarthCentered: () => [WGS84_A_KM + 500, 0, 0] } as never);
      vi.spyOn(ServiceLocator, 'getRenderer').mockReturnValue({ projectionCameraMatrix: projection } as never);
    });

    afterEach(() => {
      settingsManager.cloudEvolutionStrength = 0;
    });

    it('does nothing when no layer is active', () => {
      hook.isActive.mockReturnValue(false);
      earth['drawCloudLayer_'](rec.gl, null);
      expect(hook.draw).not.toHaveBeenCalled();
      expect(rec.calls).toHaveLength(0);
    });

    it('hands the hook the frame state and restores GL state afterwards', () => {
      const target = {} as WebGLFramebuffer;

      earth['drawCloudLayer_'](rec.gl, target);

      const ctx = hook.draw.mock.calls[0][0] as EarthCloudLayerContext;

      expect(ctx).toMatchObject({
        gl: rec.gl,
        targetFramebuffer: target,
        projectionMatrix: projection,
        lightDirection: [0, 1, 0],
        cloudTexture: texture,
        cloudPosition: 0.25,
        cloudTimeDays: 7,
        cloudEvolutionStrength: 0.3,
        cloudOpacity: 0.6,
        politicalTexture: null,
        politicalFade: 0.4,
        isHdrTarget: true,
      });
      expect(ctx.cameraAltitudeKm).toBeCloseTo(500, 6);
      expect(ctx.cameraPosition[0]).toBeCloseTo(7000, 3);
      expect(named(rec.calls, 'bindVertexArray')).toEqual([['bindVertexArray', null]]);
      expect(named(rec.calls, 'disable')).toEqual([['disable', 'BLEND']]);
      expect(named(rec.calls, 'depthMask')).toEqual([['depthMask', true]]);
      expect(named(rec.calls, 'activeTexture')).toEqual([['activeTexture', 'TEXTURE0']]);
    });

    it('turns the layer off for good and warns when the hook throws, still restoring GL state', () => {
      const warn = vi.spyOn(errorManagerInstance, 'warn').mockImplementation(() => undefined);

      hook.draw.mockImplementation(() => {
        throw new Error('boom');
      });

      earth['drawCloudLayer_'](rec.gl, null);

      expect(earth['cloudLayerFailed_']).toBe(true);
      expect(warn).toHaveBeenCalledTimes(1);
      expect(named(rec.calls, 'depthMask')).toEqual([['depthMask', true]]);
      expect(earth.isCloudLayerReplacingPaintedClouds()).toBe(false);
      earth['drawCloudLayer_'](rec.gl, null);
      expect(hook.draw).toHaveBeenCalledTimes(1);
    });
  });
});

describe('Earth aurora hook', () => {
  let earth: Earth;
  let rec: ReturnType<typeof recordingGl>;
  let hook: { isActive: ReturnType<typeof vi.fn>; draw: ReturnType<typeof vi.fn> };
  let shell: { program: { use: ReturnType<typeof vi.fn> } };
  const target = {} as WebGLFramebuffer;
  const projection = new Float32Array(16).fill(2);

  beforeEach(() => {
    earth = new Earth();
    rec = recordingGl();
    hook = { isActive: vi.fn(() => true), draw: vi.fn() };
    // The shell's first call; stopping there is enough to know that it was reached.
    shell = {
      program: {
        use: vi.fn(() => {
          throw new Error('shell');
        }),
      },
    };
    earth['gl_'] = rec.gl;
    earth['modelViewMatrix_'] = mat4.create();
    earth.lightDirection = [0, 1, 0];
    earth.auroraMesh = shell as never;
    earth.auroraHook = hook as never;
    settingsManager.isDrawAurora = true;
    settingsManager.isEarthGrayScale = false;
    vi.spyOn(ServiceLocator, 'getMainCamera').mockReturnValue({ matrixWorldInverse: mat4.lookAt(mat4.create(), [7000, 0, 0], [0, 0, 0], [0, 0, 1]) } as never);
    vi.spyOn(ServiceLocator, 'getRenderer').mockReturnValue({ projectionCameraMatrix: projection } as never);
  });

  afterEach(() => {
    settingsManager.isDrawAurora = false;
    settingsManager.isEarthGrayScale = false;
    vi.restoreAllMocks();
  });

  it('draws in place of the shell and leaves the GL state clean', () => {
    earth.drawAuroraPass(target);

    const ctx = hook.draw.mock.calls[0][0];

    expect(ctx).toMatchObject({ gl: rec.gl, targetFramebuffer: target, projectionMatrix: projection, lightDirection: [0, 1, 0] });
    expect(ctx.cameraPosition[0]).toBeCloseTo(7000, 3);
    expect(shell.program.use).not.toHaveBeenCalled();
    expect(named(rec.calls, 'bindFramebuffer').at(-1)).toEqual(['bindFramebuffer', 'FRAMEBUFFER', target]);
    expect(named(rec.calls, 'bindVertexArray')).toEqual([['bindVertexArray', null]]);
    expect(named(rec.calls, 'disable')).toEqual([['disable', 'BLEND']]);
    expect(named(rec.calls, 'depthMask')).toEqual([['depthMask', true]]);
  });

  it('leaves the picture to the shell when it is idle or missing', () => {
    hook.isActive.mockReturnValue(false);
    expect(() => earth.drawAuroraPass(target)).toThrow('shell');
    earth.auroraHook = null;
    expect(() => earth.drawAuroraPass(target)).toThrow('shell');
    expect(hook.draw).not.toHaveBeenCalled();
  });

  it('is asked while the shell is switched off, but not on a gray Earth', () => {
    settingsManager.isDrawAurora = false;
    earth.drawAuroraPass(target);
    expect(hook.draw).toHaveBeenCalledTimes(1);
    settingsManager.isEarthGrayScale = true;
    earth.drawAuroraPass(target);
    expect(hook.draw).toHaveBeenCalledTimes(1);
  });

  it('goes back to the shell for good when the hook throws', () => {
    const warn = vi.spyOn(errorManagerInstance, 'warn').mockImplementation(() => undefined);

    hook.draw.mockImplementation(() => {
      throw new Error('boom');
    });
    expect(() => earth.drawAuroraPass(target)).toThrow('shell');
    expect(earth.auroraHook).toBeNull();
    expect(warn).toHaveBeenCalledTimes(1);
    expect(named(rec.calls, 'depthMask')).toEqual([['depthMask', true]]);
  });
});

describe('Earth atmosphere', () => {
  let earth: Earth;
  let rec: ReturnType<typeof recordingGl>;
  const mv = mat4.fromTranslation(mat4.create(), [4, 5, 6]);
  const projection = new Float32Array(16).fill(3);
  let camera: Record<string, unknown>;

  const makeMesh = (uniforms: Record<string, unknown>) =>
    ({
      program: { use: vi.fn() },
      material: { uniforms },
      geometry: { vao: 'ATMO_VAO', getIndex: () => 'IDX', indexLength: 99, indexType: 'UINT' },
    }) as never;

  beforeEach(() => {
    earth = new Earth();
    rec = recordingGl();
    earth['gl_'] = rec.gl;
    earth['modelViewMatrix_'] = mv;
    earth.lightDirection = [0, 0, 1];
    camera = {
      getForwardVector: () => [1, 2, 3],
      getCamPosEarthCentered: () => [0, 0, WGS84_B_KM + 250],
      calcDistanceBasedOnZoom: () => 1e5,
      zoomLevel: () => 0.5,
    };
    vi.spyOn(ServiceLocator, 'getMainCamera').mockImplementation(() => camera as never);
    vi.spyOn(ServiceLocator, 'getRenderer').mockReturnValue({ projectionCameraMatrix: projection } as never);
    settingsManager.centerBody = SolarBody.Earth;
    settingsManager.isDrawNightAsDay = false;
  });

  afterEach(() => {
    vi.restoreAllMocks();
    settingsManager.centerBody = SolarBody.Earth;
    settingsManager.isDrawNightAsDay = false;
  });

  describe('setAtmosphereUniforms_', () => {
    it('does nothing without a mesh', () => {
      earth['setAtmosphereUniforms_'](rec.gl);
      expect(rec.calls).toHaveLength(0);
    });

    it('sets matrices, camera, light and intensity for a hook-less shell, skipping absent optional uniforms', () => {
      earth.atmosphereMesh = makeMesh({ projectionMatrix: 'P', modelViewMatrix: 'MV', logDepthBufFC: 'LD', uLightDirection: 'L', uIntensity: 'I' });

      earth['setAtmosphereUniforms_'](rec.gl);

      expect(named(rec.calls, 'uniformMatrix4fv')).toEqual([
        ['uniformMatrix4fv', 'P', false, projection],
        ['uniformMatrix4fv', 'MV', false, mv],
      ]);
      expect(named(rec.calls, 'uniformMatrix3fv')).toHaveLength(0);
      expect(named(rec.calls, 'uniform3fv')).toEqual([['uniform3fv', 'L', earth.lightDirection]]);
      expect(named(rec.calls, 'uniform1f').map((c) => c[1])).toEqual(['LD', 'I']);
      expect(named(rec.calls, 'uniform1f')[1][2]).toBe(1);
    });

    it('also sets normal matrix, camera position, uMinSunCos and the altitude when those uniforms exist', () => {
      earth.atmosphereMesh = makeMesh({
        projectionMatrix: 'P',
        modelViewMatrix: 'MV',
        normalMatrix: 'N',
        cameraPosition: 'C',
        uLightDirection: 'L',
        uIntensity: 'I',
        uMinSunCos: 'MIN',
        uCameraAltitude: 'ALT',
      });

      earth['setAtmosphereUniforms_'](rec.gl);

      expect(named(rec.calls, 'uniformMatrix3fv')).toEqual([['uniformMatrix3fv', 'N', false, earth['normalMatrix_']]]);
      expect(named(rec.calls, 'uniform3fv')).toContainEqual(['uniform3fv', 'C', [1, 2, 3]]);
      const f = Object.fromEntries(named(rec.calls, 'uniform1f').map((c) => [c[1], c[2]]));

      expect(f.MIN).toBe(0);
      expect(f.ALT).toBeCloseTo(250, 6);
    });

    it('feeds the night-as-day sun cosine when night-as-day is on', () => {
      settingsManager.isDrawNightAsDay = true;
      earth.atmosphereMesh = makeMesh({ uMinSunCos: 'MIN' });
      earth['setAtmosphereUniforms_'](rec.gl);
      expect(named(rec.calls, 'uniform1f')).toContainEqual(['uniform1f', 'MIN', NIGHT_AS_DAY_SUN_COSINE]);
    });

    it('leaves the light and intensity to the hook when one is installed', () => {
      earth.atmosphereHook = { shellHeightKm: 1, uniformNames: [], bind: vi.fn() };
      earth.atmosphereMesh = makeMesh({ uLightDirection: 'L', uIntensity: 'I', uMinSunCos: 'MIN' });
      earth['setAtmosphereUniforms_'](rec.gl);
      expect(named(rec.calls, 'uniform3fv')).toHaveLength(0);
      expect(named(rec.calls, 'uniform1f').map((c) => c[1])).toEqual([undefined]);
    });
  });

  describe('bindAtmosphereHook_', () => {
    it('does nothing without a hook or without a mesh', () => {
      const bind = vi.fn();

      earth.atmosphereMesh = makeMesh({});
      earth['bindAtmosphereHook_'](rec.gl);
      earth.atmosphereMesh = null;
      earth.atmosphereHook = { shellHeightKm: 1, uniformNames: [], bind };
      earth['bindAtmosphereHook_'](rec.gl);
      expect(bind).not.toHaveBeenCalled();
    });

    it('hands the hook the render-frame state', () => {
      const bind = vi.fn();
      const uniforms = { a: 'A' };

      earth.atmosphereHook = { shellHeightKm: 1, uniformNames: [], bind };
      earth.atmosphereMesh = makeMesh(uniforms);
      earth.isHdrSceneTarget = true;
      settingsManager.isDrawNightAsDay = true;

      earth['bindAtmosphereHook_'](rec.gl);

      expect(bind).toHaveBeenCalledTimes(1);
      const [gl, passedUniforms, ctx] = bind.mock.calls[0];

      expect(gl).toBe(rec.gl);
      expect(passedUniforms).toBe(uniforms);
      expect(ctx).toMatchObject({
        lightDirection: [0, 0, 1],
        earthCenter: [4, 5, 6],
        cameraPosition: [1, 2, 3],
        equatorialRadiusKm: WGS84_A_KM,
        polarRadiusKm: WGS84_B_KM,
        isHdrTarget: true,
        minSunCosine: NIGHT_AS_DAY_SUN_COSINE,
      });
      expect(ctx.cameraAltitudeKm).toBeCloseTo(250, 6);
    });

    it('passes a zero sun cosine floor when night-as-day is off', () => {
      const bind = vi.fn();

      earth.atmosphereHook = { shellHeightKm: 1, uniformNames: [], bind };
      earth.atmosphereMesh = makeMesh({});
      earth['bindAtmosphereHook_'](rec.gl);
      expect(bind.mock.calls[0][2].minSunCosine).toBe(0);
    });
  });

  describe('drawEarthAtmosphere_', () => {
    it('does nothing without a mesh', () => {
      earth['drawEarthAtmosphere_'](null);
      expect(rec.calls).toHaveLength(0);
    });

    it('draws additively with depth test off when zoomed in on Earth, then restores state and calls unbind', () => {
      const unbind = vi.fn();
      const target = {} as WebGLFramebuffer;

      earth.atmosphereHook = { shellHeightKm: 1, uniformNames: [], bind: vi.fn(), unbind };
      earth.atmosphereMesh = makeMesh({});

      earth['drawEarthAtmosphere_'](target);

      const names = rec.calls.map((c) => c[0]);

      expect(named(rec.calls, 'bindFramebuffer')).toEqual([['bindFramebuffer', 'FRAMEBUFFER', target]]);
      expect(named(rec.calls, 'blendFunc')).toEqual([
        ['blendFunc', 'SRC_ALPHA', 'ONE'],
        ['blendFunc', 'SRC_ALPHA', 'ONE_MINUS_SRC_ALPHA'],
      ]);
      expect(named(rec.calls, 'disable')).toEqual([
        ['disable', 'DEPTH_TEST'],
        ['disable', 'POLYGON_OFFSET_FILL'],
      ]);
      const offset = named(rec.calls, 'polygonOffset')[0];

      expect(offset[1]).toBe(0);
      expect(offset[2] as number).toBeLessThan(0);
      expect(named(rec.calls, 'bindBuffer')).toEqual([['bindBuffer', 'ELEMENT_ARRAY_BUFFER', 'IDX']]);
      expect(named(rec.calls, 'drawElements')).toEqual([['drawElements', 'TRIANGLES', 99, 'UINT', 0]]);
      expect(named(rec.calls, 'depthMask')).toEqual([
        ['depthMask', false],
        ['depthMask', true],
      ]);
      expect(names.indexOf('drawElements')).toBeLessThan(names.lastIndexOf('depthMask'));
      expect(unbind).toHaveBeenCalledWith(rec.gl);
      expect(named(rec.calls, 'enable')).toContainEqual(['enable', 'DEPTH_TEST']);
    });

    it('keeps the depth test on when zoomed far out or centred on another body', () => {
      earth.atmosphereMesh = makeMesh({});
      camera.calcDistanceBasedOnZoom = () => 3e5;
      earth['drawEarthAtmosphere_'](null);
      expect(named(rec.calls, 'disable').map((c) => c[1])).toEqual(['POLYGON_OFFSET_FILL']);

      rec.calls.length = 0;
      camera.calcDistanceBasedOnZoom = () => 1e5;
      settingsManager.centerBody = SolarBody.Moon;
      earth['drawEarthAtmosphere_'](null);
      expect(named(rec.calls, 'disable').map((c) => c[1])).toEqual(['POLYGON_OFFSET_FILL']);
    });
  });

  describe('initVaoAtmosphere_', () => {
    const attr = (location: number) => ({ location, bindToArrayBuffer: vi.fn() });

    it('binds position, normal and uv and the index buffer into a fresh VAO', () => {
      const position = attr(0);
      const normal = attr(1);
      const uv = attr(2);

      earth.atmosphereMesh = { geometry: { vao: null, attributes: { position, normal, uv }, getCombinedBuffer: () => 'BUF', getIndex: () => 'IDX' } } as never;
      earth['initVaoAtmosphere_']();

      expect(earth.atmosphereMesh!.geometry.vao).toBe('NEWVAO');
      expect(named(rec.calls, 'enableVertexAttribArray')).toEqual([
        ['enableVertexAttribArray', 0],
        ['enableVertexAttribArray', 1],
        ['enableVertexAttribArray', 2],
      ]);
      for (const a of [position, normal, uv]) {
        expect(a.bindToArrayBuffer).toHaveBeenCalledWith(rec.gl);
      }
      expect(named(rec.calls, 'bindBuffer')).toEqual([
        ['bindBuffer', 'ARRAY_BUFFER', 'BUF'],
        ['bindBuffer', 'ELEMENT_ARRAY_BUFFER', 'IDX'],
      ]);
      expect(named(rec.calls, 'bindVertexArray')).toEqual([
        ['bindVertexArray', 'NEWVAO'],
        ['bindVertexArray', null],
      ]);
    });

    it('skips the normal and uv attributes a hook shader does not use', () => {
      const position = attr(0);

      earth.atmosphereMesh = { geometry: { vao: null, attributes: { position }, getCombinedBuffer: () => 'BUF', getIndex: () => 'IDX' } } as never;
      earth['initVaoAtmosphere_']();
      expect(named(rec.calls, 'enableVertexAttribArray')).toEqual([['enableVertexAttribArray', 0]]);
    });
  });

  describe('buildAtmosphereMesh', () => {
    beforeEach(() => {
      earth['gl_'] = global.mocks.glMock;
      vi.spyOn(earth as never, 'initVaoAtmosphere_').mockImplementation(() => undefined);
      earth.shaders.atmosphereVert = 'void main() {}';
      earth.shaders.atmosphereFrag = 'void main() {}';
    });

    const uniformNames = () => Object.keys(earth.atmosphereMesh!.material.uniforms);

    it('does nothing without a GL context, with empty shaders, or once a mesh exists', () => {
      earth['gl_'] = undefined as never;
      earth.buildAtmosphereMesh();
      expect(earth.atmosphereMesh).toBeNull();

      earth['gl_'] = global.mocks.glMock;
      earth.shaders.atmosphereFrag = '';
      earth.buildAtmosphereMesh();
      expect(earth.atmosphereMesh).toBeNull();

      earth.shaders.atmosphereFrag = 'void main() {}';
      earth.shaders.atmosphereVert = '';
      earth.buildAtmosphereMesh();
      expect(earth.atmosphereMesh).toBeNull();

      earth.shaders.atmosphereVert = 'void main() {}';
      const existing = {} as never;

      earth.atmosphereMesh = existing;
      earth.buildAtmosphereMesh();
      expect(earth.atmosphereMesh).toBe(existing);
    });

    it('declares the light and intensity uniforms for a hook-less shell', () => {
      earth.buildAtmosphereMesh();
      expect(uniformNames()).toEqual(expect.arrayContaining(['uLightDirection', 'uIntensity']));
      expect(uniformNames()).not.toContain('uCameraAltitude');
      expect(uniformNames()).not.toContain('uMinSunCos');
    });

    it('declares uCameraAltitude and uMinSunCos only when the hook-less shader references them', () => {
      earth.shaders.atmosphereFrag = 'uniform float uCameraAltitude; uniform float uMinSunCos; void main() {}';
      earth.buildAtmosphereMesh();
      expect(uniformNames()).toEqual(expect.arrayContaining(['uCameraAltitude', 'uMinSunCos']));
    });

    it('uses the hook shell height and uniform names and skips uMinSunCos', () => {
      const hook: EarthAtmosphereRenderHook = { shellHeightKm: 77, uniformNames: ['uA', 'uB'], disabledUniforms: { normalMatrix: true }, bind: vi.fn() };
      const build = vi.spyOn(earth as never, 'buildEllipsoidGeometry_');

      earth.atmosphereHook = hook;
      earth.shaders.atmosphereFrag = 'uniform float uMinSunCos; void main() {}';
      earth.buildAtmosphereMesh();

      expect(build).toHaveBeenCalledWith(77);
      expect(uniformNames()).toEqual(expect.arrayContaining(['uA', 'uB']));
      expect(uniformNames()).not.toContain('uLightDirection');
      expect(uniformNames()).not.toContain('uMinSunCos');
    });
  });

  describe('rebuildAtmosphereMesh', () => {
    it('deletes the old VAO and program, then builds a fresh mesh', () => {
      const deleteVertexArray = vi.fn();
      const deleteProgram = vi.fn();
      const build = vi.spyOn(earth, 'buildAtmosphereMesh').mockImplementation(() => undefined);

      earth['gl_'] = { deleteVertexArray, deleteProgram } as never;
      earth.atmosphereMesh = { geometry: { vao: 'OLD' }, program: { program: 'PRG' } } as never;

      earth.rebuildAtmosphereMesh();

      expect(deleteVertexArray).toHaveBeenCalledWith('OLD');
      expect(deleteProgram).toHaveBeenCalledWith('PRG');
      expect(earth.atmosphereMesh).toBeNull();
      expect(build).toHaveBeenCalledTimes(1);
    });

    it('just builds when there is no mesh yet', () => {
      const build = vi.spyOn(earth, 'buildAtmosphereMesh').mockImplementation(() => undefined);

      earth.rebuildAtmosphereMesh();
      expect(build).toHaveBeenCalledTimes(1);
    });

    it('tolerates a missing GL context while dropping the mesh', () => {
      vi.spyOn(earth, 'buildAtmosphereMesh').mockImplementation(() => undefined);
      earth['gl_'] = undefined as never;
      earth.atmosphereMesh = { geometry: { vao: 'OLD' }, program: { program: 'PRG' } } as never;
      earth.rebuildAtmosphereMesh();
      expect(earth.atmosphereMesh).toBeNull();
    });
  });
});

describe('Earth.setSurfaceUniforms_', () => {
  afterEach(() => {
    settingsManager.centerBody = SolarBody.Earth;
    vi.restoreAllMocks();
  });

  it('sets every surface uniform from settings and frame state', () => {
    const earth = new Earth();
    const rec = recordingGl();
    const names = [
      'projectionMatrix',
      'modelViewMatrix',
      'normalMatrix',
      'cameraPosition',
      'logDepthBufFC',
      'uIsAmbientLighting',
      'uZoomLevel',
      'uCloudOpacity',
      'uisGrayScale',
      'uCloudPosition',
      'uCloudPhase',
      'uCloudEvolution',
      'uLightDirection',
      'uisDrawNightAsDay',
      'uNightBrightness',
      'uReliefExaggeration',
      'uShowGraticule',
      'uCoverageEnabled',
      'uCoverageOpacity',
    ];
    const uniforms = Object.fromEntries(names.map((n) => [n, n]));
    const mv = mat4.create();
    const projection = new Float32Array(16);

    earth.surfaceMesh = { material: { uniforms } } as never;
    earth['modelViewMatrix_'] = mv;
    earth.lightDirection = [0, 1, 0];
    earth.cloudPosition_ = 0.3;
    earth.cloudOpacity_ = 0.8;
    earth.coverageOverlayOpacity = 0.45;
    earth.isDrawCoverageOverlay = true;
    vi.spyOn(ServiceLocator, 'getRenderer').mockReturnValue({ projectionCameraMatrix: projection } as never);
    vi.spyOn(ServiceLocator, 'getMainCamera').mockReturnValue({ getForwardVector: () => [1, 2, 3], zoomLevel: () => 0.5 } as never);
    Object.assign(settingsManager, {
      centerBody: SolarBody.Earth,
      isEarthAmbientLighting: true,
      isEarthGrayScale: true,
      isDrawNightAsDay: true,
      isDrawGraticule: true,
      cloudEvolutionStrength: 0.2,
      earthNightBrightness: 0.7,
      terrainReliefExaggeration: 3,
      isDrawCloudsMap: false,
    });

    earth['setSurfaceUniforms_'](rec.gl);

    const f = Object.fromEntries(named(rec.calls, 'uniform1f').map((c) => [c[1], c[2]]));

    expect(named(rec.calls, 'uniformMatrix4fv')).toEqual([
      ['uniformMatrix4fv', 'projectionMatrix', false, projection],
      ['uniformMatrix4fv', 'modelViewMatrix', false, mv],
    ]);
    expect(named(rec.calls, 'uniform3fv')).toContainEqual(['uniform3fv', 'cameraPosition', [1, 2, 3]]);
    expect(f).toMatchObject({
      uIsAmbientLighting: 1,
      uZoomLevel: Math.sqrt(0.25),
      uCloudOpacity: 0.8,
      uisGrayScale: 1,
      uCloudPosition: 0.3,
      uCloudEvolution: 0.2,
      uisDrawNightAsDay: 1,
      uNightBrightness: 0.7,
      uReliefExaggeration: 3,
      uShowGraticule: 1,
      uCoverageEnabled: 1,
      uCoverageOpacity: 0.45,
    });
    expect(named(rec.calls, 'uniform4fv')[0][1]).toBe('uCloudPhase');
  });

  it('uses the defaults for unset options, zero cloud opacity under a cloud layer, and a flat zoom off Earth', () => {
    const earth = new Earth();
    const rec = recordingGl();
    const names = [
      'uIsAmbientLighting',
      'uZoomLevel',
      'uCloudOpacity',
      'uisGrayScale',
      'uCloudEvolution',
      'uisDrawNightAsDay',
      'uNightBrightness',
      'uReliefExaggeration',
      'uShowGraticule',
      'uCoverageEnabled',
    ];

    earth.surfaceMesh = { material: { uniforms: Object.fromEntries(names.map((n) => [n, n])) } } as never;
    earth['modelViewMatrix_'] = mat4.create();
    earth.cloudOpacity_ = 0.9;
    earth.cloudLayerHook = { isActive: () => true, draw: vi.fn() };
    earth.textureClouds[EarthCloudTextureQuality.MEDIUM] = {} as WebGLTexture;
    vi.spyOn(ServiceLocator, 'getRenderer').mockReturnValue({ projectionCameraMatrix: new Float32Array(16) } as never);
    vi.spyOn(ServiceLocator, 'getMainCamera').mockReturnValue({ getForwardVector: () => [0, 0, 0], zoomLevel: () => 0.5 } as never);
    Object.assign(settingsManager, {
      centerBody: SolarBody.Mars,
      isEarthAmbientLighting: true,
      isEarthGrayScale: false,
      isDrawNightAsDay: false,
      isDrawGraticule: false,
      cloudEvolutionStrength: undefined,
      earthNightBrightness: undefined,
      terrainReliefExaggeration: undefined,
      isDrawCloudsMap: true,
      earthCloudTextureQuality: EarthCloudTextureQuality.MEDIUM,
    });

    earth['setSurfaceUniforms_'](rec.gl);

    const f = Object.fromEntries(named(rec.calls, 'uniform1f').map((c) => [c[1], c[2]]));

    expect(f).toMatchObject({
      uIsAmbientLighting: 1,
      uZoomLevel: 1,
      uCloudOpacity: 0,
      uisGrayScale: 0,
      uCloudEvolution: 0,
      uisDrawNightAsDay: 0,
      uNightBrightness: 1,
      uReliefExaggeration: 2.5,
      uShowGraticule: 0,
      uCoverageEnabled: 0,
    });
  });
});

describe('Earth.setTextures_', () => {
  let earth: Earth;
  let rec: ReturnType<typeof recordingGl>;
  const dayKey = () => settingsManager.earthTextureStyle + settingsManager.earthDayTextureQuality;
  const nightKey = () => settingsManager.earthTextureStyle + settingsManager.earthNightTextureQuality;

  /** Texture bound on each unit. */
  const run = () => {
    earth['setTextures_'](rec.gl);
    const bound: Record<string, unknown> = {};
    let unit = '';

    for (const c of rec.calls) {
      if (c[0] === 'activeTexture') {
        unit = c[1] as string;
      } else if (c[0] === 'bindTexture') {
        bound[unit] = c[2];
      }
    }

    return bound;
  };

  beforeEach(() => {
    earth = new Earth();
    rec = recordingGl();
    const names = ['uDayMap', 'uNightMap', 'uBumpMap', 'uSpecMap', 'uPoliticalMap', 'uPoliticalFade', 'uCloudsMap', 'uCoverageMap'];

    earth.surfaceMesh = { material: { uniforms: Object.fromEntries(names.map((n) => [n, n])) } } as never;
    earth['placeholders_'] = {
      day: 'P_DAY',
      dayBlack: 'P_BLACK',
      night: 'P_NIGHT',
      bump: 'P_BUMP',
      spec: 'P_SPEC',
      political: 'P_POL',
      clouds: 'P_CLOUDS',
      coverage: 'P_COV',
    } as never;
    earth.politicalFade_ = 0.6;
    Object.assign(settingsManager, {
      isBlackEarth: false,
      isDrawNightAsDay: false,
      isDrawBumpMap: false,
      isDrawSpecMap: false,
      isDrawPoliticalMap: false,
      isDrawCloudsMap: false,
      earthDayTextureQuality: EarthDayTextureQuality.MEDIUM,
      earthNightTextureQuality: EarthNightTextureQuality.MEDIUM,
      earthBumpTextureQuality: 'BUMPQ',
      earthSpecTextureQuality: 'SPECQ',
      earthCloudTextureQuality: EarthCloudTextureQuality.MEDIUM,
    });
    earth.textureDay = {};
    earth.textureNight = {};
  });

  afterEach(() => {
    vi.restoreAllMocks();
    Object.assign(settingsManager, { isBlackEarth: false, isDrawNightAsDay: false, isDrawBumpMap: false, isDrawSpecMap: false, isDrawPoliticalMap: false, isDrawCloudsMap: false });
  });

  it('assigns sampler units 0-6 to the uniforms and sets the political fade', () => {
    run();
    expect(named(rec.calls, 'uniform1i')).toEqual([
      ['uniform1i', 'uDayMap', 0],
      ['uniform1i', 'uNightMap', 1],
      ['uniform1i', 'uBumpMap', 2],
      ['uniform1i', 'uSpecMap', 3],
      ['uniform1i', 'uPoliticalMap', 4],
      ['uniform1i', 'uCloudsMap', 5],
      ['uniform1i', 'uCoverageMap', 6],
    ]);
    expect(named(rec.calls, 'uniform1f')).toEqual([['uniform1f', 'uPoliticalFade', 0.6]]);
  });

  it('falls back to the placeholders for every unit when nothing is loaded or enabled', () => {
    expect(run()).toEqual({ TEXTURE0: 'P_DAY', TEXTURE1: 'P_NIGHT', TEXTURE2: 'P_BUMP', TEXTURE3: 'P_SPEC', TEXTURE4: 'P_POL', TEXTURE5: 'P_CLOUDS', TEXTURE6: 'P_COV' });
  });

  it('uses the gray placeholder for a day texture that failed to load', () => {
    earth['failedDayKeys_'].add(dayKey());
    expect(run().TEXTURE0).toBe('P_DAY');
  });

  it('binds a loaded day texture, and the black placeholder when the earth is black', () => {
    earth.textureDay[dayKey()] = 'DAY' as never;
    expect(run().TEXTURE0).toBe('DAY');

    settingsManager.isBlackEarth = true;
    rec.calls.length = 0;
    expect(run().TEXTURE0).toBe('P_BLACK');
  });

  it('uses the black placeholder with no day texture loaded either', () => {
    settingsManager.isBlackEarth = true;
    expect(run().TEXTURE0).toBe('P_BLACK');
  });

  it('binds the night texture when loaded, and the day texture in its place with night-as-day', () => {
    earth.textureNight[nightKey()] = 'NIGHT' as never;
    earth.textureDay[nightKey()] = 'DAYASNIGHT' as never;
    expect(run().TEXTURE1).toBe('NIGHT');

    settingsManager.isDrawNightAsDay = true;
    rec.calls.length = 0;
    expect(run().TEXTURE1).toBe('DAYASNIGHT');
  });

  it('uses the day texture as the night map when only it is loaded, and the night placeholder for a black earth', () => {
    earth.textureDay[nightKey()] = 'DAYASNIGHT' as never;
    expect(run().TEXTURE1).toBe('DAYASNIGHT');

    settingsManager.isBlackEarth = true;
    rec.calls.length = 0;
    expect(run().TEXTURE1).toBe('P_NIGHT');
  });

  it('binds the night placeholder when night-as-day is on with only a night texture loaded', () => {
    earth.textureNight[nightKey()] = 'NIGHT' as never;
    settingsManager.isDrawNightAsDay = true;
    expect(run()).toMatchObject({ TEXTURE1: 'P_NIGHT' });
  });

  it('binds bump, spec, political, clouds and coverage textures only when enabled and loaded', () => {
    earth.textureBump['BUMPQ' as never] = 'BUMP' as never;
    earth.textureSpec['SPECQ' as never] = 'SPEC' as never;
    earth.textureClouds[EarthCloudTextureQuality.MEDIUM] = 'CLOUDS' as never;
    earth.coverageTexture = 'COV' as never;
    vi.spyOn(earth, 'politicalTexture', 'get').mockReturnValue('POL' as never);

    // Enabled flags off: placeholders.
    expect(run()).toMatchObject({ TEXTURE2: 'P_BUMP', TEXTURE3: 'P_SPEC', TEXTURE4: 'P_POL', TEXTURE5: 'P_CLOUDS', TEXTURE6: 'P_COV' });

    Object.assign(settingsManager, { isDrawBumpMap: true, isDrawSpecMap: true, isDrawPoliticalMap: true, isDrawCloudsMap: true });
    earth.isDrawCoverageOverlay = true;
    rec.calls.length = 0;

    expect(run()).toMatchObject({ TEXTURE2: 'BUMP', TEXTURE3: 'SPEC', TEXTURE4: 'POL', TEXTURE5: 'CLOUDS', TEXTURE6: 'COV' });
  });

  it('falls back to placeholders when enabled but not loaded', () => {
    Object.assign(settingsManager, { isDrawBumpMap: true, isDrawSpecMap: true, isDrawPoliticalMap: true, isDrawCloudsMap: true });
    earth.isDrawCoverageOverlay = true;
    expect(run()).toMatchObject({ TEXTURE2: 'P_BUMP', TEXTURE3: 'P_SPEC', TEXTURE4: 'P_POL', TEXTURE5: 'P_CLOUDS', TEXTURE6: 'P_COV' });
  });
});

describe('Earth.init', () => {
  let earth: Earth;
  let warn: ReturnType<typeof vi.spyOn>;
  let steps: Record<string, ReturnType<typeof vi.spyOn>>;

  beforeEach(() => {
    earth = new Earth();
    warn = vi.spyOn(errorManagerInstance, 'warn').mockImplementation(() => undefined);
    steps = {
      placeholder: vi.spyOn(earth as never, 'initPlaceholderTexture_').mockImplementation(() => undefined),
      textures: vi.spyOn(earth as never, 'initTextures_').mockImplementation(() => undefined),
      vaoSurface: vi.spyOn(earth as never, 'initVaoSurface_').mockImplementation(() => undefined),
      vaoOcclusion: vi.spyOn(earth as never, 'initVaoOcclusion_').mockImplementation(() => undefined),
      atmosphere: vi.spyOn(earth, 'buildAtmosphereMesh').mockImplementation(() => undefined),
      aurora: vi.spyOn(earth as never, 'buildAuroraMesh_').mockImplementation(() => undefined),
    };
    settingsManager.plugins.GraphicsSettingsPlugin = { enabled: false } as never;
    settingsManager.earthDayTextureQuality = undefined as never;
    settingsManager.earthNightTextureQuality = undefined as never;
    settingsManager.earthBumpTextureQuality = undefined as never;
    settingsManager.earthSpecTextureQuality = undefined as never;
    settingsManager.earthCloudTextureQuality = undefined as never;
  });

  afterEach(() => {
    vi.restoreAllMocks();
    settingsManager.plugins.GraphicsSettingsPlugin = undefined as never;
  });

  it('warns instead of throwing when there is no GL context', () => {
    earth.init();
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0][0])).toContain('No WebGL context found');
    expect(steps.textures).not.toHaveBeenCalled();
  });

  it('stringifies a non-Error failure in the warning', () => {
    steps.textures.mockImplementation(() => {
      // eslint-disable-next-line no-throw-literal
      throw 'plain failure';
    });
    earth.init(global.mocks.glMock);
    expect(String(warn.mock.calls[0][0])).toContain('plain failure');
  });

  it('fills in default texture qualities when the graphics plugin is off, without overriding existing ones', () => {
    settingsManager.earthDayTextureQuality = EarthDayTextureQuality.HIGH;
    earth.init(global.mocks.glMock);
    expect(settingsManager.earthDayTextureQuality).toBe(EarthDayTextureQuality.HIGH);
    expect(settingsManager.earthNightTextureQuality).toBe(EarthNightTextureQuality.MEDIUM);
    expect(settingsManager.earthCloudTextureQuality).toBe(EarthCloudTextureQuality.MEDIUM);
    expect(settingsManager.earthBumpTextureQuality).toBeDefined();
    expect(settingsManager.earthSpecTextureQuality).toBeDefined();
  });

  // The open source build has this config on but no such plugin, so nothing else sets the qualities.
  it('fills in the defaults when the graphics plugin is enabled in the config but not in the build', () => {
    settingsManager.plugins.GraphicsSettingsPlugin = { enabled: true } as never;
    earth.init(global.mocks.glMock);
    expect(settingsManager.earthDayTextureQuality).toBe(EarthDayTextureQuality.MEDIUM);
    expect(settingsManager.earthNightTextureQuality).toBe(EarthNightTextureQuality.MEDIUM);
    expect(settingsManager.earthCloudTextureQuality).toBe(EarthCloudTextureQuality.MEDIUM);
    expect(settingsManager.earthBumpTextureQuality).toBe(EarthBumpTextureQuality.OFF);
    expect(settingsManager.earthSpecTextureQuality).toBe(EarthSpecTextureQuality.OFF);
  });

  it('keeps qualities that were set before init, including off', () => {
    settingsManager.plugins.GraphicsSettingsPlugin = { enabled: true } as never;
    settingsManager.earthCloudTextureQuality = EarthCloudTextureQuality.OFF;
    settingsManager.earthBumpTextureQuality = EarthBumpTextureQuality.HIGH;
    settingsManager.earthDayTextureQuality = EarthDayTextureQuality.LOW;
    earth.init(global.mocks.glMock);
    expect(settingsManager.earthCloudTextureQuality).toBe(EarthCloudTextureQuality.OFF);
    expect(settingsManager.earthBumpTextureQuality).toBe(EarthBumpTextureQuality.HIGH);
    expect(settingsManager.earthDayTextureQuality).toBe(EarthDayTextureQuality.LOW);
  });

  it('builds the surface mesh once, wires its VAOs, and builds the atmosphere and aurora on every call', () => {
    const on = vi.spyOn(EventBus.getInstance(), 'on');

    earth.init(global.mocks.glMock);

    expect(warn).not.toHaveBeenCalled();
    expect(earth.surfaceMesh.name).toBe('earth');
    expect(steps.vaoSurface).toHaveBeenCalledTimes(1);
    expect(steps.vaoOcclusion).toHaveBeenCalledTimes(1);
    expect(on).toHaveBeenCalledWith(EventBusEvent.onLinesCleared, expect.any(Function));

    const mesh = earth.surfaceMesh;

    earth.init(global.mocks.glMock);
    expect(earth.surfaceMesh).toBe(mesh);
    expect(steps.vaoSurface).toHaveBeenCalledTimes(1);
    expect(steps.atmosphere).toHaveBeenCalledTimes(2);
    expect(steps.aurora).toHaveBeenCalledTimes(2);
    expect(steps.placeholder).toHaveBeenCalledTimes(2);
  });

  it('hides the orbit path when the lines-cleared event fires', () => {
    const hide = vi.spyOn(earth, 'hideFullOrbitPath').mockImplementation(() => undefined);
    const on = vi.spyOn(EventBus.getInstance(), 'on');

    earth.init(global.mocks.glMock);
    const handler = on.mock.calls.find((c) => c[0] === EventBusEvent.onLinesCleared)![1] as () => void;

    handler();
    expect(hide).toHaveBeenCalledTimes(1);
  });
});

describe('Earth cloud map upgrade on phones', () => {
  const small = { id: 'small' } as unknown as WebGLTexture;
  const large = { id: 'large' } as unknown as WebGLTexture;
  const HIGH = EarthCloudTextureQuality.HIGH;

  /** Runs the start-up hook of an Earth whose phone was offered `cloudUpgrade`. */
  const ready = async (cloudUpgrade: EarthCloudTextureQuality | null, load: () => Promise<WebGLTexture>) => {
    const earth = new Earth();

    earth.textureClouds[EarthCloudTextureQuality.LOW] = small;
    settingsManager.earthCloudTextureQuality = EarthCloudTextureQuality.LOW;
    vi.spyOn(GraphicsStartup, 'forContext').mockReturnValue({ cloudUpgrade } as never);
    const initTexture = vi.spyOn(GlUtils, 'initTexture').mockImplementation(load);

    await earth['upgradeClouds_']();

    return { earth, initTexture };
  };

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('switches to the large cloud map once it has loaded', async () => {
    const { earth, initTexture } = await ready(HIGH, () => Promise.resolve(large));

    expect(initTexture).toHaveBeenCalledWith(undefined, expect.stringContaining(HIGH), { maxImageSize: 4096, isMemoryChecked: true });
    expect(settingsManager.earthCloudTextureQuality).toBe(HIGH);
    expect(earth.textureClouds[HIGH]).toBe(large);
  });

  it('keeps the small cloud map when the large one fails', async () => {
    const { earth } = await ready(HIGH, () => Promise.reject(new Error('out of graphics memory')));

    expect(settingsManager.earthCloudTextureQuality).toBe(EarthCloudTextureQuality.LOW);
    expect(earth.textureClouds[HIGH]).toBeFalsy();
  });

  it('loads nothing when no large map was offered', async () => {
    const { initTexture } = await ready(null, () => Promise.resolve(large));

    expect(initTexture).not.toHaveBeenCalled();
  });
});

describe('Earth with three.js', () => {
  let earth: Earth;
  let rec: ReturnType<typeof recordingGl>;
  const layer = { add: vi.fn(() => true), flush: vi.fn(), remove: vi.fn() };
  const parts = () => (layer.add.mock.calls as unknown as [SceneryPart][]).map(([part]) => part);

  beforeEach(() => {
    vi.clearAllMocks();
    earth = new Earth();
    rec = recordingGl();
    earth['gl_'] = rec.gl;
    earth['modelViewMatrix_'] = mat4.create();
    earth.lightDirection = [0, 0, 1];
    earth.surfaceMesh = { geometry: { sceneryShape: {} } } as never;
    earth.atmosphereMesh = { geometry: { sceneryShape: {} } } as never;
    const camera = { getForwardVector: () => [0, 0, 9000], getCamPosEarthCentered: () => [0, 0, 9000], calcDistanceBasedOnZoom: () => 9000, zoomLevel: () => 0.5 };

    vi.spyOn(ServiceLocator, 'getMainCamera').mockReturnValue(camera as never);
    vi.spyOn(ServiceLocator, 'getRenderer').mockReturnValue({ threeHost: { scenery: layer } } as never);
    settingsManager.centerBody = SolarBody.Earth;
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('hands over the surface with the look of the plugin', () => {
    earth.surfaceScenery = { kind: 'mine', choices: { isSoft: true }, values: () => ({ extra: 4 }) };

    expect(earth['drawSurfaceWithThree_']()).toBe(true);
    expect(parts()[0]).toMatchObject({ owner: earth.surfaceScenery, kind: 'mine', options: { choices: { isSoft: true } }, values: { extra: 4, camera: [0, 0, 9000] } });
  });

  it('gives the shadow of the Moon to both engines and to the overlays, each in its own frame', () => {
    const shadow = earth['moonShadow_'];

    shadow.update(new Date('2027-08-02T10:06:38Z'));
    expect(shadow.moon[3]).toBeGreaterThan(1700);
    earth['drawSurfaceWithThree_']();
    expect(parts()[0].values).toMatchObject({ eclipseSun: shadow.sun, eclipseMoon: shadow.moon });

    mat4.fromTranslation(earth['modelViewMatrix_'], [1000, 2000, -3000]);
    earth.surfaceMesh = { material: { uniforms: { uEclipseSun: 'uEclipseSun', uEclipseMoon: 'uEclipseMoon' } } } as never;
    earth['setSurfaceUniforms_'](rec.gl);
    const moved = ([x, y, z, radius]: number[]) => [x + 1000, y + 2000, z - 3000, radius];

    expect(named(rec.calls, 'uniform4f')).toEqual([
      ['uniform4f', 'uEclipseSun', ...moved(shadow.sun)],
      ['uniform4f', 'uEclipseMoon', ...moved(shadow.moon)],
    ]);
  });

  it('leaves the surface to the shader of a plugin that has no look, on top of what waits', () => {
    earth.surfaceScenery = { kind: null };

    expect(earth['drawSurfaceWithThree_']()).toBe(false);
    expect(layer.flush).toHaveBeenCalledTimes(1);
    expect(layer.add).not.toHaveBeenCalled();
  });

  it('gives back the old look of the surface once', () => {
    const look = { kind: 'mine' };

    earth.surfaceScenery = look;
    layer.remove.mockClear();
    earth.surfaceScenery = look;
    expect(layer.remove).not.toHaveBeenCalled();
    earth.surfaceScenery = { kind: 'earth' };
    expect(layer.remove.mock.calls).toEqual([[look]]);
  });

  it('draws what is behind the atmosphere before a plugin copies the picture', () => {
    const target = {} as WebGLFramebuffer;
    const scene = {} as WebGLTexture;
    const prepare = vi.fn(() => ({ values: { haze: 2 }, pictures: { scene } }));

    earth.atmosphereScenery = { kind: 'air', prepare };
    expect(earth['drawAtmosphereWithThree_'](rec.gl, target, false)).toBe(true);
    expect(named(rec.calls, 'bindFramebuffer')).toEqual([['bindFramebuffer', 'FRAMEBUFFER', target]]);
    expect(layer.flush.mock.invocationCallOrder[0]).toBeLessThan(prepare.mock.invocationCallOrder[0]);
    expect(prepare.mock.invocationCallOrder[0]).toBeLessThan(layer.add.mock.invocationCallOrder[0]);
    expect(parts()[0]).toMatchObject({ kind: 'air', options: { choices: { isDepthTested: false } }, values: { haze: 2 }, pictures: { scene: { source: scene } } });
  });

  it('uses one part with the depth test and one without, and gives both back', () => {
    earth.atmosphereScenery = { kind: 'air' };
    earth['drawAtmosphereWithThree_'](rec.gl, null, false);
    earth['drawAtmosphereWithThree_'](rec.gl, null, true);
    const owners = parts().map((part) => part.owner);

    expect(owners[0]).not.toBe(owners[1]);
    expect(layer.flush).not.toHaveBeenCalled();
    layer.remove.mockClear();
    earth.atmosphereScenery = null;
    const removed = (layer.remove.mock.calls as unknown as [object][]).map(([owner]) => owner);

    expect(owners.every((owner) => removed.includes(owner))).toBe(true);
    expect(earth['drawAtmosphereWithThree_'](rec.gl, null, false)).toBe(false);
    expect(layer.flush).toHaveBeenCalledTimes(1);
  });
});
