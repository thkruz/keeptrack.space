/* eslint-disable dot-notation */

import { OemSatellite } from '@app/app/objects/oem-satellite';
import { CameraType } from '@app/engine/camera/camera-type';
import { SolarBody } from '@app/engine/core/interfaces';
import { Scene } from '@app/engine/core/scene';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { DotsManager } from '@app/engine/rendering/dots-manager';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { vi } from 'vitest';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyDots = any;

/** A GL stub whose every member is a recording spy; constants resolve to their own name. */
const makeGl = (): Record<string, ReturnType<typeof vi.fn>> & AnyDots => {
  const store: Record<string, unknown> = {};

  return new Proxy(store, {
    get: (t, k: string) => {
      if (k === 'then') {
        return undefined;
      }
      if (/^[A-Z0-9_]+$/u.test(k)) {
        return k;
      }
      t[k] ??= vi.fn();

      return t[k];
    },
  }) as AnyDots;
};

/** Uniform bag where every uniform name maps to a unique string id. */
const names = (): AnyDots => new Proxy({}, { get: (_t, k: string) => `loc:${k}` });

describe('DotsManager gates x7', () => {
  let dots: AnyDots;

  beforeEach(() => {
    setupStandardEnvironment();
    dots = new DotsManager();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe('setPlanetRangeUniforms_', () => {
    const uniforms = () => ({ u_planetIdx1: 'a', u_planetIdx2: 'b', u_planetGlyph: 'c', u_hiddenBodyIdx: 'd' });
    const valueFor = (gl: AnyDots, loc: string) => gl.uniform1i.mock.calls.find((c: unknown[]) => c[0] === loc)?.[1];

    beforeEach(() => {
      vi.spyOn(dots, 'hiddenBodyDotIndex_').mockReturnValue(-1);
    });

    it('sends the inclusive planet range when there is a body block', () => {
      const gl = makeGl();

      dots.planetDot1 = 10;
      dots.planetDot2 = 14;
      dots.setPlanetRangeUniforms_(gl, uniforms());
      expect(valueFor(gl, 'a')).toBe(10);
      expect(valueFor(gl, 'b')).toBe(13);
      expect(valueFor(gl, 'd')).toBe(-1);
    });

    it('sends -1 for both indices when the block is empty or unset', () => {
      const gl = makeGl();

      dots.planetDot1 = 10;
      dots.planetDot2 = 10;
      dots.setPlanetRangeUniforms_(gl, uniforms());
      expect(valueFor(gl, 'a')).toBe(-1);
      expect(valueFor(gl, 'b')).toBe(-1);

      const gl2 = makeGl();

      dots.planetDot1 = undefined;
      dots.setPlanetRangeUniforms_(gl2, uniforms());
      expect(valueFor(gl2, 'a')).toBe(-1);
    });

    it('enables glyphs only in a solar system view', () => {
      const gl = makeGl();

      settingsManager.maxZoomDistance = 1e6;
      settingsManager.centerBody = SolarBody.Earth;
      dots.setPlanetRangeUniforms_(gl, uniforms());
      expect(valueFor(gl, 'c')).toBe(0);

      const gl2 = makeGl();

      settingsManager.maxZoomDistance = 5e6;
      dots.setPlanetRangeUniforms_(gl2, uniforms());
      expect(valueFor(gl2, 'c')).toBe(1);

      const gl3 = makeGl();

      settingsManager.maxZoomDistance = 1e6;
      settingsManager.centerBody = SolarBody.Mars;
      dots.setPlanetRangeUniforms_(gl3, uniforms());
      expect(valueFor(gl3, 'c')).toBe(1);
      settingsManager.centerBody = SolarBody.Earth;
    });

    it('uploads the glyph table only for the visual-program uniform block', () => {
      const gl = makeGl();

      dots.setPlanetRangeUniforms_(gl, uniforms());
      expect(gl.uniform1iv).not.toHaveBeenCalled();

      dots.setPlanetRangeUniforms_(gl, { ...uniforms(), u_bodyGlyph: 'glyph' });
      expect(gl.uniform1iv).toHaveBeenCalledWith('glyph', dots.bodyGlyphWords_);
    });
  });

  describe('dot sizes of the view', () => {
    const drawWith = (camera: object, isCapturing = false) => {
      const gl = makeGl();
      const names_ = names();

      dots.isReady = true;
      settingsManager.cruncherReady = true;
      dots.programs = { ...dots.programs, dots: { program: 'dotsProg', uniforms: names_, vao: 'vao', attribs: { a_position: { location: 0 } } } };
      dots.settings_ = { ...dots.settings_, satShader: { minSize: 11, maxSize: 12, starMinSize: 13, minSizePlanetarium: 21, maxSizePlanetarium: 22 } };
      vi.spyOn(dots, 'setStarRangeUniforms_').mockImplementation(() => undefined);
      vi.spyOn(dots, 'setPlanetRangeUniforms_').mockImplementation(() => undefined);
      vi.spyOn(ServiceLocator, 'getColorSchemeManager').mockReturnValue({ colorBuffer: {} } as never);
      vi.spyOn(ServiceLocator, 'getTimeManager').mockReturnValue({ gmst: 1.5 } as never);
      vi.spyOn(ServiceLocator, 'getRenderer').mockReturnValue({ gl, isCapturing, shouldRenderPicking: false } as never);
      vi.spyOn(ServiceLocator, 'getMainCamera').mockReturnValue({
        cameraType: CameraType.PLANETARIUM,
        satShaderSizes: {},
        dotSizesOverride: null,
        getCamPos: () => [1, 2, 3],
        ...camera,
      } as never);
      dots.draw(new Float32Array(16), null);

      return Object.fromEntries(
        ['u_minSize', 'u_maxSize', 'u_starMinSize', 'u_dotOpacity'].map((name) => [name, gl.uniform1f.mock.calls.find((c: unknown[]) => c[0] === `loc:${name}`)?.[1]])
      );
    };
    const dotSizesOverride = { minSize: 3, maxSize: 9, starMinSize: 0, opacity: 0.4 };

    it('uses the sizes and strength the camera mode asks for', () => {
      expect(drawWith({ dotSizesOverride })).toEqual({ u_minSize: 3, u_maxSize: 9, u_starMinSize: 0, u_dotOpacity: 0.4 });
    });

    it('uses the settings at full strength when the mode asks for nothing', () => {
      expect(drawWith({})).toEqual({ u_minSize: 21, u_maxSize: 22, u_starMinSize: 21, u_dotOpacity: 1 });
      expect(drawWith({ cameraType: CameraType.DEFAULT })).toEqual({ u_minSize: 11, u_maxSize: 12, u_starMinSize: 13, u_dotOpacity: 1 });
    });

    it('draws the regular dots while a picture is captured', () => {
      expect(drawWith({ dotSizesOverride }, true)).toEqual({ u_minSize: 21, u_maxSize: 22, u_starMinSize: 21, u_dotOpacity: 1 });
    });
  });

  describe('drawPickingToScreen_', () => {
    const matrix = new Float32Array(16);

    const setup = (cameraType: CameraType) => {
      const gl = makeGl();
      const cam = { cameraType, getCamPos: () => [1, 2, 3], flatMapPanX: 7, flatMapZoom: 8, polarViewZoom: 9 };

      dots.programs = {
        ...dots.programs,
        picking: { program: 'pickProg', uniforms: names(), vao: 'pickVao' },
        dots: { ...dots.programs.dots, program: 'dotsProg' },
      };
      dots.sensorEcef = [4, 5, 6];
      dots.ecefToEnu = new Float32Array(9);
      vi.spyOn(ServiceLocator, 'getMainCamera').mockReturnValue(cam as never);
      vi.spyOn(ServiceLocator, 'getTimeManager').mockReturnValue({ gmst: 1.5 } as never);
      vi.spyOn(dots, 'setStarRangeUniforms_').mockImplementation(() => undefined);
      vi.spyOn(dots, 'setPlanetRangeUniforms_').mockImplementation(() => undefined);

      return gl;
    };

    const uniformCall = (gl: AnyDots, fn: string, name: string) => gl[fn].mock.calls.find((c: unknown[]) => c[0] === `loc:${name}`);

    it('draws the picking program for the flat map and restores the visual program', () => {
      const gl = setup(CameraType.FLAT_MAP);

      dots.drawPickingToScreen_(gl, matrix, 55);
      expect(gl.useProgram.mock.calls.map((c: unknown[]) => c[0])).toEqual(['pickProg', 'dotsProg']);
      expect(uniformCall(gl, 'uniform3fv', 'worldOffset')![1]).toEqual([0, 0, 0]);
      expect(uniformCall(gl, 'uniform1i', 'u_flatMapMode')![1]).toBe(1);
      expect(uniformCall(gl, 'uniform1i', 'u_polarViewMode')![1]).toBe(0);
      expect(uniformCall(gl, 'uniform1f', 'u_flatMapCenterX')![1]).toBe(7);
      expect(uniformCall(gl, 'uniform1f', 'u_flatMapZoom')![1]).toBe(8);
      expect(uniformCall(gl, 'uniform1f', 'logDepthBufFC')![1]).toBe(0);
      expect(gl.drawArrays).toHaveBeenCalledWith('POINTS', 0, 55);
      expect(gl.bindVertexArray.mock.calls.map((c: unknown[]) => c[0])).toEqual(['pickVao', null]);
    });

    it('uses the polar view uniforms for the polar camera', () => {
      const gl = setup(CameraType.POLAR_VIEW);

      dots.drawPickingToScreen_(gl, matrix, 3);
      expect(uniformCall(gl, 'uniform1i', 'u_polarViewMode')![1]).toBe(1);
      expect(uniformCall(gl, 'uniform3fv', 'worldOffset')![1]).toEqual([0, 0, 0]);
      expect(uniformCall(gl, 'uniform3fv', 'u_sensorEcef')![1]).toEqual([4, 5, 6]);
      expect(uniformCall(gl, 'uniform1f', 'u_polarZoom')![1]).toBe(9);
      expect(uniformCall(gl, 'uniform1f', 'logDepthBufFC')![1]).toBe(0);
      expect(uniformCall(gl, 'uniform1f', 'u_flatMapZoom')).toBeUndefined();
    });

    it('uses the scene world shift and the depth-buffer constant for a 3D camera', () => {
      const gl = setup(CameraType.DEFAULT);

      vi.spyOn(Scene, 'getInstance').mockReturnValue({ worldShift: [9, 8, 7] } as never);
      dots.drawPickingToScreen_(gl, matrix, 3);
      expect(uniformCall(gl, 'uniform3fv', 'worldOffset')![1]).toEqual([9, 8, 7]);
      expect(uniformCall(gl, 'uniform1i', 'u_flatMapMode')![1]).toBe(0);
      expect(uniformCall(gl, 'uniform1f', 'u_gmst')![1]).toBe(dots.cruncherGmst);
      expect(uniformCall(gl, 'uniform1f', 'u_currentGmst')![1]).toBe(1.5);
      expect(uniformCall(gl, 'uniform1f', 'logDepthBufFC')![1]).not.toBe(0);
    });

    it('falls back to a zero world shift when the scene has none', () => {
      const gl = setup(CameraType.DEFAULT);

      vi.spyOn(Scene, 'getInstance').mockReturnValue({ worldShift: undefined } as never);
      dots.drawPickingToScreen_(gl, matrix, 3);
      expect(uniformCall(gl, 'uniform3fv', 'worldOffset')![1]).toEqual([0, 0, 0]);
    });
  });

  describe('diagnosePicking', () => {
    const setup = (statusOk: boolean) => {
      const gl = makeGl();

      gl.checkFramebufferStatus.mockReturnValue(statusOk ? 'FRAMEBUFFER_COMPLETE' : 0x8cd6);
      gl.drawingBufferWidth = 100;
      gl.drawingBufferHeight = 50;
      gl.readPixels.mockImplementation((_x: number, _y: number, _w: number, _h: number, _f: unknown, _t: unknown, out: Uint8Array) => out);
      vi.spyOn(ServiceLocator, 'getRenderer').mockReturnValue({
        gl,
        domElement: { getBoundingClientRect: () => ({ left: 1, top: 2, width: 3, height: 4 }), width: 100, height: 50, clientWidth: 100, clientHeight: 50 },
      } as never);
      vi.spyOn(ServiceLocator, 'getScene').mockReturnValue({ frameBuffers: { gpuPicking: 'fb' } } as never);
      vi.spyOn(console, 'log').mockImplementation(() => undefined);

      return gl;
    };

    it('reports a complete framebuffer, five probes and unbinds the framebuffer', () => {
      const gl = setup(true);
      const out = dots.diagnosePicking() as string;

      expect(out).toContain('FB status: COMPLETE');
      expect(out).toContain('drawingBuffer: 100x50');
      expect(out).toContain('center (50,25)');
      expect(out).toContain('BR (99,0)');
      expect(gl.readPixels).toHaveBeenCalledTimes(5);
      expect(gl.bindFramebuffer.mock.calls[0][1]).toBe('fb');
      expect(gl.bindFramebuffer.mock.calls.at(-1)).toEqual(['FRAMEBUFFER', null]);
      expect(console.log).toHaveBeenCalledWith(out);
    });

    it('reports an incomplete framebuffer status in hex', () => {
      setup(false);
      expect(dots.diagnosePicking()).toContain('FB status: 0x8cd6');
    });
  });

  describe('setDotsHighlighted', () => {
    beforeEach(() => {
      vi.spyOn(dots, 'updateSizeBuffer').mockImplementation(() => undefined);
      dots.sizeData = new Int8Array(10);
    });

    it('adds new highlights and refreshes the size buffer once', () => {
      dots.setDotsHighlighted([
        [1, true],
        [2, true],
      ]);
      expect(dots.highlightedDots_.has(1)).toBe(true);
      expect(dots.highlightedDots_.has(2)).toBe(true);
      expect(dots.updateSizeBuffer).toHaveBeenCalledTimes(1);
      expect(dots.updateSizeBuffer).toHaveBeenCalledWith(10);
    });

    it('removes highlights', () => {
      dots.highlightedDots_.add(4);
      dots.setDotsHighlighted([[4, false]]);
      expect(dots.highlightedDots_.has(4)).toBe(false);
      expect(dots.updateSizeBuffer).toHaveBeenCalledTimes(1);
    });

    it('skips the refresh when nothing changes', () => {
      dots.highlightedDots_.add(4);
      dots.setDotsHighlighted([
        [4, true],
        [5, false],
      ]);
      expect(dots.updateSizeBuffer).not.toHaveBeenCalled();
    });

    it('updates the set but skips the refresh while there is no size buffer', () => {
      dots.sizeData = null;
      dots.setDotsHighlighted([[8, true]]);
      expect(dots.highlightedDots_.has(8)).toBe(true);
      expect(dots.updateSizeBuffer).not.toHaveBeenCalled();
    });
  });

  describe('interpolatePositionsOfOemSatellites', () => {
    const makeOem = (id: number, pv: number[] | null): OemSatellite => {
      const oem = Object.create(OemSatellite.prototype) as AnyDots;

      oem.id = id;
      oem.updatePosAndVel = vi.fn(() => pv);

      return oem;
    };

    beforeEach(() => {
      dots.positionData = new Float32Array(30);
      dots.velocityData = new Float32Array(30);
      vi.spyOn(ServiceLocator, 'getTimeManager').mockReturnValue({ simulationTimeObj: new Date(5000) } as never);
    });

    const withCatalog = (ids: number[], cache: Record<number, unknown>) =>
      vi.spyOn(ServiceLocator, 'getCatalogManager').mockReturnValue({ oemSatelliteIds: ids, objectCache: cache } as never);

    it('returns before the cruncher has produced data', () => {
      const oem = makeOem(1, [1, 2, 3, 4, 5, 6]);

      withCatalog([1], { 1: oem });
      dots.positionData = null;
      dots.interpolatePositionsOfOemSatellites();
      expect(oem.updatePosAndVel).not.toHaveBeenCalled();
    });

    it('writes position and velocity for each occupied OEM slot at the simulation time in seconds', () => {
      const oem = makeOem(2, [1, 2, 3, 4, 5, 6]);

      withCatalog([2], { 2: oem });
      dots.interpolatePositionsOfOemSatellites();
      expect(oem.updatePosAndVel).toHaveBeenCalledWith(5);
      expect(Array.from(dots.positionData.slice(6, 9))).toEqual([1, 2, 3]);
      expect(Array.from(dots.velocityData.slice(6, 9))).toEqual([4, 5, 6]);
    });

    it('skips empty slots, non-OEM objects and objects that cannot be propagated', () => {
      const unpropagated = makeOem(3, null);

      withCatalog([1, 2, 3], { 2: { id: 2, updatePosAndVel: vi.fn() }, 3: unpropagated });
      dots.interpolatePositionsOfOemSatellites();
      expect(unpropagated.updatePosAndVel).toHaveBeenCalledTimes(1);
      expect(dots.positionData.every((v: number) => v === 0)).toBe(true);
    });
  });
});
