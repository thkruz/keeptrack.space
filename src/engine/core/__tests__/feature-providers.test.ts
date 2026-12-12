import { FeatureProviders } from '@app/engine/core/feature-providers';
import { PluginRegistry } from '@app/engine/core/plugin-registry';
import { DateTimeManager } from '@app/plugins/date-time-manager/date-time-manager';
import { NightToggle } from '@app/plugins/night-toggle/night-toggle';
import { SensorFov } from '@app/plugins/sensor-fov/sensor-fov';
import { SensorListPlugin } from '@app/plugins/sensor-list/sensor-list';
import { SensorSurvFence } from '@app/plugins/sensor-surv/sensor-surv-fence';
import { TimeMachine } from '@app/plugins/time-machine/time-machine';
import { TopMenu } from '@app/plugins/top-menu/top-menu';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { websiteInit } from '@test/generic-tests';
import { vi } from 'vitest';

/*
 * The engine reads optional app features only through FeatureProviders. These tests pin the
 * contract: plugins fill their slot on init, unregistering every plugin empties every slot, and
 * an empty slot reads as "feature off".
 */
describe('FeatureProviders', () => {
  beforeEach(() => {
    setupStandardEnvironment([TopMenu, DateTimeManager, SensorListPlugin]);
  });

  afterEach(() => {
    FeatureProviders.clear();
    vi.restoreAllMocks();
  });

  it('reads as feature off when nothing is registered', () => {
    FeatureProviders.clear();

    expect(FeatureProviders.timeReplay).toBeNull();
    expect(FeatureProviders.watchedObjects).toBeNull();
    expect(FeatureProviders.isAnySensorOverlayActive()).toBe(false);
  });

  it('is emptied when all plugins are unregistered', () => {
    FeatureProviders.setTimeReplay({ isActive: () => true, stop: vi.fn() });
    FeatureProviders.setWatchedObjects({ entries: [{ id: 1 }], hasAnyInView: () => true });
    FeatureProviders.setFieldOfView({ isActive: () => true, disable: vi.fn() });
    FeatureProviders.setSurveillanceFence({ isActive: () => true, disable: vi.fn() });

    PluginRegistry.unregisterAllPlugins();

    expect(FeatureProviders.timeReplay).toBeNull();
    expect(FeatureProviders.watchedObjects).toBeNull();
    expect(FeatureProviders.fieldOfView).toBeNull();
    expect(FeatureProviders.surveillanceFence).toBeNull();
  });

  it('TimeMachine registers a replay that reports its state and stops on request', () => {
    const plugin = new TimeMachine();

    websiteInit(plugin);
    const replay = FeatureProviders.timeReplay!;

    expect(replay.isActive()).toBe(false);
    plugin.isTimeMachineRunning = true;
    expect(replay.isActive()).toBe(true);
    replay.stop();
    expect(plugin.isTimeMachineRunning).toBe(false);
  });

  it('SensorFov and SensorSurvFence register overlays that follow their menu buttons', () => {
    const fov = new SensorFov();
    const fence = new SensorSurvFence();

    websiteInit(fov);
    websiteInit(fence);

    expect(FeatureProviders.isAnySensorOverlayActive()).toBe(false);

    fov.setBottomIconToEnabled();
    fov.setBottomIconToSelected();
    expect(FeatureProviders.fieldOfView!.isActive()).toBe(true);
    FeatureProviders.fieldOfView!.disable();
    expect(fov.isMenuButtonActive).toBe(false);

    fence.setBottomIconToEnabled();
    fence.setBottomIconToSelected();
    expect(FeatureProviders.surveillanceFence!.isActive()).toBe(true);
    expect(FeatureProviders.isAnySensorOverlayActive()).toBe(true);
    FeatureProviders.surveillanceFence!.disable();
    expect(fence.isMenuButtonActive).toBe(false);
  });

  it('DateTimeManager registers a rate control that defers to the engine until its calendar exists', () => {
    // The standard environment already loads DateTimeManager
    const plugin = PluginRegistry.getPlugin(DateTimeManager)!;

    const control = FeatureProviders.propRateControl!;

    expect(control).not.toBeNull();

    const update = vi.fn();

    plugin.calendar = { updatePropRate: update } as unknown as DateTimeManager['calendar'];
    expect(control.updatePropRate(5)).toBe(true);
    expect(update).toHaveBeenCalledWith(5);

    plugin.calendar = undefined as unknown as DateTimeManager['calendar'];
    expect(control.updatePropRate(2)).toBe(false);
  });

  it('NightToggle registers a provider that lights its icon', () => {
    const plugin = new NightToggle();

    websiteInit(plugin);
    plugin.setBottomIconToEnabled();
    plugin.setBottomIconToUnselected(false);
    expect(plugin.isMenuButtonActive).toBe(false);

    FeatureProviders.nightToggle!.showSelected();
    expect(plugin.isMenuButtonActive).toBe(true);
  });

  it('keeps a provider hidden when its plugin fails to finish init', () => {
    FeatureProviders.clear();
    const plugin = new TimeMachine();

    // Fails after addJs() has registered the replay, before the plugin is in the registry
    vi.spyOn(PluginRegistry, 'addPlugin').mockImplementation(() => {
      throw new Error('boom');
    });

    expect(() => websiteInit(plugin)).toThrow('boom');
    expect(FeatureProviders.timeReplay).toBeNull();
  });

  it('restores the earlier provider when a duplicate plugin id fails to register', () => {
    const first = new TimeMachine();

    websiteInit(first);
    const firstReplay = FeatureProviders.timeReplay;

    expect(firstReplay).not.toBeNull();

    const second = new TimeMachine();

    expect(() => second.init()).toThrow(/already registered/u);
    expect(FeatureProviders.timeReplay).toBe(firstReplay);
  });
});
