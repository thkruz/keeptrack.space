import { SensorManager } from '@app/app/sensors/sensorManager';
import { Container } from '@app/engine/core/container';
import { Singletons } from '@app/engine/core/interfaces';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { EventBus } from '@app/engine/events/event-bus';
import { EventBusEvent } from '@app/engine/events/event-bus-events';
import { DateTimeManager } from '@app/plugins/date-time-manager/date-time-manager';
import { SensorFov } from '@app/plugins/sensor-fov/sensor-fov';
import { SensorListPlugin } from '@app/plugins/sensor-list/sensor-list';
import { TopMenu } from '@app/plugins/top-menu/top-menu';
import { defaultSensor } from '@test/environment/apiMocks';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { standardPluginMenuButtonTests, standardPluginSuite, websiteInit } from '@test/generic-tests';
import { vi } from 'vitest';

describe('SensorFov', () => {
  beforeEach(() => {
    setupStandardEnvironment([TopMenu, DateTimeManager, SensorListPlugin]);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  standardPluginSuite(SensorFov, 'SensorFov');
});

describe('SensorFov_class', () => {
  let SensorFovPlugin: SensorFov;

  beforeEach(() => {
    setupStandardEnvironment([TopMenu, DateTimeManager, SensorListPlugin]);
    SensorFovPlugin = new SensorFov();
  });

  standardPluginSuite(SensorFov, 'SensorFov');
  standardPluginMenuButtonTests(SensorFov, 'SensorFov');

  // Test bottom menu click responses
  it('test_bottom_menu_click', () => {
    websiteInit(SensorFovPlugin);

    expect(() => EventBus.getInstance().emit(EventBusEvent.bottomMenuClick, SensorFovPlugin.bottomIconElementName)).not.toThrow();

    const sensorManagerInstance = new SensorManager();

    sensorManagerInstance.isSensorSelected = vi.fn().mockReturnValue(true);
    Container.getInstance().registerSingleton(Singletons.SensorManager, sensorManagerInstance);
    expect(() => EventBus.getInstance().emit(EventBusEvent.bottomMenuClick, SensorFovPlugin.bottomIconElementName)).not.toThrow();
  });

  // Test changing sensor
  it('test_change_sensor', () => {
    websiteInit(SensorFovPlugin);

    expect(() => EventBus.getInstance().emit(EventBusEvent.setSensor, 'sensor', 1)).not.toThrow();
    expect(() => EventBus.getInstance().emit(EventBusEvent.setSensor, null, null)).not.toThrow();
    expect(() => EventBus.getInstance().emit(EventBusEvent.setSensor, defaultSensor, 0)).not.toThrow();
    expect(() => EventBus.getInstance().emit(EventBusEvent.setSensor, null, null)).not.toThrow();
    expect(() => EventBus.getInstance().emit(EventBusEvent.setSensor, defaultSensor, 2)).not.toThrow();
  });
});

describe('SensorFov methods', () => {
  let plugin: SensorFov;
  let fovHandler: (sensor?: unknown) => void;

  beforeEach(() => {
    setupStandardEnvironment([TopMenu, DateTimeManager, SensorListPlugin]);
    const onSpy = vi.spyOn(EventBus.getInstance(), 'on');

    plugin = new SensorFov();
    plugin.init();
    // sensor-fov registers its sensorDotSelected handler last (after dependency inits)
    const handlers = onSpy.mock.calls.filter((c) => c[0] === EventBusEvent.sensorDotSelected).map((c) => c[1] as (sensor?: unknown) => void);

    fovHandler = handlers[handlers.length - 1];
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('marks the center of each limited custom sensor while the layer is on', () => {
    const custom = (n: number, limits: object) =>
      Object.assign(defaultSensor.clone(), { objName: `Custom Sensor-${n}`, isCustomSensor: true, minEl: 30, maxEl: 60, maxRng: 1000, ...limits });
    const limited = custom(1, { minAz: 350, maxAz: 20 });
    const fullSky = custom(2, { minAz: 0, maxAz: 360 });
    const lines = ServiceLocator.getLineManager();
    const sm = ServiceLocator.getSensorManager();
    const create = vi.spyOn(lines, 'createSensorToRae');
    const frame = () => EventBus.getInstance().emit(EventBusEvent.update, 0 as never);

    lines.lines.length = 0;
    sm.currentSensors = [limited, fullSky, defaultSensor];
    sm.secondarySensors = [];
    plugin.isMenuButtonActive = false;
    frame();
    expect(lines.lines).toHaveLength(0);

    plugin.isMenuButtonActive = true;
    frame();
    frame();
    expect(create).toHaveBeenCalledTimes(1);
    expect(create.mock.calls[0][1]).toMatchObject({ az: 5, el: 45, rng: 1000 });
    expect(lines.lines).toHaveLength(1);

    // A line that the user clears stays away
    lines.lines.length = 0;
    frame();
    expect(lines.lines).toHaveLength(0);

    plugin.isMenuButtonActive = false;
    frame();
    plugin.isMenuButtonActive = true;
    frame();
    expect(lines.lines).toHaveLength(1);

    sm.currentSensors = [fullSky];
    frame();
    expect(lines.lines).toHaveLength(0);
  });

  it('exposes the bottom-icon config', () => {
    expect(plugin.getBottomIconConfig().elementName).toBe('sensor-fov-bottom-icon');
  });

  it('sensorDotSelected handler enables with a sensor and disables without', () => {
    const enable = vi.spyOn(plugin, 'setBottomIconToEnabled').mockImplementation(() => undefined);
    const disable = vi.spyOn(plugin, 'setBottomIconToDisabled').mockImplementation(() => undefined);
    const unselect = vi.spyOn(plugin, 'setBottomIconToUnselected').mockImplementation(() => undefined);

    fovHandler(defaultSensor);
    expect(enable).toHaveBeenCalled();

    fovHandler(undefined);
    expect(disable).toHaveBeenCalled();
    expect(unselect).toHaveBeenCalled();
  });

  it('disableFovView unselects the icon and emits no marker event', () => {
    const emitSpy = vi.spyOn(EventBus.getInstance(), 'emit').mockImplementation(() => undefined as never);
    const unselect = vi.spyOn(plugin, 'setBottomIconToUnselected').mockImplementation(() => undefined);

    plugin.isMenuButtonActive = false;
    plugin.onBottomIconClick();

    expect(emitSpy).not.toHaveBeenCalled();
    expect(unselect).toHaveBeenCalled();
  });

  it('onBottomIconClick enables the FOV view when active', () => {
    const select = vi.spyOn(plugin, 'setBottomIconToSelected').mockImplementation(() => undefined);

    plugin.isMenuButtonActive = true;
    plugin.onBottomIconClick();
    expect(select).toHaveBeenCalled();
  });

  it('bridges bottomIconCallback to onBottomIconClick', () => {
    const spy = vi.spyOn(plugin, 'onBottomIconClick');

    plugin.bottomIconCallback();
    expect(spy).toHaveBeenCalled();
  });
});
