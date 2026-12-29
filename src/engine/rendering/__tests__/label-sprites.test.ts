/* eslint-disable dot-notation */
import { CameraType } from '@app/engine/camera/camera-type';
import { settingsManager } from '@app/engine/core/engine-settings';
import { Scene } from '@app/engine/core/scene';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { PoliticalMap } from '@app/engine/rendering/draw-manager/political-map';
import { RADIUS_OF_EARTH } from '@ootk/src/main';
import { mat4 } from 'gl-matrix';
import { CountryLabelManager } from '../draw-manager/country-label-manager';
import { WorldMarkers } from '../draw-manager/world-markers';
import { SatLabelManager } from '../sat-label-manager';
import type { SpriteStyle } from '../three/sprite-types';

const SIZE = { drawingBufferWidth: 1000, drawingBufferHeight: 500 };

describe('labels and markers with three.js', () => {
  let groups: { style: SpriteStyle; anchors: number[][]; tints: number[][]; quads: number[][] }[];
  let camera: { cameraType: CameraType; flatMapPanX: number };
  const rounded = (values: number[]) => values.map((v) => Math.round(v * 1e4) / 1e4 + 0);

  beforeEach(() => {
    groups = [];
    camera = { cameraType: CameraType.FIXED_TO_EARTH, flatMapPanX: 0 };
    const sprites = {
      begin: (style: SpriteStyle) => {
        const group = { style, anchors: [] as number[][], tints: [] as number[][], quads: [] as number[][] };

        groups.push(group);

        return {
          anchor: (...args: number[]) => group.anchors.push(rounded(args)),
          tint: (...args: number[]) => group.tints.push(rounded(args)),
          quad: (...args: number[]) => group.quads.push(rounded(args)),
        };
      },
    };

    vi.spyOn(ServiceLocator, 'getRenderer').mockReturnValue({ threeHost: { sprites } } as never);
    vi.spyOn(ServiceLocator, 'getMainCamera').mockReturnValue(camera as never);
    vi.spyOn(ServiceLocator, 'getTimeManager').mockReturnValue({ gmst: Math.PI / 2 } as never);
    vi.spyOn(ServiceLocator, 'getViewportManager').mockReturnValue(null as never);
    vi.spyOn(Scene, 'getInstance').mockReturnValue({ worldShift: [10, 20, 30] } as never);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe('SatLabelManager', () => {
    const satellites = (positions: number[], extraX = 0) => {
      const manager = new SatLabelManager();

      vi.spyOn(ServiceLocator, 'getDotsManager').mockReturnValue({ positionData: new Float32Array(positions), cruncherGmst: 0 } as never);
      Object.assign(manager, {
        viewport_: SIZE,
        isReady_: true,
        maxInstances_: 32,
        extraStart_: 32,
        satPositionData_: new Float32Array(120),
        glyphIndexData_: new Float32Array(40),
        charOffsetData_: new Float32Array(40),
        tintData_: new Float32Array(120).fill(1),
        glyphImage_: { canvas: {}, minAlpha: 0.1 },
      });
      if (extraX) {
        manager['extraCount_'] = 1;
        manager['satPositionData_'].set([extraX, 0, 0], 96);
      }

      return manager;
    };

    it('puts one quad per character next to the shifted position', () => {
      const manager = satellites([7000, 0, 0]);

      manager.updateLabels([0], ['12']);
      manager.draw(mat4.create(), null);

      expect(groups).toHaveLength(1);
      expect(groups[0].style.depth).toBe('write');
      expect(groups[0].anchors).toEqual([[7010, 20, 30, 0]]);
      expect(groups[0].quads).toEqual([
        [0.0104, -0.013, 0.013, 0.026, 0.1, 0, 0.2, 0.1],
        [0.0176, -0.013, 0.013, 0.026, 0.2, 0, 0.3, 0.1],
      ]);
    });

    it('turns objects on the ground with the Earth since the last position update', () => {
      const manager = satellites([6378, 0, 0]);

      manager.updateLabels([0], ['1']);
      manager.draw(mat4.create(), null);

      expect(groups[0].anchors).toEqual([[10, 6398, 30, 0]]);
    });

    it('draws catalog numbers over everything in other views, and names behind the Earth', () => {
      camera.cameraType = CameraType.FIXED_TO_SAT_LVLH;
      const manager = satellites([7000, 0, 0], 8000);

      manager.updateLabels([0], ['1']);
      manager.draw(mat4.create(), null);

      expect(groups.map((g) => g.style.depth)).toEqual(['none', 'write']);
      expect(groups[1].anchors).toEqual([[8010, 20, 30, 150]]);
    });

    it('skips names without a position', () => {
      satellites([], 1e9).draw(mat4.create(), null);

      expect(groups[0].quads).toEqual([]);
    });

    it('places labels on the flat map without the world shift, and none that are too far away', () => {
      camera.cameraType = CameraType.FLAT_MAP;
      const manager = satellites([0, 7000, 0, 2e7, 0, 0], 8000);

      manager.updateLabels([0, 1], ['1', '2']);
      manager.draw(mat4.create(), null);

      const [[x, y, z, pull]] = groups[0].anchors;

      expect(groups.map((g) => g.style.depth)).toEqual(['none', 'none']);
      expect(x).toBeCloseTo((Math.PI / 2) * RADIUS_OF_EARTH, 1);
      expect(y).toBeCloseTo(0, 6);
      expect(z).toBeCloseTo((7000 - RADIUS_OF_EARTH) / 1000, 3);
      expect(pull).toBe(0);
      expect(groups[0].quads).toHaveLength(1);
      expect(groups[1].anchors[0][3]).toBe(0);
    });
  });

  it('WorldMarkers keep their size in pixels in a smaller pane', () => {
    const markers = new WorldMarkers();

    vi.spyOn(ServiceLocator, 'getViewportManager').mockReturnValue({ activePane: { x: 0, y: 0, width: 520, height: 260 } } as never);
    markers.init(SIZE);
    settingsManager.observerMarkerLla = { lat: 90, lon: 0 } as never;
    settingsManager.isDrawSelectionGlow = false;
    markers.draw(mat4.create(), [1, 2, 3], null);
    settingsManager.observerMarkerLla = null as never;

    expect(groups).toHaveLength(1);
    expect(groups[0].style).toEqual({ look: 'pin', depth: 'test' });
    expect(groups[0].quads).toEqual([[-0.05, -0.1, 0.1, 0.2]]);
    expect(groups[0].anchors[0][2]).toBeCloseTo(6356.752 + 40 + 3, 1);
  });

  it('initializes all sprite sources with dimensions alone', () => {
    const satellites = new SatLabelManager();
    const countries = new CountryLabelManager();

    satellites.init(SIZE, 2);
    countries.init(SIZE);
    countries.draw(mat4.create(), null, 0, null);
    countries['instanceCount_'] = 1;
    countries.draw(mat4.create(), null, 0, null);
    expect(groups).toHaveLength(0);
    countries['atlasImage_'] = { canvas: {} as never, minAlpha: 0.05 };
    countries['instanceData_'].set([10, 20, 30, 0, 0, 1, 1, 2]);
    countries.draw(mat4.create(), null, 0, null);
    expect(groups[0].anchors).toEqual([[10, 20, 30, 150]]);
    expect(groups[0].quads[0].slice(0, 4)).toEqual([-0.012, -0.012, 0.024, 0.024]);
  });

  it('CountryLabelManager turns the labels with the Earth and centers them', () => {
    const manager = new CountryLabelManager();

    Object.assign(manager, { viewport_: SIZE, isReady_: true, instanceCount_: 1, atlasImage_: { canvas: {}, minAlpha: 0.05 } });
    manager['instanceData_'].set([6400, 0, 0, 0, 0.25, 0.5, 0.75, 5]);
    manager.draw(mat4.create(), [1, 2, 3], Math.PI / 2, null);

    expect(groups[0].style.depth).toBe('test');
    expect(groups[0].anchors).toEqual([[1, 6402, 3, 150]]);
    expect(groups[0].quads).toEqual([[-0.03, -0.012, 0.06, 0.024, 0, 0.25, 0.5, 0.75]]);
  });

  it('CountryLabelManager rebuilds a missing atlas once', () => {
    const manager = new CountryLabelManager();
    const build = vi.spyOn(manager as never as { buildAtlas_: () => void }, 'buildAtlas_').mockImplementation(() => {
      manager['atlasImage_'] = { canvas: {} as never, minAlpha: 0.05 };
    });

    vi.spyOn(PoliticalMap, 'getInstance').mockReturnValue({ labelCountries: [], labelRevision: 3 } as never);
    Object.assign(manager, { viewport_: SIZE, isReady_: true, atlasRevision_: 3, atlasLocale_: 'en' });
    manager.update(20000, 1000);
    manager.update(20000, 2000);

    expect(build).toHaveBeenCalledTimes(1);
  });
});
