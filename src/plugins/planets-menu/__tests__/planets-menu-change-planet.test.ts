import { SatSelection } from '@app/app/ui/sat-selection';
import { SolarBody } from '@app/engine/core/interfaces';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { EventBus } from '@app/engine/events/event-bus';
import { EventBusEvent } from '@app/engine/events/event-bus-events';
import { PlanetsMenuPlugin } from '@app/plugins/planets-menu/planets-menu';
import { settingsManager } from '@app/settings/settings';
import { withCameraCommandMocks } from '@test/environment/plugin-api-command-mocks';
import { setupDefaultHtml } from '@test/environment/standard-env';
import { vi } from 'vitest';

type Loose = {
  drawOrbits_: (b: SolarBody) => void;
  setAllPlanetsDotSize: (n: number) => void;
  upgradeParentTexture_: (b: unknown) => void;
  updateActiveBody_: () => void;
};

describe('PlanetsMenuPlugin.changePlanet view application', () => {
  let plugin: PlanetsMenuPlugin;
  let loose: Loose;
  let clear: ReturnType<typeof vi.fn>;
  let snap: ReturnType<typeof vi.fn>;
  let begin: ReturnType<typeof vi.fn>;
  let hideSideMenus: ReturnType<typeof vi.fn>;
  let recolor: ReturnType<typeof vi.fn>;
  let drawOrbits: ReturnType<typeof vi.fn>;
  let dotSize: ReturnType<typeof vi.fn>;
  let upgradeParent: ReturnType<typeof vi.fn>;
  let useBest: ReturnType<typeof vi.fn>;
  let order: string[];
  const savedCenter = settingsManager.centerBody;
  const savedMin = settingsManager.minZoomDistance;
  const savedMax = settingsManager.maxZoomDistance;

  beforeEach(() => {
    setupDefaultHtml();
    vi.spyOn(SatSelection.getInstance(), 'select').mockImplementation(() => undefined);
    order = [];
    clear = vi.fn();
    snap = vi.fn(() => order.push('snap'));
    begin = vi.fn();
    hideSideMenus = vi.fn();
    recolor = vi.fn();
    useBest = vi.fn();
    const camera = withCameraCommandMocks({ beginCenterBodyTransition: begin, state: { panCurrent: { x: 5, y: 5, z: 5 } }, snapZoomToDistance: snap, cameraType: 0 });

    vi.spyOn(ServiceLocator, 'getScene').mockReturnValue({
      getBodyById: () => ({ zoomFloorRadiusKm: 3390, useHighestQualityTexture: useBest }),
    } as unknown as ReturnType<typeof ServiceLocator.getScene>);
    vi.spyOn(ServiceLocator, 'getLineManager').mockReturnValue({ clear } as unknown as ReturnType<typeof ServiceLocator.getLineManager>);
    vi.spyOn(ServiceLocator, 'getCatalogManager').mockReturnValue({ objectCache: [] } as unknown as ReturnType<typeof ServiceLocator.getCatalogManager>);
    vi.spyOn(ServiceLocator, 'getMainCamera').mockReturnValue(camera as unknown as ReturnType<typeof ServiceLocator.getMainCamera>);
    vi.spyOn(ServiceLocator, 'getDotsManager').mockReturnValue({ updateSizeBuffer: vi.fn() } as unknown as ReturnType<typeof ServiceLocator.getDotsManager>);
    vi.spyOn(ServiceLocator, 'getUiManager').mockReturnValue({ hideSideMenus } as unknown as ReturnType<typeof ServiceLocator.getUiManager>);
    vi.spyOn(ServiceLocator, 'getColorSchemeManager').mockReturnValue({ calculateColorBuffers: recolor } as unknown as ReturnType<typeof ServiceLocator.getColorSchemeManager>);

    plugin = new PlanetsMenuPlugin();
    loose = plugin as unknown as Loose;
    drawOrbits = vi.fn();
    dotSize = vi.fn();
    upgradeParent = vi.fn();
    vi.spyOn(loose, 'drawOrbits_').mockImplementation(drawOrbits as never);
    vi.spyOn(loose, 'setAllPlanetsDotSize').mockImplementation(dotSize as never);
    vi.spyOn(loose, 'upgradeParentTexture_').mockImplementation(upgradeParent as never);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    settingsManager.centerBody = savedCenter;
    settingsManager.minZoomDistance = savedMin;
    settingsManager.maxZoomDistance = savedMax;
  });

  it('frames Earth without a body object: drops heliocentric orbits only, no orbits drawn, no texture upgrade, dots hidden', () => {
    const emitted = vi.spyOn(EventBus.getInstance(), 'emit');

    plugin.changePlanet(SolarBody.Earth);

    expect(emitted).toHaveBeenCalledWith(EventBusEvent.celestialBodySelected, SolarBody.Earth);
    expect(clear).not.toHaveBeenCalled();
    expect(begin).toHaveBeenCalledTimes(1);
    expect(hideSideMenus).toHaveBeenCalledTimes(1);
    expect(recolor).toHaveBeenCalledWith(true);
    expect(settingsManager.centerBody).toBe(SolarBody.Earth);
    expect(drawOrbits).not.toHaveBeenCalled();
    expect(upgradeParent).not.toHaveBeenCalled();
    expect(useBest).not.toHaveBeenCalled();
    expect(dotSize).toHaveBeenCalledWith(0);
    expect(snap).toHaveBeenCalledTimes(1);
  });

  it('frames the Sun with orbits drawn and the lines left alone', () => {
    plugin.changePlanet(SolarBody.Sun);

    expect(clear).not.toHaveBeenCalled();
    expect(drawOrbits).toHaveBeenCalledWith(SolarBody.Sun);
    expect(upgradeParent).not.toHaveBeenCalled();
    expect(dotSize).toHaveBeenCalledWith(1);
  });

  it('frames a planet: best texture, parent upgrade, orbits, zoom limits before the snap', () => {
    // A loaded body as the scene holds it: getScene().getBody() only resolves objects that can draw an orbit path.
    vi.spyOn(ServiceLocator, 'getScene').mockReturnValue({
      getBodyById: () => ({ zoomFloorRadiusKm: 3390, useHighestQualityTexture: useBest, drawFullOrbitPath: vi.fn(), hideFullOrbitPath: vi.fn() }),
    } as unknown as ReturnType<typeof ServiceLocator.getScene>);
    snap.mockImplementation(() => order.push(`snap:${settingsManager.minZoomDistance}:${settingsManager.maxZoomDistance}`));

    plugin.changePlanet(SolarBody.Mars);

    // useHighestQualityBodyTexture(Mars) reached the body's own texture loader.
    expect(useBest).toHaveBeenCalledTimes(1);
    expect(upgradeParent).toHaveBeenCalledTimes(1);
    expect(drawOrbits).toHaveBeenCalledWith(SolarBody.Mars);
    expect(clear).not.toHaveBeenCalled();
    expect(order).toHaveLength(1);
    expect(order[0]).toBe(`snap:${settingsManager.minZoomDistance}:${settingsManager.maxZoomDistance}`);
    expect(settingsManager.minZoomDistance).toBeGreaterThan(0);
    expect(settingsManager.maxZoomDistance).toBeGreaterThan(settingsManager.minZoomDistance);
  });

  it('does nothing when a loaded body cannot be resolved from the scene', () => {
    vi.spyOn(ServiceLocator, 'getScene').mockReturnValue({ getBodyById: () => null } as unknown as ReturnType<typeof ServiceLocator.getScene>);
    const emitted = vi.spyOn(EventBus.getInstance(), 'emit');

    plugin.changePlanet(SolarBody.Mars);

    expect(emitted).not.toHaveBeenCalledWith(EventBusEvent.celestialBodySelected, SolarBody.Mars);
    expect(begin).not.toHaveBeenCalled();
    expect(snap).not.toHaveBeenCalled();
  });
});
