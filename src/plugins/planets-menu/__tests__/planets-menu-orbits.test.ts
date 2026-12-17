import { CameraType } from '@app/engine/camera/camera-type';
import { SolarBody } from '@app/engine/core/interfaces';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { clearBodyRegistry } from '@app/engine/rendering/draw-manager/celestial-bodies/body-registry';
import { registerMarsMoons } from '@app/engine/rendering/draw-manager/celestial-bodies/mars-moon-catalog';
import { clearPlanetSystems } from '@app/engine/rendering/draw-manager/celestial-bodies/planet-moon-systems';
import { PlanetsMenuPlugin } from '@app/plugins/planets-menu/planets-menu';
import { setupDefaultHtml } from '@test/environment/standard-env';
import { vi } from 'vitest';

type Internals = {
  drawOrbits_(planet: SolarBody): void;
  updatePlanetMoonOrbits_(planet: SolarBody): void;
  uiManagerFinal_(): void;
  isPlanetsDisabled_: boolean;
  setBottomIconToDisabled(): void;
  hideBottomIcon(): void;
  bottomMenuClicked(): void;
  changePlanet(p: string): void;
  planetsMenuClick(p: string): void;
};

const internals = (p: PlanetsMenuPlugin) => p as unknown as Internals;

type FakeBody = {
  isDrawOrbitPath: boolean;
  drawFullOrbitPath: ReturnType<typeof vi.fn>;
  hideFullOrbitPath: ReturnType<typeof vi.fn>;
  planetObject: { setHoverDotSize: ReturnType<typeof vi.fn> };
};

function makeScene(missing: SolarBody[] = []) {
  const bodies = new Map<SolarBody, FakeBody>();
  const getBodyById = vi.fn((id: SolarBody) => {
    if (missing.includes(id)) {
      return null;
    }
    if (!bodies.has(id)) {
      bodies.set(id, { isDrawOrbitPath: false, drawFullOrbitPath: vi.fn(), hideFullOrbitPath: vi.fn(), planetObject: { setHoverDotSize: vi.fn() } });
    }

    return bodies.get(id);
  });

  vi.spyOn(ServiceLocator, 'getScene').mockReturnValue({ getBodyById } as unknown as ReturnType<typeof ServiceLocator.getScene>);
  vi.spyOn(ServiceLocator, 'getRenderer').mockReturnValue({ gl: 'GL' } as unknown as ReturnType<typeof ServiceLocator.getRenderer>);

  return { bodies, getBodyById };
}

