/* eslint-disable dot-notation */

import { OemSatellite } from '@app/app/objects/oem-satellite';
import { CameraType } from '@app/engine/camera/camera-type';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { DotsManager } from '@app/engine/rendering/dots-manager';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { vi } from 'vitest';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyDots = any;

describe('DotsManager gates x7', () => {
  let dots: AnyDots;

  beforeEach(() => {
    setupStandardEnvironment();
    dots = new DotsManager();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('converts the exclusive body range into an inclusive shader range', () => {
    expect(dots.bodyRange_()).toEqual([-1, -1]);
    dots.planetDot1 = 4;
    dots.planetDot2 = 4;
    expect(dots.bodyRange_()).toEqual([-1, -1]);
    dots.planetDot2 = 7;
    expect(dots.bodyRange_()).toEqual([4, 6]);
  });

  describe('dot sizes of the view', () => {
    const drawWith = (camera: object, isCapturing = false) => {
      dots.positionData = new Float32Array(12);
      dots.settings_ = { ...dots.settings_, satShader: { minSize: 11, maxSize: 12, starMinSize: 13, minSizePlanetarium: 21, maxSizePlanetarium: 22 } };
      vi.spyOn(ServiceLocator, 'getMainCamera').mockReturnValue({
        cameraType: CameraType.PLANETARIUM,
        satShaderSizes: {},
        dotSizesOverride: null,
        getCamPos: () => [1, 2, 3],
        ...camera,
      } as never);
      const { minSize, maxSize, starMinSize, opacity } = dots.createDotView_(new Float32Array(16), null, isCapturing);

      return { minSize, maxSize, starMinSize, opacity };
    };
    const dotSizesOverride = { minSize: 3, maxSize: 9, starMinSize: 0, opacity: 0.4 };

    it('uses the sizes and strength the camera mode asks for', () => {
      expect(drawWith({ dotSizesOverride })).toEqual({ minSize: 3, maxSize: 9, starMinSize: 0, opacity: 0.4 });
    });

    it('uses the settings at full strength when the mode asks for nothing', () => {
      expect(drawWith({})).toEqual({ minSize: 21, maxSize: 22, starMinSize: 21, opacity: 1 });
      expect(drawWith({ cameraType: CameraType.DEFAULT })).toEqual({ minSize: 11, maxSize: 12, starMinSize: 13, opacity: 1 });
    });

    it('draws the regular dots while a picture is captured', () => {
      expect(drawWith({ dotSizesOverride }, true)).toEqual({ minSize: 21, maxSize: 22, starMinSize: 21, opacity: 1 });
    });
  });

  it.each([
    [CameraType.FLAT_MAP, 'flat'],
    [CameraType.POLAR_VIEW, 'polar'],
    [CameraType.DEFAULT, 'globe'],
  ])('uses the current projection for both color and ID draws in mode %s', (cameraType, mode) => {
    dots.positionData = new Float32Array(12);
    dots.settings_ = settingsManager;
    vi.spyOn(ServiceLocator, 'getMainCamera').mockReturnValue({ cameraType, satShaderSizes: {}, getCamPos: () => [1, 2, 3] } as never);
    expect(dots.createDotView_(new Float32Array(16), null, false).mode).toBe(mode);
  });

  it('reports whether the Three.js picker can serve requests', () => {
    expect(JSON.parse(dots.diagnosePicking())).toMatchObject({ backend: 'three', canPick: false });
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
