import { CameraType } from '@app/engine/camera/camera-type';
import { PluginRegistry } from '@app/engine/core/plugin-registry';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { EventBus } from '@app/engine/events/event-bus';
import { EventBusEvent } from '@app/engine/events/event-bus-events';
import type { SkyObject } from '@app/engine/events/sky-object';
import { SkyCardPlugin } from '@app/plugins/sky-card/sky-card';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { vi } from 'vitest';

const RIGEL: SkyObject = { kind: 'star', name: 'Rigel', magnitude: 0.12, temperatureK: 14000, ra: 1.3724, dec: -0.1431 };
const MARS = { kind: 'body', name: 'Mars', typeText: 'Terrestrial', parent: null, orbitRadiusKm: 227_939_200, orbitPeriodDays: 687 } as SkyObject;

describe('SkyCardPlugin', () => {
  let plugin: SkyCardPlugin;
  const changePlanet = vi.fn();
  const canVisit = vi.fn(() => true);

  const click = (object: SkyObject) => EventBus.getInstance().emit(EventBusEvent.skyObjectClicked, object);
  const card = () => document.getElementById('sky-card');
  const text = () => card()?.textContent ?? '';

  beforeEach(() => {
    setupStandardEnvironment();
    changePlanet.mockClear();
    settingsManager.centerBody = 'Earth' as never;
    vi.spyOn(PluginRegistry, 'getPluginById').mockImplementation(((id: string) => (id === 'PlanetsMenuPlugin' ? { changePlanet, canVisit } : null)) as never);
    vi.spyOn(ServiceLocator.getSensorManager(), 'currentSensors', 'get' as never).mockReturnValue([] as never);
    plugin = new SkyCardPlugin();
    plugin.addJs();
  });

  afterEach(() => {
    plugin.destroy();
    vi.restoreAllMocks();
  });

  it('opens for a star in the two views from the ground only', () => {
    ServiceLocator.getMainCamera().cameraType = CameraType.FIXED_TO_EARTH;
    click(RIGEL);
    expect(plugin.isOpen).toBe(false);

    for (const view of [CameraType.ASTRONOMY, CameraType.PLANETARIUM]) {
      ServiceLocator.getMainCamera().cameraType = view;
      click(RIGEL);
      expect(plugin.isOpen).toBe(true);
      plugin.hide();
    }
    click(RIGEL);
    expect(card()?.querySelector('.sky-card-title')?.textContent).toBe('Rigel');
    expect(text()).toContain('Magnitude 0.1');
    expect(text()).toContain('Orion');
    expect(card()?.querySelector<HTMLElement>('.sky-card-fly')?.hidden).toBe(true);
  });

  it('opens for a planet in any view and flies there only from the button', () => {
    ServiceLocator.getMainCamera().cameraType = CameraType.FIXED_TO_EARTH;
    click(MARS);
    expect(text()).toContain('1.52 AU');
    expect(changePlanet).not.toHaveBeenCalled();

    card()?.querySelector<HTMLElement>('.sky-card-fly')?.click();
    expect(changePlanet).toHaveBeenCalledWith('Mars');
    expect(plugin.isOpen).toBe(false);
  });

  it('has no button for the planet the camera is already at', () => {
    settingsManager.centerBody = 'Mars' as never;
    click(MARS);
    expect(card()?.querySelector<HTMLElement>('.sky-card-fly')?.hidden).toBe(true);
  });

  it('has no button for a planet that this build does not go to', () => {
    canVisit.mockReturnValueOnce(false);
    click(MARS);
    expect(text()).toContain('1.52 AU');
    expect(card()?.querySelector<HTMLElement>('.sky-card-fly')?.hidden).toBe(true);
  });

  it('closes on Esc, on its own button and when something else is selected', () => {
    click(MARS);
    // The press counts as used, so a side menu stays open.
    expect(document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', cancelable: true }))).toBe(false);
    expect(card()?.hidden).toBe(true);

    click(MARS);
    card()?.querySelector<HTMLElement>('.sky-card-close')?.click();
    expect(card()?.hidden).toBe(true);

    click(MARS);
    EventBus.getInstance().emit(EventBusEvent.selectSatData, null as never, -1);
    expect(card()?.hidden).toBe(true);
  });

  it('credits a picture with links, and treats all text as text', () => {
    plugin.show({
      title: '<b>M31</b>',
      subtitle: '',
      rows: [],
      position: null,
      credit: { text: 'Someone', url: 'https://example.com/p', license: 'CC BY 2.0', licenseUrl: 'https://creativecommons.org/licenses/by/2.0/' },
    });
    expect(card()?.querySelector('b')).toBeNull();
    expect([...card()!.querySelectorAll('a')].map((a) => a.textContent)).toEqual(['Someone', 'CC BY 2.0']);
  });

  it('says what the map of a body shows and who made it', () => {
    click({ ...MARS, name: 'Titan', parent: 'Saturn' } as SkyObject);
    expect(text()).toContain('It is not a photograph.');
    expect([...card()!.querySelectorAll('a')].map((a) => a.textContent)).toEqual([
      'Lopes et al. (2020), data by A. Schoenfeld',
      'CC BY 4.0',
      'Lucas et al. (2014), Cassini RADAR',
      'CC BY 4.0',
    ]);

    click({ ...MARS, name: 'Jupiter' } as SkyObject);
    expect(card()!.querySelector('.sky-card-text')?.textContent).toBe('');
    expect(card()!.querySelector('a')?.textContent).toContain('Cassini');

    for (const name of ['Sun', 'Venus', 'Saturn', 'Uranus', 'Neptune']) {
      click({ ...MARS, name } as SkyObject);
      expect([...card()!.querySelectorAll('a')].map((a) => a.textContent)).toEqual(['Solar System Scope', 'CC BY 4.0']);
    }
  });

  it('leaves nothing behind when it is destroyed', () => {
    click(MARS);
    plugin.destroy();
    expect(card()).toBeNull();
  });
});
