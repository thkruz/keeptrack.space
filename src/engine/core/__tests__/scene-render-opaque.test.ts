import { CameraType } from '@app/engine/camera/camera-type';
import { FocusTarget } from '@app/engine/core/focus-target';
import { SolarBody } from '@app/engine/core/interfaces';
import { Scene } from '@app/engine/core/scene';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { EventBus } from '@app/engine/events/event-bus';
import { PoliticalMap } from '@app/engine/rendering/draw-manager/political-map';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { vi } from 'vitest';

/* eslint-disable @typescript-eslint/no-explicit-any */
describe('Scene.renderOpaque', () => {
  let scene: any;
  let sm: any;
  let saved: Record<string, unknown>;
  let calls: string[];
  let renderer: any;
  let politicalUpdate: ReturnType<typeof vi.fn>;
  let selectedSat: number | undefined;

  const camera = (cameraType = CameraType.CURRENT, camDistBuffer = 100) =>
    ({
      cameraType,
      projectionMatrix: 'proj',
      matrixWorldInverse: 'view',
      state: { camDistBuffer },
      getDistFromEarth: () => 12345,
    }) as any;

  const spy = (obj: any, name: string, label = name) =>
    vi.spyOn(obj, name).mockImplementation((() => {
      calls.push(label);
    }) as never);

  beforeEach(() => {
    setupStandardEnvironment();
    scene = ServiceLocator.getScene() as unknown as Scene;
    sm = (globalThis as any).settingsManager;
    saved = {
      isDrawPoliticalMap: sm.isDrawPoliticalMap,
      isDrawPoliticalLabels: sm.isDrawPoliticalLabels,
      isDrawEarth: sm.isDrawEarth,
      modelsOnSatelliteViewOverride: sm.modelsOnSatelliteViewOverride,
      nearZoomLevel: sm.nearZoomLevel,
      centerBody: sm.centerBody,
    };
    sm.isDrawPoliticalMap = false;
    sm.isDrawPoliticalLabels = false;
    sm.isDrawEarth = true;
    sm.modelsOnSatelliteViewOverride = false;
    sm.nearZoomLevel = 500;
    sm.centerBody = SolarBody.Earth;

    calls = [];
    selectedSat = undefined;
    scene.isEarthSurfaceDrawnInBackground_ = false;
    scene.isSceneryTargetActive_ = false;
    scene.deepSpaceSatellites = {};
    renderer = {
      projectionCameraMatrix: 'pcm',
      domElement: { height: 900 },
      postProcessingManager: { curBuffer: 'buf' },
      meshManager: { drawWithThree: vi.fn(() => calls.push('mesh')) },
    };

    vi.spyOn(EventBus.getInstance().methods, 'shouldSkipEarthDraw').mockReturnValue(false);
    vi.spyOn(EventBus.getInstance().methods, 'shouldSkipSatelliteModels').mockReturnValue(false);
    vi.spyOn(FocusTarget.getInstance(), 'primaryId', 'get').mockImplementation(() => selectedSat ?? -1);

    spy(scene.earth, 'draw', 'earth.draw');
    spy(scene.earth, 'drawAtmosphereOnly', 'earth.atmosphereOnly');
    spy(scene.earth, 'drawAtmospherePass', 'earth.atmospherePass');
    spy(scene.earth, 'drawAuroraPass', 'earth.aurora');
    spy(scene.worldMarkers, 'draw', 'markers');
    spy(scene.countryLabels, 'update', 'labels.update');
    spy(scene.countryLabels, 'draw', 'labels.draw');
    spy(ServiceLocator.getDotsManager(), 'draw', 'dots');
    spy(ServiceLocator.getOrbitManager(), 'draw', 'orbits');
    spy(ServiceLocator.getLineManager(), 'draw', 'lines');
    vi.spyOn(scene, 'endSceneryTarget_').mockImplementation((() => {
      calls.push('endScenery');
    }) as never);
    politicalUpdate = vi.fn(() => calls.push('political'));
    vi.spyOn(PoliticalMap, 'getInstance').mockReturnValue({ update: politicalUpdate } as never);
  });

  afterEach(() => {
    Object.assign(sm, saved);
    vi.restoreAllMocks();
  });

  it('draws the full earth, then resolves scenery, then the overlays in order', () => {
    scene.renderOpaque(renderer, camera());

    expect(calls.filter((c) => c !== 'labels.update')).toEqual(['earth.draw', 'endScenery', 'dots', 'orbits', 'lines', 'markers']);
    expect(scene.earth.draw).toHaveBeenCalledWith('buf');
    expect(scene.earth.drawAtmospherePass).not.toHaveBeenCalled();
  });

  describe('asteroid belt', () => {
    beforeEach(() => {
      scene.asteroidBelt = { draw: vi.fn(() => calls.push('belt')) };
      scene.worldShift = [1, 2, 3];
    });
    afterEach(() => {
      scene.asteroidBelt = null;
      scene.isAsteroidBeltDue_ = false;
    });

    it('is drawn once, after the scenery is resolved and before the dots', () => {
      scene.isAsteroidBeltDue_ = true;
      scene.renderOpaque(renderer, camera());
      scene.renderOpaque(renderer, camera());

      expect(scene.asteroidBelt.draw).toHaveBeenCalledTimes(1);
      expect(scene.asteroidBelt.draw).toHaveBeenCalledWith(expect.anything(), [1, 2, 3], 900);
      expect(calls.filter((c) => c !== 'labels.update').slice(0, 4)).toEqual(['earth.draw', 'endScenery', 'belt', 'dots']);
    });

    it('is not drawn when the background did not draw the solar system', () => {
      scene.renderOpaque(renderer, camera());

      expect(scene.asteroidBelt.draw).not.toHaveBeenCalled();
    });

    it('may be missing', () => {
      scene.asteroidBelt = null;
      scene.isAsteroidBeltDue_ = true;
      scene.renderOpaque(renderer, camera());

      expect(calls).toContain('dots');
    });
  });

  it('draws the Earth and nothing over it in scenery-only mode', () => {
    scene.isSceneryOnly = true;
    try {
      scene.renderOpaque(renderer, camera());
    } finally {
      scene.isSceneryOnly = false;
    }

    expect(calls.filter((c) => c !== 'labels.update')).toEqual(['earth.draw', 'endScenery']);
  });

  it('updates the political map only when borders or labels are on', () => {
    scene.renderOpaque(renderer, camera());
    expect(politicalUpdate).not.toHaveBeenCalled();

    sm.isDrawPoliticalMap = true;
    scene.renderOpaque(renderer, camera());
    expect(politicalUpdate).toHaveBeenCalledTimes(1);

    sm.isDrawPoliticalMap = false;
    sm.isDrawPoliticalLabels = true;
    scene.renderOpaque(renderer, camera());
    expect(politicalUpdate).toHaveBeenCalledTimes(2);
  });

  it('skips every earth draw when a plugin owns the earth, but still draws the dots', () => {
    vi.spyOn(EventBus.getInstance().methods, 'shouldSkipEarthDraw').mockReturnValue(true);
    scene.renderOpaque(renderer, camera());

    expect(calls).toEqual(['endScenery', 'dots', 'orbits', 'lines', 'markers']);
  });

  it('skips the earth when isDrawEarth is false', () => {
    sm.isDrawEarth = false;
    scene.renderOpaque(renderer, camera());

    expect(calls).not.toContain('earth.draw');
    expect(calls).toContain('dots');
  });

  it.each([CameraType.PLANETARIUM, CameraType.ASTRONOMY])('draws the atmosphere only for camera type %s', (type) => {
    scene.isEarthSurfaceDrawnInBackground_ = true;
    scene.renderOpaque(renderer, camera(type));

    expect(scene.earth.drawAtmosphereOnly).toHaveBeenCalledWith('buf');
    expect(scene.earth.drawAtmospherePass).not.toHaveBeenCalled();
    expect(scene.earth.draw).not.toHaveBeenCalled();
  });

  it('draws only the atmosphere shell at double intensity and the aurora when the background drew the surface', () => {
    scene.isEarthSurfaceDrawnInBackground_ = true;
    scene.renderOpaque(renderer, camera());

    expect(scene.earth.drawAtmospherePass).toHaveBeenCalledWith('buf', 2.0);
    expect(scene.earth.drawAuroraPass).toHaveBeenCalledWith('buf');
    expect(scene.earth.draw).not.toHaveBeenCalled();
  });

  describe('country labels', () => {
    beforeEach(() => {
      sm.isDrawPoliticalLabels = true;
    });

    it('updates and draws them in a 3D globe view', () => {
      scene.renderOpaque(renderer, camera());

      expect(scene.countryLabels.update).toHaveBeenCalledWith(12345, expect.any(Number));
      expect(scene.countryLabels.draw).toHaveBeenCalledTimes(1);
      expect((scene.countryLabels.draw as any).mock.calls[0][0]).toBe('pcm');
      expect((scene.countryLabels.draw as any).mock.calls[0][3]).toBe('buf');
    });

    it('is off when the setting is off', () => {
      sm.isDrawPoliticalLabels = false;
      scene.renderOpaque(renderer, camera());
      expect(scene.countryLabels.draw).not.toHaveBeenCalled();
    });

    it('is off when the earth is hidden', () => {
      sm.isDrawEarth = false;
      scene.renderOpaque(renderer, camera());
      expect(scene.countryLabels.draw).not.toHaveBeenCalled();
    });

    it.each([CameraType.PLANETARIUM, CameraType.ASTRONOMY])('is off for camera type %s', (type) => {
      scene.renderOpaque(renderer, camera(type));
      expect(scene.countryLabels.draw).not.toHaveBeenCalled();
    });

    it('is off when a plugin owns the earth draw', () => {
      vi.spyOn(EventBus.getInstance().methods, 'shouldSkipEarthDraw').mockReturnValue(true);
      scene.renderOpaque(renderer, camera());
      expect(scene.countryLabels.draw).not.toHaveBeenCalled();
    });
  });

  describe('satellite model', () => {
    it('is not drawn with no satellite selected', () => {
      scene.renderOpaque(renderer, camera());
      expect(renderer.meshManager.drawWithThree).not.toHaveBeenCalled();
    });

    it('is drawn when a satellite is selected and the camera is close', () => {
      selectedSat = 5;
      scene.renderOpaque(renderer, camera(CameraType.CURRENT, 400));

      expect(renderer.meshManager.drawWithThree).toHaveBeenCalledWith(expect.objectContaining({ projection: 'proj', view: 'view' }));
    });

    it('is drawn for satellite id 0', () => {
      selectedSat = 0;
      scene.renderOpaque(renderer, camera(CameraType.CURRENT, 400));
      expect(renderer.meshManager.drawWithThree).toHaveBeenCalledTimes(1);
    });

    it('is not drawn when the camera is too far away', () => {
      selectedSat = 5;
      scene.renderOpaque(renderer, camera(CameraType.CURRENT, 900));
      expect(renderer.meshManager.drawWithThree).not.toHaveBeenCalled();
    });

    it('is not drawn when the models override is on', () => {
      selectedSat = 5;
      sm.modelsOnSatelliteViewOverride = true;
      scene.renderOpaque(renderer, camera(CameraType.CURRENT, 400));
      expect(renderer.meshManager.drawWithThree).not.toHaveBeenCalled();
    });

    it('is not drawn when a plugin skips satellite models', () => {
      selectedSat = 5;
      vi.spyOn(EventBus.getInstance().methods, 'shouldSkipSatelliteModels').mockReturnValue(true);
      scene.renderOpaque(renderer, camera(CameraType.CURRENT, 400));
      expect(renderer.meshManager.drawWithThree).not.toHaveBeenCalled();
    });

    it('is drawn at any distance when a deep-space satellite is centered', () => {
      sm.centerBody = 'DSS-1';
      scene.deepSpaceSatellites = { 'DSS-1': {} };
      scene.renderOpaque(renderer, camera(CameraType.CURRENT, 900));
      expect(renderer.meshManager.drawWithThree).toHaveBeenCalledTimes(1);
    });

    it('is not drawn at any distance for a deep-space satellite with the override on', () => {
      sm.centerBody = 'DSS-1';
      sm.modelsOnSatelliteViewOverride = true;
      scene.deepSpaceSatellites = { 'DSS-1': {} };
      scene.renderOpaque(renderer, camera(CameraType.CURRENT, 10));
      expect(renderer.meshManager.drawWithThree).not.toHaveBeenCalled();
    });
  });
});
