import { CameraTransition } from '@app/engine/camera/camera-transition';
import { FocusTarget } from '@app/engine/core/focus-target';
/* eslint-disable @typescript-eslint/no-explicit-any */
import { SolarBody } from '@app/engine/core/interfaces';
import { Scene } from '@app/engine/core/scene';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { EventBus } from '@app/engine/events/event-bus';
import { CelestialBody } from '@app/engine/rendering/draw-manager/celestial-bodies/celestial-body';
import { registerPlanetSystem } from '@app/engine/rendering/draw-manager/celestial-bodies/planet-moon-systems';
import { RADIUS_OF_EARTH } from '@app/engine/utils/constants';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { vi } from 'vitest';

describe('Scene world shift, update, transparent pass and clear', () => {
  let scene: any;
  let sm: any;
  let savedCenter: unknown;

  beforeEach(() => {
    setupStandardEnvironment();
    scene = ServiceLocator.getScene() as unknown as Scene;
    sm = (globalThis as any).settingsManager;
    savedCenter = sm.centerBody;
    scene.worldShiftOverride = null;
    scene.worldShiftBase_ = [0, 0, 0];
  });

  afterEach(() => {
    sm.centerBody = savedCenter;
    vi.restoreAllMocks();
  });

  describe('applyWorldShiftForCamera', () => {
    it('copies the base shift when there is no override', () => {
      scene.worldShiftBase_ = [1, 2, 3];
      scene.applyWorldShiftForCamera(null);

      expect(scene.worldShift).toEqual([1, 2, 3]);
      expect(scene.worldShift).not.toBe(scene.worldShiftBase_);
    });

    it('prefers the camera override over the base', () => {
      scene.worldShiftBase_ = [1, 2, 3];
      scene.applyWorldShiftForCamera({ worldShiftOverride: [9, 8, 7] } as never);

      expect(scene.worldShift).toEqual([9, 8, 7]);
    });

    it('prefers the scene-wide override over the camera override', () => {
      scene.worldShiftOverride = [4, 4, 4];
      scene.applyWorldShiftForCamera({ worldShiftOverride: [9, 8, 7] } as never);

      expect(scene.worldShift).toEqual([4, 4, 4]);
    });

    it('stays on the body a flight has just left, and says the center body is not at the origin', () => {
      sm.centerBody = SolarBody.Mars;
      scene.worldShiftBase_ = [1, 2, 3];
      scene.applyWorldShiftForCamera({ worldShiftOverride: null, transition: { heldWorldShift: [7, 7, 7] } } as never);

      expect(scene.worldShift).toEqual([7, 7, 7]);
      expect(scene.isCenteredOn(SolarBody.Mars)).toBe(false);

      scene.applyWorldShiftForCamera({ worldShiftOverride: null, transition: { heldWorldShift: null } } as never);

      expect(scene.worldShift).toEqual([1, 2, 3]);
      expect(scene.isCenteredOn(SolarBody.Mars)).toBe(true);
      expect(scene.isCenteredOn(SolarBody.Earth)).toBe(false);
    });
  });

  describe('updateWorldShiftBase_', () => {
    const noSat = () => vi.spyOn(FocusTarget.getInstance(), 'primaryId', 'get').mockReturnValue(-1);

    it('negates the sun position when the sun is the center', () => {
      noSat();
      sm.centerBody = SolarBody.Sun;
      scene.sun.eci = { x: 10, y: -20, z: 30 };

      scene.updateWorldShiftBase_();

      expect(scene.worldShiftBase_).toEqual([-10, 20, -30]);
    });

    it('uses the origin when Earth is the center', () => {
      noSat();
      sm.centerBody = SolarBody.Earth;
      scene.worldShiftBase_ = [5, 5, 5];

      scene.updateWorldShiftBase_();

      expect(scene.worldShiftBase_).toEqual([0, 0, 0]);
    });

    it('negates the position of any other resolved body', () => {
      noSat();
      sm.centerBody = SolarBody.Mars;
      vi.spyOn(scene, 'getBodyById').mockReturnValue({ position: [100, 200, -300] });

      scene.updateWorldShiftBase_();

      expect(scene.worldShiftBase_).toEqual([-100, -200, 300]);
    });

    it('falls back to the origin when the body cannot be resolved', () => {
      noSat();
      sm.centerBody = SolarBody.Mars;
      scene.worldShiftBase_ = [5, 5, 5];
      vi.spyOn(scene, 'getBodyById').mockReturnValue(null);

      scene.updateWorldShiftBase_();

      expect(scene.worldShiftBase_).toEqual([0, 0, 0]);
    });

    it('centers on the rendered dot position of a selected satellite', () => {
      sm.centerBody = SolarBody.Earth;
      vi.spyOn(FocusTarget.getInstance(), 'primaryId', 'get').mockReturnValue(7);
      const rendered = vi.spyOn(ServiceLocator.getDotsManager(), 'getRenderedPositionArray').mockReturnValue([1, -2, 3] as never);

      scene.updateWorldShiftBase_();

      expect(rendered).toHaveBeenCalledWith(7);
      expect(scene.worldShiftBase_).toEqual([-1, 2, -3]);
    });

    it('ignores the satellite offset when nothing is selected', () => {
      sm.centerBody = SolarBody.Earth;
      vi.spyOn(FocusTarget.getInstance(), 'primaryId', 'get').mockReturnValue(-1);
      const rendered = vi.spyOn(ServiceLocator.getDotsManager(), 'getRenderedPositionArray');

      scene.updateWorldShiftBase_();

      expect(rendered).not.toHaveBeenCalled();
      expect(scene.worldShiftBase_).toEqual([0, 0, 0]);
    });
  });

  describe('a flight between bodies', () => {
    it('stays centered on the body it left while that body moves along its orbit', () => {
      const deimos = Object.create(CelestialBody.prototype);
      const time = new Date('2025-01-01T00:00:00Z');
      const transition = new CameraTransition();

      vi.spyOn(ServiceLocator, 'getMainCamera').mockReturnValue({ transition } as never);

      deimos.updatePosition = vi.fn(() => {
        deimos.position = [11, 22, 33];
      });
      vi.spyOn(scene, 'getBodyById').mockImplementation((body) => (body === SolarBody.Deimos ? deimos : null));
      sm.centerBody = SolarBody.Earth;
      transition.beginCenterBody(new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 5, 0, 1]), [-1, -2, -3], SolarBody.Deimos);
      scene.updateWorldShift(time);

      expect(deimos.updatePosition).toHaveBeenCalledWith(time);
      expect(scene.worldShift).toEqual([-11, -22, -33]);
      expect(scene.isHeldOnPreviousBody).toBe(true);
    });

    it('stays centered on the satellite it left, not on the body of its orbit', () => {
      const transition = new CameraTransition();
      const view = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 5, 0, 1]);
      const focus = vi.spyOn(FocusTarget.getInstance(), 'primaryId', 'get').mockReturnValue(42);
      const rendered = vi.spyOn(ServiceLocator.getDotsManager(), 'getRenderedPositionArray').mockReturnValue([7e8, 2, 3] as never);

      vi.spyOn(ServiceLocator, 'getMainCamera').mockReturnValue({ transition } as never);
      scene.sun.eci = { x: 1.5e8, y: 0, z: 0 };
      sm.centerBody = SolarBody.Sun;
      scene.updateWorldShift();

      // The Planets menu clears the selection first.
      focus.mockReturnValue(-1);
      expect(scene.centeredSatellite).toBe(42);
      transition.beginCenterBody(view, scene.worldShift, SolarBody.Sun, false, scene.centeredSatellite);
      sm.centerBody = SolarBody.Earth;
      rendered.mockReturnValue([7e8, 40, 60] as never);
      scene.updateWorldShift();
      expect(scene.worldShift).toEqual([-7e8, -40, -60]);
      expect(scene.centeredSatellite).toBeNull();

      // It stays there when the object has no position any more.
      rendered.mockReturnValue([0, 0, 0] as never);
      scene.updateWorldShift();
      expect(scene.worldShift).toEqual([-7e8, -40, -60]);
    });

    it('goes around the body of the orbit when it leaves a satellite', () => {
      vi.spyOn(scene, 'getBodyById').mockReturnValue({ position: [4, 5, 6], RADIUS: 3390 });
      scene.sun.eci = { x: 1, y: 2, z: 3 };
      sm.centerBody = SolarBody.Saturn;
      expect(scene.getFlightObstacles(SolarBody.Sun, true)).toEqual([{ position: [1, 2, 3], radius: 695700 }]);
      expect(scene.getFlightObstacles(SolarBody.Sun)).toEqual([]);
      expect(scene.getFlightObstacles(SolarBody.Mars, true)).toHaveLength(2);
      sm.centerBody = SolarBody.Mars;
      expect(scene.getFlightObstacles(SolarBody.Mars, true)).toHaveLength(1);
    });

    it('goes around the Sun and the planet of a moon, but not around its own two ends', () => {
      const system = registerPlanetSystem(SolarBody.Jupiter, [SolarBody.Io, SolarBody.Europa]);

      scene.sun.eci = { x: 1, y: 2, z: 3 };
      vi.spyOn(scene, 'getBodyById').mockReturnValue({ position: [4, 5, 6], RADIUS: 71492 });
      sm.centerBody = SolarBody.Europa;
      expect(scene.getFlightObstacles(SolarBody.Io)).toEqual([
        { position: [1, 2, 3], radius: 695700 },
        { position: [4, 5, 6], radius: 71492 },
      ]);
      expect(scene.getFlightObstacles(SolarBody.Jupiter)).toHaveLength(1);
      sm.centerBody = SolarBody.Mars;
      expect(scene.getFlightObstacles(SolarBody.Moon)[1]).toEqual({ position: [0, 0, 0], radius: RADIUS_OF_EARTH });
      sm.centerBody = SolarBody.Sun;
      expect(scene.getFlightObstacles(SolarBody.Earth)).toEqual([]);
      system.dispose();
    });

    it('draws the spacecraft it left, not the one it goes to, until the scene moves on', () => {
      const saved = scene.deepSpaceSatellites;

      scene.deepSpaceSatellites = { probe: { name: 'probe' } };
      sm.centerBody = SolarBody.Earth;
      scene.applyWorldShiftForCamera({ transition: { heldWorldShift: [1, 2, 3], heldBody: 'probe' } } as never);
      expect(scene.centeredProbe).toBe(scene.deepSpaceSatellites.probe);
      scene.applyWorldShiftForCamera(null);
      expect(scene.centeredProbe).toBeNull();
      scene.deepSpaceSatellites = saved;
    });
  });

  describe('updateWorldShift', () => {
    it('refreshes the center body position before resolving the shift', () => {
      const body = Object.create(CelestialBody.prototype);

      body.updatePosition = vi.fn();
      sm.centerBody = SolarBody.Mars;
      vi.spyOn(scene, 'getBodyById').mockReturnValue(body);
      const base = vi.spyOn(scene, 'updateWorldShiftBase_').mockImplementation(() => undefined);
      const apply = vi.spyOn(scene, 'applyWorldShiftForCamera').mockImplementation(() => undefined);
      const time = new Date('2025-01-01T00:00:00Z');

      scene.updateWorldShift(time);

      expect(body.updatePosition).toHaveBeenCalledWith(time);
      expect(base).toHaveBeenCalledTimes(1);
      expect(apply).toHaveBeenCalledTimes(1);
    });

    it('skips the body refresh without a simulation time', () => {
      const lookup = vi.spyOn(scene, 'getBodyById');

      vi.spyOn(scene, 'updateWorldShiftBase_').mockImplementation(() => undefined);
      vi.spyOn(scene, 'applyWorldShiftForCamera').mockImplementation(() => undefined);

      scene.updateWorldShift();

      expect(lookup).not.toHaveBeenCalled();
    });

    it('does not call updatePosition on a body that is not a celestial body', () => {
      const plain = { updatePosition: vi.fn() };

      vi.spyOn(scene, 'getBodyById').mockReturnValue(plain);
      vi.spyOn(scene, 'updateWorldShiftBase_').mockImplementation(() => undefined);
      vi.spyOn(scene, 'applyWorldShiftForCamera').mockImplementation(() => undefined);

      scene.updateWorldShift(new Date());

      expect(plain.updatePosition).not.toHaveBeenCalled();
    });
  });

  describe('update', () => {
    it('updates every body family, lines and factories', () => {
      const time = new Date('2025-01-01T00:00:00Z');
      const fake = () => ({ update: vi.fn() });
      const planet = fake();
      const moon = fake();
      const dwarf = fake();
      const asteroid = fake();
      const probe = fake();
      const factories = ['sensorFovFactory', 'coneFactory', 'frustumFactory', 'swathFactory'];

      scene.planets = { a: planet };
      scene.moons = { a: moon };
      scene.dwarfPlanets = { a: dwarf };
      scene.asteroids = { a: asteroid };
      scene.deepSpaceSatellites = { a: probe };
      const sunEci = vi.spyOn(scene.sun, 'updateEci').mockImplementation(() => undefined);
      const sunUpdate = vi.spyOn(scene.sun, 'update').mockImplementation(() => undefined);
      const earth = vi.spyOn(scene.earth, 'update').mockImplementation(() => undefined);
      const shift = vi.spyOn(scene, 'updateWorldShift').mockImplementation(() => undefined);
      const lines = vi.spyOn(ServiceLocator.getLineManager(), 'update').mockImplementation(() => undefined);
      const factorySpies = factories.map((name) => vi.spyOn(scene[name], 'updateAll').mockImplementation(() => undefined));

      scene.update(time);

      expect(sunEci).toHaveBeenCalledTimes(1);
      expect(shift).toHaveBeenCalledWith(time);
      expect(sunUpdate).toHaveBeenCalledTimes(1);
      expect(earth).toHaveBeenCalledTimes(1);
      for (const body of [planet, moon, dwarf, asteroid, probe]) {
        expect(body.update).toHaveBeenCalledWith(time);
      }
      expect(lines).toHaveBeenCalledTimes(1);
      for (const factory of factorySpies) {
        expect(factory).toHaveBeenCalledTimes(1);
      }
    });
  });

  describe('renderTransparent', () => {
    const surfaces = {};
    const renderer = { threeHost: { surfaces } } as any;
    let draws: Record<string, ReturnType<typeof vi.spyOn>>;

    const arrange = (selected: { selectedSat: number; secondarySat: number } | null, poses: { box: boolean; primary: boolean; secondary: boolean }) => {
      vi.spyOn(EventBus.getInstance().methods, 'shouldSkipTransparentObjects').mockReturnValue(false);
      vi.spyOn(FocusTarget.getInstance(), 'primaryId', 'get').mockReturnValue(selected?.selectedSat ?? -1);
      vi.spyOn(FocusTarget.getInstance(), 'secondaryId', 'get').mockReturnValue(selected?.secondarySat ?? -1);
      vi.spyOn(scene.searchBox, 'hasValidPose', 'get').mockReturnValue(poses.box);
      vi.spyOn(scene.primaryCovBubble, 'hasValidPose', 'get').mockReturnValue(poses.primary);
      vi.spyOn(scene.secondaryCovBubble, 'hasValidPose', 'get').mockReturnValue(poses.secondary);
      draws = {
        box: vi.spyOn(scene.searchBox, 'draw').mockImplementation(() => undefined),
        primary: vi.spyOn(scene.primaryCovBubble, 'draw').mockImplementation(() => undefined),
        secondary: vi.spyOn(scene.secondaryCovBubble, 'draw').mockImplementation(() => undefined),
      } as never;
    };

    it('draws nothing when a plugin asks to skip transparent objects', () => {
      arrange({ selectedSat: 1, secondarySat: 2 }, { box: true, primary: true, secondary: true });
      vi.spyOn(EventBus.getInstance().methods, 'shouldSkipTransparentObjects').mockReturnValue(true);

      scene.renderTransparent(renderer);

      expect(draws.box).not.toHaveBeenCalled();
      expect(draws.primary).not.toHaveBeenCalled();
    });

    it('draws nothing when the select-sat plugin is absent', () => {
      arrange(null, { box: true, primary: true, secondary: true });

      scene.renderTransparent(renderer);

      expect(draws.box).not.toHaveBeenCalled();
    });

    it('draws the search box and primary bubble for a selected satellite', () => {
      arrange({ selectedSat: 3, secondarySat: -1 }, { box: true, primary: true, secondary: true });

      scene.renderTransparent(renderer);

      expect(draws.box).toHaveBeenCalledWith(surfaces);
      expect(draws.primary).toHaveBeenCalledWith(surfaces);
      expect(draws.secondary).not.toHaveBeenCalled();
    });

    it('skips shapes without a valid pose', () => {
      arrange({ selectedSat: 3, secondarySat: -1 }, { box: false, primary: false, secondary: false });

      scene.renderTransparent(renderer);

      expect(draws.box).not.toHaveBeenCalled();
      expect(draws.primary).not.toHaveBeenCalled();
    });

    it('draws the secondary bubble when a secondary satellite is selected', () => {
      arrange({ selectedSat: -1, secondarySat: 5 }, { box: true, primary: true, secondary: true });

      scene.renderTransparent(renderer);

      expect(draws.secondary).toHaveBeenCalledWith(surfaces);
      expect(draws.box).not.toHaveBeenCalled();
    });

    it('skips the secondary bubble without a valid pose', () => {
      arrange({ selectedSat: -1, secondarySat: 5 }, { box: true, primary: true, secondary: false });

      scene.renderTransparent(renderer);

      expect(draws.secondary).not.toHaveBeenCalled();
    });
  });

  describe('clear', () => {
    const clearCanvas = vi.fn();
    const pane = { x: 2, y: 3, width: 400, height: 200 };
    beforeEach(() => {
      clearCanvas.mockClear();
      vi.spyOn(ServiceLocator, 'getRenderer').mockReturnValue({ threeHost: { clearCanvas } } as never);
      vi.spyOn(ServiceLocator, 'getViewportManager').mockReturnValue({ activePane: pane } as never);
      scene.clearColorOverride = null;
    });
    it('clears the active pane once', () => {
      scene.clear();
      expect(clearCanvas).toHaveBeenCalledExactlyOnceWith(pane, undefined);
    });
    it('uses the camera override unless the scene has its own', () => {
      const camera = { clearColorOverride: [0.5, 0.5, 0.5, 1] };
      scene.clear(camera);
      expect(clearCanvas).toHaveBeenLastCalledWith(pane, camera.clearColorOverride);
      scene.clearColorOverride = [0.1, 0.2, 0.3, 1];
      scene.clear(camera);
      expect(clearCanvas).toHaveBeenLastCalledWith(pane, scene.clearColorOverride);
    });
  });
});
