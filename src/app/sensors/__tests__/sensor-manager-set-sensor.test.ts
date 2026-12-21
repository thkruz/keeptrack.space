import { type SensorGroup, sensorGroups } from '@app/app/data/catalogs/sensor-groups';
import { sensors } from '@app/app/data/catalogs/sensors';
import { SensorManager } from '@app/app/sensors/sensorManager';
import { PluginRegistry } from '@app/engine/core/plugin-registry';
import { EventBus } from '@app/engine/events/event-bus';
import { EventBusEvent } from '@app/engine/events/event-bus-events';
import { DetailedSensor } from '@app/engine/sensors/DetailedSensor';
import * as getElModule from '@app/engine/utils/get-el';
import { defaultSensor } from '@test/environment/apiMocks';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/* eslint-disable @typescript-eslint/no-explicit-any */
const makeSensor = (over: Partial<DetailedSensor>): DetailedSensor => {
  const s = defaultSensor.clone();

  Object.assign(s, over);

  return s;
};

describe('SensorManager sensor selection helpers', () => {
  let mgr: SensorManager;
  const p = () => mgr as any;
  const added: string[] = [];
  let groupsLength = 0;
  let setHtml: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    setupStandardEnvironment();
    mgr = new SensorManager();
    groupsLength = sensorGroups.length;
    document.body.innerHTML = '<div id="sensor-info-title">old</div><div id="sensor-type"></div><div id="sensor-country"></div>';
    setHtml = vi.spyOn(getElModule, 'setInnerHtml').mockImplementation(() => undefined);
  });

  afterEach(() => {
    for (const key of added.splice(0)) {
      delete (sensors as any)[key];
    }
    sensorGroups.length = groupsLength;
    vi.restoreAllMocks();
  });

  it('isSensorCruncherMessageReady_ needs markers with a sensor and in-view sats without one', () => {
    const ready = (sensor: unknown, msg: object) => (SensorManager as any).isSensorCruncherMessageReady_(sensor, msg);

    expect(ready('x', { sensorMarkerArray: [1] })).toBe(true);
    expect(ready('x', { sensorMarkerArray: [] })).toBe(false);
    expect(ready('x', {})).toBe(false);
    expect(ready(null, { satInView: [1] })).toBe(true);
    expect(ready(null, { satInView: [] })).toBe(false);
    expect(ready(null, { sensorMarkerArray: [1] })).toBe(false);
  });

  it('selectCustomSensor_ builds the title link with textContent and fills type and country', () => {
    const custom = makeSensor({ name: '<b>Mine</b>', country: 'Testland', url: '', isCustomSensor: true });

    vi.spyOn(custom, 'getTypeString').mockReturnValue('Radar');
    p().selectCustomSensor_(custom);
    const link = document.querySelector('#sensor-info-title a') as HTMLAnchorElement;

    expect(link.textContent).toBe('<b>Mine</b>');
    expect(document.getElementById('sensor-info-title')?.querySelector('b')).toBeNull();
    expect(setHtml).toHaveBeenCalledWith('sensor-type', 'Radar');
    expect(setHtml).toHaveBeenCalledWith('sensor-country', 'Testland');
    expect(mgr.currentSensors).toEqual([custom]);
    expect(mgr.sensorTitle).toBe('<b>Mine</b>');
  });

  it('selectCustomSensor_ falls back to Unknown Sensor and still sets the title without the info DOM', () => {
    const custom = makeSensor({ name: 'NoType', type: undefined, country: undefined });

    p().selectCustomSensor_(custom);
    expect(setHtml).toHaveBeenCalledWith('sensor-type', 'Unknown Sensor');
    expect(setHtml).toHaveBeenCalledWith('sensor-country', '');
    document.body.innerHTML = '';
    p().selectCustomSensor_(custom);
    expect(mgr.sensorTitle).toBe('NoType');
  });

  it('selectSensorGroup_ loads the sensors of a named group and reports whether one matched', () => {
    const a = makeSensor({ objName: 'GRP-A' });

    (sensors as any)['grp-a'] = a;
    added.push('grp-a');
    sensorGroups.push({ name: 'grp-test', header: 'Group Header', topLink: { name: 'x', badge: 'y' }, list: ['grp-a', 'missing-key'] } as SensorGroup);

    expect(p().selectSensorGroup_('grp-test')).toBe(true);
    expect(mgr.sensorTitle).toBe('Group Header');
    expect(mgr.currentSensors).toEqual([a]);
    expect(p().selectSensorGroup_('no-such-group')).toBe(false);
  });

  it('selectMatchingSensors_ matches by objName and rewrites the info DOM', () => {
    const named = makeSensor({ objName: 'ONLY-ONE', name: 'Only One', country: 'Land', sensorId: 90001 });

    (sensors as any)['only-one'] = named;
    added.push('only-one');
    p().selectMatchingSensors_('ONLY-ONE', 90002);

    expect(mgr.currentSensors).toEqual([named]);
    expect(mgr.sensorTitle).toBe('Only One');
    expect(document.querySelector('#sensor-info-title a')?.textContent).toBe('Only One');
    expect(setHtml).toHaveBeenCalledWith('sensor-country', 'Land');
  });

  it('selectMatchingSensors_ matches by sensor object and by sensor id, and skips non-sensors', () => {
    const byObj = makeSensor({ objName: 'BY-OBJ', sensorId: 90010 });
    const byId = makeSensor({ objName: 'BY-ID', sensorId: 90011 });

    (sensors as any)['by-obj'] = byObj;
    (sensors as any)['by-id'] = byId;
    (sensors as any)['not-a-sensor'] = { objName: 'BY-OBJ' };
    added.push('by-obj', 'by-id', 'not-a-sensor');
    p().selectMatchingSensors_(byObj, 12345);
    expect(mgr.currentSensors).toEqual([byObj]);
    p().selectMatchingSensors_(null, 90011);
    expect(mgr.currentSensors).toEqual([byId]);
  });

  it('updateMatchedSensorInfo_ writes the title link and falls back to Unknown Sensor without a type', () => {
    mgr.currentSensors = [makeSensor({ name: 'Named', url: 'https://example.invalid/x', country: undefined })];
    p().updateMatchedSensorInfo_();
    expect(document.getElementById('sensor-info-title')?.innerHTML).toBe('<a href="">Named</a>');
    expect(setHtml).toHaveBeenCalledWith('sensor-country', '');
    mgr.currentSensors = [makeSensor({ name: 'NoType', type: undefined })];
    p().updateMatchedSensorInfo_();
    expect(setHtml).toHaveBeenCalledWith('sensor-type', 'Unknown Sensor');
  });

  it('resetSensorPlugins_ turns the named bottom icons off in order and tolerates missing plugins', () => {
    const calls: string[] = [];
    const fake = (name: string) => ({
      setBottomIconToUnselected: () => calls.push(`${name}:unselected`),
      setBottomIconToDisabled: () => calls.push(`${name}:disabled`),
    });

    vi.spyOn(PluginRegistry, 'getPluginByName').mockImplementation(((name: string) => (name === 'SensorFov' ? null : fake(name))) as never);
    p().resetSensorPlugins_();
    expect(calls).toEqual([
      'SensorInfoPlugin:unselected',
      'SensorInfoPlugin:disabled',
      'SensorSurvFence:unselected',
      'SensorSurvFence:disabled',
      'LookAnglesPlugin:unselected',
      'LookAnglesPlugin:disabled',
      'Planetarium:unselected',
      'Planetarium:disabled',
      'Astronomy:unselected',
      'Astronomy:disabled',
    ]);
  });

  it('resetSensorSelected clears selections, schedules the colour reset and announces resetSensor', () => {
    vi.useFakeTimers();
    const emit = vi.spyOn(EventBus.getInstance(), 'emit');

    vi.spyOn(mgr, 'setSensor').mockImplementation(() => undefined);
    vi.spyOn(p(), 'resetSensorPlugins_').mockImplementation(() => undefined);
    mgr.secondarySensors = [makeSensor({})];
    mgr.stfSensors = [makeSensor({})];
    vi.spyOn(mgr, 'isSensorSelected').mockReturnValue(false);
    mgr.resetSensorSelected();
    expect(mgr.setSensor).toHaveBeenCalledWith(null);
    expect(mgr.secondarySensors).toEqual([]);
    expect(mgr.stfSensors).toEqual([]);
    expect(emit).toHaveBeenCalledWith(EventBusEvent.resetSensor);
    expect(p().resetTimeoutId_).not.toBeNull();
    vi.advanceTimersByTime(2000);
    expect(p().resetTimeoutId_).toBeNull();
    vi.useRealTimers();
  });
});
