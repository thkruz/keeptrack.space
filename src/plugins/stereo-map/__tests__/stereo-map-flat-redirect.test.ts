import { PluginRegistry } from '@app/engine/core/plugin-registry';
import { EventBus } from '@app/engine/events/event-bus';
import { EventBusEvent } from '@app/engine/events/event-bus-events';
import { SelectSatManager } from '@app/plugins/select-sat-manager/select-sat-manager';
import { StereoMap } from '@app/plugins/stereo-map/stereo-map';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { websiteInit } from '@test/generic-tests';
import { vi } from 'vitest';

HTMLCanvasElement.prototype.getContext = vi.fn(() => null) as never;

describe('StereoMap redirects to the Pro flat map (#220)', () => {
  let plugin: StereoMap;
  const flatMap = { id: 'FlatMapView', bottomIconCallback: vi.fn(), enforceLoginGate: vi.fn(() => true) };

  beforeEach(() => {
    flatMap.bottomIconCallback.mockClear();
    PluginRegistry.unregisterAllPlugins();
    setupStandardEnvironment([SelectSatManager]);
    plugin = new StereoMap();
    websiteInit(plugin);
  });

  afterEach(() => {
    PluginRegistry.unregisterAllPlugins();
    vi.restoreAllMocks();
  });

  it('M and the palette command open the flat map and not the free map when Pro has it', () => {
    PluginRegistry.addPlugin({ ...flatMap, bottomIconElementName: 'flat-map-icon' } as never);
    const emit = vi.spyOn(EventBus.getInstance(), 'emit');

    plugin.getKeyboardShortcuts()[0].callback();
    plugin
      .getCommandPaletteCommands()
      .find((c) => c.id === 'StereoMap.toggle')
      ?.callback();

    expect(flatMap.bottomIconCallback).toHaveBeenCalledTimes(2);
    expect(emit.mock.calls.some((c) => c[0] === EventBusEvent.bottomMenuClick)).toBe(false);
  });

  it('pressing M again calls the flat map toggle, which returns to 3D', () => {
    PluginRegistry.addPlugin({ ...flatMap, bottomIconElementName: 'flat-map-icon' } as never);

    plugin.bottomMenuClicked();
    plugin.bottomMenuClicked();

    expect(flatMap.bottomIconCallback).toHaveBeenCalledTimes(2);
  });

  it('opens the free map as before when there is no flat map', () => {
    PluginRegistry.unregisterAllPlugins();
    const emit = vi.spyOn(EventBus.getInstance(), 'emit');

    plugin.getKeyboardShortcuts()[0].callback();

    expect(flatMap.bottomIconCallback).not.toHaveBeenCalled();
    expect(emit.mock.calls.some((c) => c[0] === EventBusEvent.bottomMenuClick)).toBe(true);
  });
});

describe('StereoMap redirect keeps the flat map login gate', () => {
  let plugin: StereoMap;

  beforeEach(() => {
    PluginRegistry.unregisterAllPlugins();
    setupStandardEnvironment([SelectSatManager]);
    plugin = new StereoMap();
    websiteInit(plugin);
  });

  afterEach(() => {
    PluginRegistry.unregisterAllPlugins();
    vi.restoreAllMocks();
  });

  it('M and the palette command do not open a gated flat map for a signed-out user', () => {
    const gatedFlatMap = { id: 'FlatMapView', bottomIconCallback: vi.fn(), enforceLoginGate: vi.fn(() => false) };

    PluginRegistry.addPlugin({ ...gatedFlatMap, bottomIconElementName: 'flat-map-icon' } as never);

    plugin.getKeyboardShortcuts()[0].callback();
    plugin
      .getCommandPaletteCommands()
      .find((c) => c.id === 'StereoMap.toggle')
      ?.callback();

    expect(gatedFlatMap.enforceLoginGate).toHaveBeenCalledTimes(2);
    expect(gatedFlatMap.bottomIconCallback).not.toHaveBeenCalled();
  });

  it('opens the flat map once the gate allows it', () => {
    const openFlatMap = { id: 'FlatMapView', bottomIconCallback: vi.fn(), enforceLoginGate: vi.fn(() => true) };

    PluginRegistry.addPlugin({ ...openFlatMap, bottomIconElementName: 'flat-map-icon' } as never);

    plugin.bottomMenuClicked();

    expect(openFlatMap.bottomIconCallback).toHaveBeenCalledTimes(1);
  });
});