describe('PlanetsMenuPlugin orbit drawing and menu wiring', () => {
  beforeEach(() => {
    setupDefaultHtml();
    clearBodyRegistry();
    clearPlanetSystems();
    registerMarsMoons();
    settingsManager.isDisablePlanets = false;
  });

  afterEach(() => {
    vi.restoreAllMocks();
    settingsManager.isDisablePlanets = false;
  });

  describe('setAllPlanetsDotSize (through setBodyDotSize)', () => {
    /** makeScene plus Earth, which setBodyDotSize resolves from scene.earth rather than getBodyById. */
    const withEarth = (missing: SolarBody[] = []) => {
      const made = makeScene(missing);
      const earth = { planetObject: { setHoverDotSize: vi.fn() } };

      vi.spyOn(ServiceLocator, 'getScene').mockReturnValue({ getBodyById: made.getBodyById, earth } as unknown as ReturnType<typeof ServiceLocator.getScene>);

      return { ...made, earth };
    };

    it('sets the hover dot size on every body with a planet object', () => {
      const { bodies, earth } = withEarth([SolarBody.Pluto]);
      const plugin = new PlanetsMenuPlugin();

      plugin.setAllPlanetsDotSize(3);
      expect(earth.planetObject.setHoverDotSize).toHaveBeenCalledWith('GL', 3);
      expect(bodies.get(SolarBody.Jupiter)?.planetObject.setHoverDotSize).toHaveBeenCalledWith('GL', 3);
      expect(bodies.get(SolarBody.Phobos)?.planetObject.setHoverDotSize).toHaveBeenCalledWith('GL', 3);
      expect(bodies.has(SolarBody.Pluto)).toBe(false);
    });

    it('defaults to size 1 and skips bodies without a planet object', () => {
      const { bodies, earth } = withEarth();
      const plugin = new PlanetsMenuPlugin();

      bodies.set(SolarBody.Mars, { isDrawOrbitPath: false, drawFullOrbitPath: vi.fn(), hideFullOrbitPath: vi.fn(), planetObject: undefined as never });
      expect(() => plugin.setAllPlanetsDotSize()).not.toThrow();
      expect(earth.planetObject.setHoverDotSize).toHaveBeenCalledWith('GL', 1);
      expect(bodies.get(SolarBody.Jupiter)?.planetObject.setHoverDotSize).toHaveBeenCalledWith('GL', 1);
    });
  });

  describe('updatePlanetMoonOrbits_', () => {
    it('draws moon rings inside the centred planet system and hides the rest', () => {
      const { bodies } = makeScene();
      const plugin = new PlanetsMenuPlugin();

      internals(plugin).updatePlanetMoonOrbits_(SolarBody.Mars);
      expect(bodies.get(SolarBody.Phobos)?.drawFullOrbitPath).toHaveBeenCalledTimes(1);
      expect(bodies.get(SolarBody.Phobos)?.isDrawOrbitPath).toBe(true);
      expect(bodies.get(SolarBody.Deimos)?.drawFullOrbitPath).toHaveBeenCalledTimes(1);

      internals(plugin).updatePlanetMoonOrbits_(SolarBody.Earth);
      expect(bodies.get(SolarBody.Phobos)?.hideFullOrbitPath).toHaveBeenCalledTimes(1);
      expect(bodies.get(SolarBody.Deimos)?.hideFullOrbitPath).toHaveBeenCalledTimes(1);
      expect(bodies.get(SolarBody.Phobos)?.drawFullOrbitPath).toHaveBeenCalledTimes(1);
    });

    it('skips moons the scene does not have', () => {
      const { bodies } = makeScene([SolarBody.Phobos]);
      const plugin = new PlanetsMenuPlugin();

      internals(plugin).updatePlanetMoonOrbits_(SolarBody.Mars);
      expect(bodies.has(SolarBody.Phobos)).toBe(false);
      expect(bodies.get(SolarBody.Deimos)?.drawFullOrbitPath).toHaveBeenCalledTimes(1);
    });
  });

  describe('drawOrbits_', () => {
    it('draws the Moon and every heliocentric body and the moons of the chosen planet', () => {
      const { bodies } = makeScene([SolarBody.Pluto]);
      const plugin = new PlanetsMenuPlugin();

      bodies.set(SolarBody.Moon, { isDrawOrbitPath: false, drawFullOrbitPath: vi.fn(), hideFullOrbitPath: vi.fn(), planetObject: { setHoverDotSize: vi.fn() } });
      internals(plugin).drawOrbits_(SolarBody.Mars);

      const moon = bodies.get(SolarBody.Moon);

      expect(moon?.drawFullOrbitPath).toHaveBeenCalledTimes(1);
      expect(moon?.isDrawOrbitPath).toBe(true);
      expect(moon?.planetObject.setHoverDotSize).toHaveBeenCalledWith('GL', 1);
      expect(bodies.get(SolarBody.Jupiter)?.isDrawOrbitPath).toBe(true);
      expect(bodies.get(SolarBody.Jupiter)?.drawFullOrbitPath).toHaveBeenCalledTimes(1);
      expect(bodies.has(SolarBody.Pluto)).toBe(false);
      // updatePlanetMoonOrbits_ ran for Mars
      expect(bodies.get(SolarBody.Phobos)?.drawFullOrbitPath).toHaveBeenCalledTimes(1);
    });

    it('works when the Moon is not in the scene', () => {
      const { bodies } = makeScene([SolarBody.Moon]);
      const plugin = new PlanetsMenuPlugin();

      internals(plugin).drawOrbits_(SolarBody.Earth);
      expect(bodies.has(SolarBody.Moon)).toBe(false);
    });
  });

  describe('getCommandPaletteCommands callbacks', () => {
    const find = (plugin: PlanetsMenuPlugin, id: string) => plugin.getCommandPaletteCommands().find((c) => c.id === id)!;

    it('the toggle command opens the menu, except in FPS mode', () => {
      const plugin = new PlanetsMenuPlugin();
      const click = vi.spyOn(plugin as unknown as Internals, 'bottomMenuClicked').mockImplementation(() => undefined);
      const camera = { cameraType: CameraType.FPS };

      vi.spyOn(ServiceLocator, 'getMainCamera').mockReturnValue(camera as never);
      find(plugin, 'PlanetsMenuPlugin.toggleMenu').callback();
      expect(click).not.toHaveBeenCalled();
      camera.cameraType = CameraType.FIXED_TO_SAT;
      find(plugin, 'PlanetsMenuPlugin.toggleMenu').callback();
      expect(click).toHaveBeenCalledTimes(1);
    });

    it('a centre command changes to that body when planets are enabled', () => {
      const plugin = new PlanetsMenuPlugin();
      const change = vi.spyOn(plugin, 'changePlanet').mockImplementation(() => undefined);

      find(plugin, `PlanetsMenuPlugin.center.${SolarBody.Earth}`).callback();
      expect(change).toHaveBeenCalledWith(SolarBody.Earth);
    });
  });

  describe('uiManagerFinal_', () => {
    const buildMenu = () => {
      document.body.insertAdjacentHTML(
        'beforeend',
        `<div id="planets-menu"><input id="planets-filter-input" />
        <div id="planets-menu-content">
          <div class="planets-menu-item" data-planet="${SolarBody.Mars}"><span class="inner">Mars</span></div>
          <div class="planets-menu-item"><span class="no-planet">none</span></div>
          <p class="outside">text</p>
        </div></div>`
      );
    };

    afterEach(() => {
      document.getElementById('planets-menu')?.remove();
    });

    it('adds the v13 class and routes row clicks to planetsMenuClick, ignoring rows without a body', () => {
      buildMenu();
      const plugin = new PlanetsMenuPlugin();
      const click = vi.spyOn(plugin, 'planetsMenuClick').mockImplementation(() => undefined);

      internals(plugin).uiManagerFinal_();
      expect(document.getElementById('planets-menu')?.classList.contains('kt-ui-v13')).toBe(true);
      (document.querySelector('.inner') as HTMLElement).click();
      expect(click).toHaveBeenCalledWith(SolarBody.Mars);
      (document.querySelector('.no-planet') as HTMLElement).click();
      (document.querySelector('.outside') as HTMLElement).click();
      expect(click).toHaveBeenCalledTimes(1);
    });

    it('filters the rows as the user types', () => {
      buildMenu();
      const plugin = new PlanetsMenuPlugin();
      const apply = vi.spyOn(plugin as unknown as { applyFilter_(q: string): void }, 'applyFilter_').mockImplementation(() => undefined);

      internals(plugin).uiManagerFinal_();
      const input = document.getElementById('planets-filter-input') as HTMLInputElement;

      input.value = 'mar';
      input.dispatchEvent(new Event('input'));
      expect(apply).toHaveBeenCalledWith('mar');
    });

    it('disables and hides the bottom icon when planets were disabled at init', () => {
      buildMenu();
      const plugin = new PlanetsMenuPlugin();
      const disable = vi.spyOn(plugin as unknown as Internals, 'setBottomIconToDisabled').mockImplementation(() => undefined);
      const hide = vi.spyOn(plugin as unknown as Internals, 'hideBottomIcon').mockImplementation(() => undefined);

      internals(plugin).isPlanetsDisabled_ = true;
      internals(plugin).uiManagerFinal_();
      expect(disable).toHaveBeenCalledTimes(1);
      expect(hide).toHaveBeenCalledTimes(1);
    });

    it('leaves the icon alone when planets are enabled', () => {
      buildMenu();
      const plugin = new PlanetsMenuPlugin();
      const disable = vi.spyOn(plugin as unknown as Internals, 'setBottomIconToDisabled').mockImplementation(() => undefined);

      internals(plugin).uiManagerFinal_();
      expect(disable).not.toHaveBeenCalled();
    });
  });
});
