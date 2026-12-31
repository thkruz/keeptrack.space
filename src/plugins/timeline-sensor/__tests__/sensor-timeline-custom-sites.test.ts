import { ServiceLocator } from '@app/engine/core/service-locator';
import { SatMath } from '@app/engine/math/sat-math';
import { DetailedSensor } from '@app/engine/sensors/DetailedSensor';
import { SelectSatManager } from '@app/plugins/select-sat-manager/select-sat-manager';
import { SensorTimeline } from '@app/plugins/timeline-sensor/sensor-timeline';
import { defaultSensor } from '@test/environment/apiMocks';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { SpaceObjectType } from 'ootk';
import { vi } from 'vitest';

const site = (n: number): DetailedSensor =>
  Object.assign(defaultSensor.clone(), {
    objName: `Custom Sensor-${n}`,
    uiName: `Site ${n}`,
    sensorId: undefined,
    isCustomSensor: true,
    type: SpaceObjectType.OPTICAL,
  }) as DetailedSensor;

describe('SensorTimeline with custom sites', () => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let t: any;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let sm: any;
  const names = () => t.enabledSensors_.map((s: DetailedSensor) => s.objName);

  beforeEach(() => {
    setupStandardEnvironment([SelectSatManager]);
    sm = ServiceLocator.getSensorManager();
    sm.currentSensors = [];
    sm.secondarySensors = [];
    t = new SensorTimeline();
    t.allSensorLists_.length = 0;
    t.enabledSensors_ = [];
    t.updateTimeline = vi.fn();
    t.ctxStatic_ = { reset: vi.fn() };
    document.body.innerHTML = '<div id="sensor-timeline-sensor-list"></div>';
  });

  afterEach(() => {
    document.body.innerHTML = '';
    sm.currentSensors = [];
    sm.secondarySensors = [];
    vi.restoreAllMocks();
  });

  it('switches on the sites in use, keeps one the user switched off, and drops sites no longer in use', () => {
    const [a, b, c] = [site(1), site(2), site(3)];

    sm.currentSensors = [a, b];
    sm.secondarySensors = [b, c];
    t.syncCustomSites_();
    expect(names()).toEqual(['Custom Sensor-1', 'Custom Sensor-2', 'Custom Sensor-3']);

    t.enabledSensors_.splice(1, 1);
    t.syncCustomSites_();
    expect(names()).toEqual(['Custom Sensor-1', 'Custom Sensor-3']);

    sm.currentSensors = [];
    t.syncCustomSites_();
    expect(names()).toEqual(['Custom Sensor-2', 'Custom Sensor-3'].slice(1));
  });

  it('shows the passes of a custom telescope although it has no forecast, but not those of a built-in one', () => {
    const builtIn = Object.assign(site(9), { objName: 'GEODSS', sensorId: 7, isCustomSensor: false }) as DetailedSensor;

    sm.currentSensors = [site(1)];
    t.syncCustomSites_();
    t.useWeather = true;
    t.detailedPlot = false;
    vi.spyOn(SatMath, 'getRae').mockReturnValue({ rng: 1000, el: 45, az: 90 } as never);
    vi.spyOn(SensorTimeline as never, 'isRaeInFov_').mockReturnValue(true as never);
    vi.spyOn(SensorTimeline, 'checkObservable').mockReturnValue(true);
    const start = new Date('2026-12-30T00:00:00Z');
    const passesOf = (sensor: DetailedSensor) => {
      const [observable, inFov, night, clear] = [0, 1, 2, 3].map(() => ({ sensor, type: '', passes: [] as unknown[] }));

      t.scanSensorWindow_(sensor, { sccNum: '5', satrec: {} }, start, new Date(start.getTime() + 3600_000), null, observable, inFov, night, clear);

      return [observable.passes.length, inFov.passes.length];
    };

    expect(passesOf(t.customSites_[0])).toEqual([1, 1]);
    expect(passesOf(builtIn)).toEqual([0, 1]);
  });

  it('redraws an open timeline when a second site is added or removed', () => {
    const [first, second] = [site(1), site(2)];

    t.addJs();
    sm.currentSensors = [first];
    vi.spyOn(sm, 'updatePositionCruncher_').mockImplementation(() => undefined);
    vi.spyOn(sm, 'cameraToCurrentSensor_').mockImplementation(() => undefined);
    sm.addSecondarySensor(second);
    expect(t.updateTimeline).not.toHaveBeenCalled();

    t.isMenuButtonActive = true;
    sm.removeSensor(second);
    expect(t.updateTimeline).toHaveBeenCalledTimes(1);
    sm.addSecondarySensor(second);
    expect(t.updateTimeline).toHaveBeenCalledTimes(2);
    sm.clearSecondarySensors();
    expect(t.updateTimeline.mock.calls.length).toBeGreaterThan(2);
  });

  it('never sends the location of a custom site to the weather service', () => {
    const builtIn = Object.assign(defaultSensor.clone(), { objName: 'GEODSS', sensorId: 7, type: SpaceObjectType.OPTICAL }) as DetailedSensor;

    t.enabledSensors_ = [builtIn];
    sm.currentSensors = [site(1), site(2)];
    t.syncCustomSites_();
    const input = t.buildWeatherInput_();

    expect(input.map((w: { id: number }) => w.id)).toEqual([7]);
    const report = { ok: 1 };

    expect(t.mapWeatherToSensors_(input, [report])).toEqual([report, null, null]);
  });
});
