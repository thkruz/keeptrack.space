import { SolarBody } from '@app/engine/core/interfaces';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { EventBus } from '@app/engine/events/event-bus';
import { EventBusEvent } from '@app/engine/events/event-bus-events';
import { isRemoteEphemerisDisabled } from '@app/engine/rendering/draw-manager/celestial-bodies/deep-space-satellite-catalog';
import { goToWorld, listWorlds } from '@app/plugin-api/worlds';
import { allBodies, displayGroups, isKnownBody, isSelectableBody } from '@app/plugins/planets-menu/planets-bodies';
import { PlanetsMenuPlugin } from '@app/plugins/planets-menu/planets-menu';
import { setupDefaultHtml } from '@test/environment/standard-env';
import { vi } from 'vitest';

describe('Planets menu in a build about Earth and the Moon', () => {
  let plugin: PlanetsMenuPlugin;
  const toast = vi.fn();
  const visited = vi.fn();
  const apply = vi.fn();
  const body = (id: string) => ({ id, zoomFloorRadiusKm: 1737, RADIUS: 1737, position: [0, 0, 0], drawFullOrbitPath: vi.fn() });

  beforeEach(() => {
    setupDefaultHtml();
    vi.stubGlobal('__PRODUCT_SCOPE__', 'earth-moon');
    vi.spyOn(ServiceLocator, 'getUiManager').mockReturnValue({ toast } as unknown as ReturnType<typeof ServiceLocator.getUiManager>);
    vi.spyOn(ServiceLocator, 'getScene').mockReturnValue({ getBodyById: body, getBody: body } as unknown as ReturnType<typeof ServiceLocator.getScene>);
    plugin = new PlanetsMenuPlugin();
    (plugin as unknown as { applyBodyView_: typeof apply }).applyBodyView_ = apply;
    EventBus.getInstance().on(EventBusEvent.celestialBodySelected, visited);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    toast.mockClear();
    visited.mockClear();
    apply.mockClear();
  });

  it('lists and offers only Earth and the Moon', () => {
    expect(allBodies()).toEqual([SolarBody.Earth, SolarBody.Moon]);
    expect(displayGroups()).toEqual([{ key: 'earthMoon', bodies: [SolarBody.Earth] }]);
    const { html, title } = plugin.getSideMenuConfig();

    expect([...String(html).matchAll(/data-planet="([^"]+)"/gu)].map(([, body]) => body)).toEqual(['Earth', 'Moon']);
    expect(html).not.toContain('planets-filter-input');
    expect(title).toBe('Earth and Moon');
    expect(plugin.getBottomIconConfig().label).toBe('Earth and Moon');
    expect(plugin.getCommandPaletteCommands().map(({ id }) => id)).toEqual(['PlanetsMenuPlugin.toggleMenu', 'PlanetsMenuPlugin.center.Earth', 'PlanetsMenuPlugin.center.Moon']);
  });

  it('keeps the shorter name when the menu is added to the page', () => {
    (plugin as unknown as { localizeLabels_: () => void }).localizeLabels_();
    expect([plugin.bottomIconLabel, plugin.sideMenuTitle, plugin.helpTitle]).toEqual(Array(3).fill('Earth and Moon'));
  });

  it('lists the other worlds as shown but not visited, and says why without a message', () => {
    plugin.addHtml();
    const worlds = listWorlds();

    expect(worlds.filter(({ canVisit }) => canVisit).map(({ id }) => id)).toEqual(['Earth', 'Moon']);
    expect(worlds.map(({ id }) => id)).toContain('Mars');
    expect(goToWorld('Mars')).toEqual({ went: false, reason: 'not-in-this-build' });
    expect(toast).not.toHaveBeenCalled();
    expect(goToWorld('Moon')).toEqual({ went: true });
    expect(apply).toHaveBeenCalledTimes(1);
  });

  it('says so when an old link asks for another planet, and stays where it is', () => {
    expect(isKnownBody(SolarBody.Mars)).toBe(true);
    expect(isSelectableBody(SolarBody.Mars)).toBe(false);
    expect(plugin.canVisit('Mars')).toBe(false);
    plugin.changePlanet(SolarBody.Mars);
    expect(apply).not.toHaveBeenCalled();
    expect(visited).not.toHaveBeenCalled();
    expect(toast).toHaveBeenCalledTimes(1);
    expect(toast.mock.calls[0][0]).toContain('Mars');
  });

  it('still goes to the Moon and back', () => {
    plugin.changePlanet(SolarBody.Moon);
    plugin.changePlanet(SolarBody.Earth);
    expect(apply.mock.calls.map(([body]) => body)).toEqual([SolarBody.Moon, SolarBody.Earth]);
    expect(toast).not.toHaveBeenCalled();
  });

  it('does not load the far spacecraft', () => {
    expect(isRemoteEphemerisDisabled()).toBe(true);
    vi.stubGlobal('__PRODUCT_SCOPE__', 'solar-system');
    expect(isRemoteEphemerisDisabled()).toBe(false);
  });
});
