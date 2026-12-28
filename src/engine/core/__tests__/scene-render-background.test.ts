import { CameraType } from '@app/engine/camera/camera-type';
import { FocusTarget } from '@app/engine/core/focus-target';
import { SolarBody } from '@app/engine/core/interfaces';
import { Scene } from '@app/engine/core/scene';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { EventBus } from '@app/engine/events/event-bus';
import { EventBusEvent } from '@app/engine/events/event-bus-events';
import { CelestialBody } from '@app/engine/rendering/draw-manager/celestial-bodies/celestial-body';
import { systemCompanionsOf } from '@app/engine/rendering/draw-manager/celestial-bodies/planet-moon-systems';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { vi } from 'vitest';

/* eslint-disable @typescript-eslint/no-explicit-any */
describe('Scene.renderBackground', () => {
  let scene: any;
  let sm: any;
  let saved: Record<string, unknown>;
  let calls: string[];
  let renderer: any;
  let bodies: Record<string, any>;
  let selectedSat: number | undefined;
  let camDistBuffer: number;
  let customBackground: boolean;
  let isSecondaryPass: boolean;
  let sunPotentiallyVisible: boolean;

  const camera = (cameraType = CameraType.CURRENT) => ({ cameraType, projectionMatrix: 'proj', matrixWorldInverse: 'view' }) as any;
  const log = (label: string) =>
    vi.fn(() => {
      calls.push(label);
    });
  const makeBody = (id: string, withOcclusion = true) => {
    const body: any = { draw: vi.fn(() => calls.push(`${id}.draw`)) };

    if (withOcclusion) {
      body.addOccluder = vi.fn(() => {
        calls.push(id + '.occlusion');
        return true;
      });
    }

    return body;
  };

  beforeEach(() => {
    setupStandardEnvironment();
    scene = ServiceLocator.getScene() as unknown as Scene;
    sm = (globalThis as any).settingsManager;
    saved = {
      isDrawLess: sm.isDrawLess,
      isDrawSun: sm.isDrawSun,
      isDisableGodrays: sm.isDisableGodrays,
      isDisablePlanets: sm.isDisablePlanets,
      isDrawEarth: sm.isDrawEarth,
      centerBody: sm.centerBody,
      modelsOnSatelliteViewOverride: sm.modelsOnSatelliteViewOverride,
      nearZoomLevel: sm.nearZoomLevel,
    };
    sm.isDrawLess = false;
    sm.isDrawSun = true;
    sm.isDisableGodrays = false;
    sm.isDisablePlanets = false;
    sm.isDrawEarth = true;
    sm.centerBody = SolarBody.Earth;
    sm.modelsOnSatelliteViewOverride = false;
    sm.nearZoomLevel = 500;

    calls = [];
    selectedSat = undefined;
    camDistBuffer = 100;
    customBackground = false;
    isSecondaryPass = false;
    sunPotentiallyVisible = true;
    bodies = {};
    scene.isEarthSurfaceDrawnInBackground_ = true;
    scene.isSceneryTargetActive_ = false;
    scene.drawTimeArray = new Array(150).fill(16);
    scene.asteroidBelt = null;

    renderer = {
      dt: 16,
      projectionCameraMatrix: 'pcm',
      postProcessingManager: { curBuffer: 'initial' },
      meshManager: {
        addOccluder: vi.fn(() => {
          calls.push('mesh.occlusion');
          return true;
        }),
        isDrawable: false,
        currentMeshObject: { id: -1, model: null },
      },
    };

    vi.spyOn(scene, 'updateVisualsBasedOnPerformance_').mockImplementation((() => {
      calls.push('perf');
    }) as never);
    vi.spyOn(scene, 'beginSceneryTarget_').mockReturnValue(false);
    vi.spyOn(scene, 'getBodyById').mockImplementation(((id: string) => {
      if (id === SolarBody.Earth) {
        return scene.earth;
      }

      return bodies[id] ?? null;
    }) as never);
    vi.spyOn(EventBus.getInstance().methods, 'renderCustomBackground').mockImplementation(() => customBackground);
    vi.spyOn(EventBus.getInstance(), 'emit').mockImplementation(((evt: unknown) => {
      calls.push(`emit:${String(evt)}`);
    }) as never);
    vi.spyOn(ServiceLocator, 'getViewportManager').mockImplementation((() => ({ isSecondaryRenderPass: () => isSecondaryPass })) as never);
    vi.spyOn(ServiceLocator, 'getMainCamera').mockImplementation((() => ({ state: { camDistBuffer } })) as never);
    vi.spyOn(FocusTarget.getInstance(), 'primaryId', 'get').mockImplementation(() => selectedSat ?? -1);

    vi.spyOn(scene.sun, 'surface').mockReturnValue({} as never);
    vi.spyOn(scene.sun, 'drawWithThree').mockImplementation(() => {
      calls.push('sun.disc');
      return true;
    });
    scene.godrays = {
      isSunPotentiallyVisible: vi.fn(() => sunPotentiallyVisible),
      drawWithThree: vi.fn(() => {
        calls.push('godrays.composite');
        return true;
      }),
    };
    vi.spyOn(scene.skybox, 'render').mockImplementation(((fb: unknown) => {
      calls.push(`skybox:${String(fb)}`);
    }) as never);
    vi.spyOn(scene.earth, 'drawSurfacePass').mockImplementation((() => {
      calls.push('earth.surface');
    }) as never);
    vi.spyOn(scene.earth, 'addOccluder').mockImplementation(() => {
      calls.push('earth.occlusion');
      return true;
    });
  });

  afterEach(() => {
    Object.assign(sm, saved);
    vi.restoreAllMocks();
  });

  describe('draw time tracking', () => {
    it('pushes the capped frame time and keeps 150 samples', () => {
      renderer.dt = 500;
      scene.renderBackground(renderer, camera());

      expect(scene.drawTimeArray).toHaveLength(150);
      expect(scene.drawTimeArray[149]).toBe(100);
    });

    it('averages the window', () => {
      renderer.dt = 31;
      scene.renderBackground(renderer, camera());

      expect(scene.averageDrawTime).toBeCloseTo((149 * 16 + 31) / 150, 6);
    });

    it('grows the window below 150 samples without shifting', () => {
      scene.drawTimeArray = [10, 20];
      renderer.dt = 30;
      scene.renderBackground(renderer, camera());

      expect(scene.drawTimeArray).toEqual([10, 20, 30]);
      expect(scene.averageDrawTime).toBe(20);
    });

    it('runs the performance check before anything draws', () => {
      scene.renderBackground(renderer, camera());
      expect(calls[0]).toBe('perf');
    });
  });

  describe('custom background', () => {
    it('returns early when a plugin handled the background', () => {
      customBackground = true;
      scene.isEarthSurfaceDrawnInBackground_ = true;
      scene.renderBackground(renderer, camera());

      expect(scene.isEarthSurfaceDrawnInBackground_).toBe(false);
      expect(calls).toEqual(['perf']);
      expect(scene.beginSceneryTarget_).not.toHaveBeenCalled();
      expect(renderer.postProcessingManager.curBuffer).toBe('initial');
    });

    it.each(['a custom background', 'draw-less mode'])('forgets the model the globe drew in its scenery, for %s', (mode) => {
      customBackground = mode === 'a custom background';
      sm.isDrawLess = !customBackground;
      scene.isModelInScenery_ = true;
      scene.renderBackground(renderer, camera());

      expect(scene.isModelInScenery_).toBe(false);
    });
  });

  describe('draw-less mode', () => {
    it('skips the scenery target and every body, leaving the canvas buffer', () => {
      sm.isDrawLess = true;
      scene.renderBackground(renderer, camera());

      expect(scene.beginSceneryTarget_).not.toHaveBeenCalled();
      expect(calls).toEqual(['perf']);
      expect(renderer.postProcessingManager.curBuffer).toBeNull();
    });
  });

  describe('scenery target', () => {
    it('activates HDR without handing a framebuffer to legacy consumers', () => {
      scene.beginSceneryTarget_.mockReturnValue(true);
      scene.sceneryTarget = { renderTarget: 'sceneryTarget', jitter: null, setFrame: vi.fn() };
      scene.renderBackground(renderer, camera());

      expect(scene.sceneryTarget.setFrame).toHaveBeenCalledTimes(1);
      expect(scene.isSceneryTargetActive_).toBe(true);
      expect(renderer.postProcessingManager.curBuffer).toBeNull();
      expect(calls).toContain('godrays.composite');
      expect(calls).toContain('skybox:null');
    });

    it('deactivates a stale target when the new pass does not begin one', () => {
      scene.isSceneryTargetActive_ = true;
      scene.renderBackground(renderer, camera());

      expect(scene.isSceneryTargetActive_).toBe(false);
      expect(renderer.postProcessingManager.curBuffer).toBeNull();
    });
  });

  describe('sun and godrays', () => {
    it('collects occluders and composites rays before the skybox', () => {
      scene.renderBackground(renderer, camera());

      expect(calls).toEqual(['perf', 'earth.occlusion', 'godrays.composite', 'skybox:null', 'earth.surface', 'emit:' + EventBusEvent.drawOptionalScenery]);
    });

    it('draws nothing of the sun chain when the sun is off', () => {
      sm.isDrawSun = false;
      scene.renderBackground(renderer, camera());

      expect(calls.some((c) => c.startsWith('sun.') || c.startsWith('godrays.'))).toBe(false);
      expect(calls).toContain('skybox:null');
    });

    it('draws no sun in a secondary viewport pass', () => {
      isSecondaryPass = true;
      scene.renderBackground(renderer, camera());

      expect(calls.some((c) => c.startsWith('sun.') || c.startsWith('godrays.'))).toBe(false);
    });

    it('treats a missing viewport manager as the main pass', () => {
      (ServiceLocator.getViewportManager as any).mockReturnValue(undefined);
      scene.renderBackground(renderer, camera());

      expect(calls).toContain('godrays.composite');
    });

    it('degrades to the plain sun path with godrays disabled and runs no occlusion', () => {
      sm.isDisableGodrays = true;
      scene.renderBackground(renderer, camera());

      expect(calls).toContain('sun.disc');
      expect(calls).not.toContain('earth.occlusion');
      expect(scene.godrays.isSunPotentiallyVisible).not.toHaveBeenCalled();
      expect(scene.godrays.drawWithThree).not.toHaveBeenCalled();
    });

    it('draws the plain disc while the effect is warming up', () => {
      scene.godrays.drawWithThree.mockReturnValue(false);
      scene.renderBackground(renderer, camera());
      expect(calls).toContain('sun.disc');
    });

    it('degrades to the plain sun path when godrays was never initialized', () => {
      scene.godrays = null;
      scene.renderBackground(renderer, camera());

      expect(calls).toContain('sun.disc');
      expect(calls).not.toContain('earth.occlusion');
      expect(calls.some((c) => c.startsWith('godrays.'))).toBe(false);
    });

    it('skips the whole sun chain when the sun is off screen', () => {
      sunPotentiallyVisible = false;
      scene.beginSceneryTarget_.mockReturnValue(true);
      scene.sceneryTarget = { renderTarget: 'sceneryTarget', jitter: null, setFrame: vi.fn() };
      scene.renderBackground(renderer, camera());

      expect(calls.some((c) => c.startsWith('sun.') || c.startsWith('godrays.') || c.endsWith('.occlusion'))).toBe(false);
      expect(scene.godrays.isSunPotentiallyVisible).toHaveBeenCalledWith('proj', 'view');
      expect(calls).toContain('skybox:null');
    });
  });

  describe('occlusion meshes', () => {
    it('draws the center body occlusion and the moon occlusion when centered on the earth', () => {
      bodies[SolarBody.Moon] = makeBody('moon');
      scene.renderBackground(renderer, camera());

      const occ = calls.filter((c) => c.endsWith('.occlusion'));

      expect(occ).toEqual(['earth.occlusion', 'moon.occlusion']);
      expect(scene.earth.addOccluder).toHaveBeenCalledWith(expect.any(Array));
    });

    it('tolerates a moon without an occlusion mesh entry in the registry', () => {
      bodies[SolarBody.Moon] = undefined;
      scene.renderBackground(renderer, camera());

      expect(calls.filter((c) => c.endsWith('.occlusion'))).toEqual(['earth.occlusion']);
    });

    it.each([CameraType.ASTRONOMY, CameraType.PLANETARIUM])('skips the center-body occlusion for camera type %s', (type) => {
      scene.renderBackground(renderer, camera(type));

      expect(calls).not.toContain('earth.occlusion');
    });

    it('draws the earth occlusion over the sun when centered on the moon', () => {
      sm.centerBody = SolarBody.Moon;
      bodies[SolarBody.Moon] = makeBody('moon');
      scene.renderBackground(renderer, camera());

      expect(calls.filter((c) => c.endsWith('.occlusion'))).toEqual(['moon.occlusion', 'earth.occlusion']);
    });

    it('draws no extra occlusion for another center body without an occlusion mesh', () => {
      sm.centerBody = SolarBody.Mars;
      bodies[SolarBody.Mars] = makeBody('mars', false);
      scene.renderBackground(renderer, camera());

      expect(calls.filter((c) => c.endsWith('.occlusion'))).toEqual([]);
    });

    it('draws a center body occlusion for another planet', () => {
      sm.centerBody = SolarBody.Mars;
      bodies[SolarBody.Mars] = makeBody('mars');
      scene.renderBackground(renderer, camera());

      expect(calls.filter((c) => c.endsWith('.occlusion'))).toEqual(['mars.occlusion']);
    });

    it('draws the satellite mesh occlusion when a satellite is selected and the camera is close', () => {
      selectedSat = 7;
      scene.renderBackground(renderer, camera());

      expect(renderer.meshManager.addOccluder).toHaveBeenCalledWith(expect.any(Array));
    });

    it('draws the satellite mesh occlusion for satellite id 0', () => {
      selectedSat = 0;
      scene.renderBackground(renderer, camera());

      expect(renderer.meshManager.addOccluder).toHaveBeenCalledTimes(1);
    });

    it.each([
      [
        'no satellite is selected',
        () => {
          selectedSat = undefined;
        },
      ],
      [
        'the camera is far away',
        () => {
          selectedSat = 7;
          camDistBuffer = 900;
        },
      ],
      [
        'models are overridden',
        () => {
          selectedSat = 7;
          sm.modelsOnSatelliteViewOverride = true;
        },
      ],
    ])('skips the satellite mesh occlusion when %s', (_name, arrange) => {
      arrange();
      scene.renderBackground(renderer, camera());

      expect(renderer.meshManager.addOccluder).not.toHaveBeenCalled();
    });
  });

  describe('planets and the earth', () => {
    it('draws the earth surface, then the moon, when centered on the earth', () => {
      bodies[SolarBody.Moon] = makeBody('moon');
      scene.isEarthSurfaceDrawnInBackground_ = false;
      scene.renderBackground(renderer, camera());

      expect(calls.indexOf('earth.surface')).toBeGreaterThan(calls.indexOf('skybox:null'));
      expect(calls.indexOf('moon.draw')).toBeGreaterThan(calls.indexOf('earth.surface'));
      expect(scene.isEarthSurfaceDrawnInBackground_).toBe(true);
      expect(scene.earth.drawSurfacePass).toHaveBeenCalledWith(null);
      expect(bodies[SolarBody.Moon].draw).toHaveBeenCalledWith(scene.sun.position, null);
    });

    it('draws the earth surface when centered on the moon', () => {
      sm.centerBody = SolarBody.Moon;
      scene.renderBackground(renderer, camera());

      expect(calls).toContain('earth.surface');
    });

    it.each([
      [
        'isDrawEarth is false',
        () => {
          sm.isDrawEarth = false;
        },
        CameraType.CURRENT,
      ],
      ['the camera is astronomy', () => undefined, CameraType.ASTRONOMY],
      ['the camera is planetarium', () => undefined, CameraType.PLANETARIUM],
    ])('keeps the surface undrawn and flagged off when %s', (_name, arrange, type) => {
      arrange();
      bodies[SolarBody.Moon] = makeBody('moon');
      scene.renderBackground(renderer, camera(type));

      expect(calls).not.toContain('earth.surface');
      expect(scene.isEarthSurfaceDrawnInBackground_).toBe(false);
      expect(calls).toContain('moon.draw');
    });

    it('draws the earth surface when isDrawEarth is undefined', () => {
      sm.isDrawEarth = undefined;
      scene.renderBackground(renderer, camera());

      expect(calls).toContain('earth.surface');
    });

    it('survives a missing moon', () => {
      scene.renderBackground(renderer, camera());
      expect(calls).toContain('earth.surface');
    });

    it('keeps drawing the planet a flight has just left until the scene moves on', () => {
      sm.centerBody = SolarBody.Earth;
      bodies[SolarBody.Mars] = makeBody('mars');
      scene.applyWorldShiftForCamera({ worldShiftOverride: null, transition: { heldWorldShift: [1, 2, 3], heldBody: SolarBody.Mars } });
      scene.renderBackground(renderer, camera());
      expect(calls).toContain('mars.draw');

      calls.length = 0;
      scene.applyWorldShiftForCamera({ worldShiftOverride: null, transition: { heldWorldShift: null, heldBody: null } });
      scene.renderBackground(renderer, camera());
      expect(calls).not.toContain('mars.draw');
    });

    it('draws each body once when a flight goes between two of the same system', () => {
      sm.centerBody = SolarBody.Pluto;
      bodies[SolarBody.Pluto] = makeBody('pluto');
      bodies[SolarBody.Charon] = makeBody('charon');
      scene.applyWorldShiftForCamera({ worldShiftOverride: null, transition: { heldWorldShift: [1, 2, 3], heldBody: SolarBody.Charon } });
      scene.renderBackground(renderer, camera());
      expect(calls.filter((c) => c === 'pluto.draw' || c === 'charon.draw').sort()).toEqual(['charon.draw', 'pluto.draw']);
    });

    it('draws the center body and its companions when centered on a binary dwarf planet', () => {
      sm.centerBody = SolarBody.Pluto;
      const companions = systemCompanionsOf(SolarBody.Pluto);

      bodies[SolarBody.Pluto] = makeBody('pluto');
      companions.forEach((c) => {
        bodies[c] = makeBody(String(c));
      });
      scene.renderBackground(renderer, camera());

      expect(companions.length).toBeGreaterThan(0);
      const drawn = calls.filter((c) => c.endsWith('.draw') && !c.startsWith('sun.') && !c.startsWith('godrays.'));

      expect(drawn).toEqual(['pluto.draw', ...companions.map((c) => `${String(c)}.draw`)]);
      expect(calls).not.toContain('earth.surface');
      expect(bodies[SolarBody.Pluto].draw).toHaveBeenCalledWith(scene.sun.position, null);
    });

    it('draws rings and air after every solid body, whichever comes first', () => {
      const solid = (id: SolarBody) => Object.assign(Object.create(CelestialBody.prototype), makeBody(id), { drawTranslucent: vi.fn(() => calls.push(`${id}.translucent`)) });

      sm.centerBody = SolarBody.Pluto;
      bodies[SolarBody.Pluto] = solid(SolarBody.Pluto);
      bodies[SolarBody.Charon] = solid(SolarBody.Charon);
      scene.renderBackground(renderer, camera());

      expect(calls.filter((c) => /^(?:Pluto|Charon)\.(?:draw|translucent)/u.test(c))).toEqual(['Pluto.draw', 'Charon.draw', 'Pluto.translucent', 'Charon.translucent']);
    });

    it('draws no center body when centered on the sun', () => {
      sm.centerBody = SolarBody.Sun;
      scene.renderBackground(renderer, camera());

      expect(calls.filter((c) => c.endsWith('.draw') && !c.startsWith('sun.') && !c.startsWith('godrays.'))).toEqual([]);
      expect(calls).not.toContain('earth.surface');
    });

    it('draws no planets when planets are disabled', () => {
      sm.isDisablePlanets = true;
      sm.centerBody = SolarBody.Jupiter;
      bodies[SolarBody.Jupiter] = makeBody('jupiter');
      scene.renderBackground(renderer, camera());

      expect(calls).not.toContain('jupiter.draw');
    });

    it('still draws the earth and moon when planets are disabled', () => {
      sm.isDisablePlanets = true;
      bodies[SolarBody.Moon] = makeBody('moon');
      scene.renderBackground(renderer, camera());

      expect(calls).toContain('earth.surface');
      expect(calls).toContain('moon.draw');
    });
  });

  describe('asteroid belt and optional scenery', () => {
    it('leaves the asteroid belt to renderOpaque, after the frame averaging', () => {
      scene.asteroidBelt = { draw: vi.fn(() => calls.push('belt')) };
      scene.renderBackground(renderer, camera());

      expect(calls).not.toContain('belt');
      expect(scene.isAsteroidBeltDue_).toBe(true);
      expect(calls).toContain(`emit:${EventBusEvent.drawOptionalScenery}`);
    });
  });
});
