import { FeatureProviders } from '@app/engine/core/feature-providers';
import { SolarBody } from '@app/engine/core/interfaces';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { clearBodyRegistry } from '@app/engine/rendering/draw-manager/celestial-bodies/body-registry';
import { registerMarsMoons } from '@app/engine/rendering/draw-manager/celestial-bodies/mars-moon-catalog';
import { clearPlanetSystems } from '@app/engine/rendering/draw-manager/celestial-bodies/planet-moon-systems';
import { goToWorld, listWorlds } from '@app/plugin-api/worlds';
import { PlanetsMenuPlugin } from '@app/plugins/planets-menu/planets-menu';
import { settingsManager } from '@app/settings/settings';
import { setupDefaultHtml } from '@test/environment/standard-env';
import { vi } from 'vitest';

describe('listWorlds and goToWorld', () => {
  const apply = vi.fn();
  let missing: string[] = [];
  const body = (id: string) => (missing.includes(id) ? null : { id, zoomFloorRadiusKm: 5000, RADIUS: 3389.5, position: [0, 0, 0], drawFullOrbitPath: vi.fn() });
  const world = (id: string) => listWorlds().find((w) => w.id === id);

  beforeEach(() => {
    setupDefaultHtml();
    clearBodyRegistry();
    clearPlanetSystems();
    registerMarsMoons();
    missing = [];
    settingsManager.isDisablePlanets = false;
    vi.spyOn(ServiceLocator, 'getScene').mockReturnValue({ getBodyById: body, getBody: body } as unknown as ReturnType<typeof ServiceLocator.getScene>);
    const plugin = new PlanetsMenuPlugin();

    (plugin as unknown as { applyBodyView_: typeof apply }).applyBodyView_ = apply;
    plugin.addHtml();
  });

  afterEach(() => {
    FeatureProviders.clear();
    settingsManager.isDisablePlanets = false;
    vi.restoreAllMocks();
    apply.mockClear();
  });

  it('tells the kinds apart and gives parents, names and radii', () => {
    expect(world('Sun')).toMatchObject({ kind: 'star', parentId: null, radiusKm: 695700 });
    expect(world('Earth')).toMatchObject({ kind: 'planet', parentId: 'Sun', radiusKm: 6371 });
    expect(world('Mars')).toMatchObject({ name: 'Mars', kind: 'planet', parentId: 'Sun', radiusKm: 3389.5, canVisit: true });
    expect(world('Ceres')?.kind).toBe('dwarf-planet');
    expect(world('Phobos')).toMatchObject({ kind: 'moon', parentId: 'Mars' });
    expect(world('Moon')?.parentId).toBe('Earth');
    expect(world('Charon')?.parentId).toBe('Pluto');
  });

  it('lists a world once, and none that the build does not have', () => {
    const ids = listWorlds().map(({ id }) => id);

    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).not.toContain('Europa');
  });

  it('goes to a world', () => {
    expect(goToWorld('Mars')).toEqual({ went: true });
    expect(apply).toHaveBeenCalledWith(SolarBody.Mars, expect.anything(), expect.anything());
  });

  it('says why it did not go', () => {
    missing = ['Mars'];
    expect(world('Mars')?.radiusKm).toBeNull();
    expect(goToWorld('Mars')).toEqual({ went: false, reason: 'not-loaded' });
    expect(goToWorld('Krypton')).toEqual({ went: false, reason: 'unknown' });
    settingsManager.isDisablePlanets = true;
    expect(goToWorld('Mars')).toEqual({ went: false, reason: 'unavailable' });
    expect(world('Mars')?.canVisit).toBe(false);
    // Turned off while running: Earth and the Moon are still drawn, so both can be visited.
    expect(world('Earth')?.canVisit).toBe(true);
    expect(world('Moon')?.canVisit).toBe(true);
    expect(apply).not.toHaveBeenCalled();
  });

  it('is empty and unavailable without the Planets menu', () => {
    FeatureProviders.clear();
    expect(listWorlds()).toEqual([]);
    expect(goToWorld('Mars')).toEqual({ went: false, reason: 'unavailable' });
    expect(() => goToWorld(4 as never)).toThrow(TypeError);
  });
});
