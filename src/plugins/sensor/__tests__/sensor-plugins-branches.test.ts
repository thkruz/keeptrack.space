import { SoundNames } from '@app/engine/audio/sounds';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { EventBus } from '@app/engine/events/event-bus';
import { EventBusEvent } from '@app/engine/events/event-bus-events';
import { SatMath } from '@app/engine/math/sat-math';
import { SensorToMoonLine } from '@app/engine/rendering/line-manager/sensor-to-moon-line';
import { SensorToSunLine } from '@app/engine/rendering/line-manager/sensor-to-sun-line';
import { DetailedSensor } from '@app/engine/sensors/DetailedSensor';
import { getEl } from '@app/engine/utils/get-el';
import { keepTrackApi } from '@app/keepTrackApi';
import { SelectSatManager } from '@app/plugins/select-sat-manager/select-sat-manager';
import { LookAnglesPlugin } from '@app/plugins/sensor/look-angles-plugin';
import { MultiSensorLookAnglesPlugin } from '@app/plugins/sensor/multi-sensor-look-angles-plugin';
import { SensorInfoPlugin } from '@app/plugins/sensor/sensor-info-plugin';
import { defaultSat, defaultSensor } from '@test/environment/apiMocks';
import { mockSelection } from '@test/environment/selection-requests';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { websiteInit } from '@test/generic-tests';
import { Degrees, Kilometers } from 'ootk';
import { vi } from 'vitest';

/* eslint-disable @typescript-eslint/no-explicit-any */

describe('LookAnglesPlugin enablement, action signal and title', () => {
  let plugin: any;

  beforeEach(() => {
    setupStandardEnvironment([SelectSatManager]);
    plugin = new LookAnglesPlugin();
    websiteInit(plugin);
    vi.spyOn(plugin, 'getlookangles_').mockReturnValue([]);
    vi.spyOn(plugin, 'setBottomIconToEnabled').mockImplementation(() => undefined);
    vi.spyOn(plugin, 'setBottomIconToDisabled').mockImplementation(() => undefined);
    vi.spyOn(plugin, 'closeSideMenu').mockImplementation(() => undefined);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('enables the icon for a satellite with a sensor and only recomputes when the menu is open', () => {
    vi.spyOn(ServiceLocator.getSensorManager(), 'isSensorSelected').mockReturnValue(true);
    plugin.isMenuButtonActive = false;
    plugin.checkIfCanBeEnabled_(defaultSat);
    expect(plugin.setBottomIconToEnabled).toHaveBeenCalledTimes(1);
    expect(plugin.getlookangles_).not.toHaveBeenCalled();

    plugin.isMenuButtonActive = true;
    plugin.checkIfCanBeEnabled_(defaultSat);
    expect(plugin.getlookangles_).toHaveBeenCalledWith(defaultSat);
    expect(plugin.setBottomIconToDisabled).not.toHaveBeenCalled();
  });

  it('disables the icon, closing an open menu, without a satellite or sensor', () => {
    const sm = ServiceLocator.getSensorManager();
    const selected = vi.spyOn(sm, 'isSensorSelected').mockReturnValue(false);

    plugin.isMenuButtonActive = true;
    plugin.checkIfCanBeEnabled_(defaultSat);
    expect(plugin.closeSideMenu).toHaveBeenCalledTimes(1);
    expect(plugin.setBottomIconToDisabled).toHaveBeenCalledTimes(1);

    plugin.isMenuButtonActive = false;
    selected.mockReturnValue(true);
    plugin.checkIfCanBeEnabled_(null);
    plugin.checkIfCanBeEnabled_({ isSatellite: () => false });
    expect(plugin.closeSideMenu).toHaveBeenCalledTimes(1);
    expect(plugin.setBottomIconToDisabled).toHaveBeenCalledTimes(3);
    expect(plugin.setBottomIconToEnabled).not.toHaveBeenCalled();
  });

  it('emits the action signal once per satellite and sensor pair', () => {
    const emit = vi.spyOn(EventBus.getInstance(), 'emit');
    const sensor = { objName: 'S1', name: 'Sensor One' };

    plugin.emitActionUsed_(defaultSat, []);
    plugin.emitActionUsed_(defaultSat, [{}]);
    expect(emit).not.toHaveBeenCalled();

    plugin.emitActionUsed_(defaultSat, [sensor]);
    plugin.emitActionUsed_(defaultSat, [sensor]);
    expect(emit).toHaveBeenCalledTimes(1);
    expect(emit).toHaveBeenCalledWith(EventBusEvent.pluginActionUsed, plugin.id, { satId: defaultSat.id, sensorId: 'S1' });

    plugin.emitActionUsed_(defaultSat, [{ name: 'Only Name' }]);
    expect(emit).toHaveBeenCalledTimes(2);
    expect(emit).toHaveBeenLastCalledWith(EventBusEvent.pluginActionUsed, plugin.id, { satId: defaultSat.id, sensorId: 'Only Name' });
  });

  it('titles the table with the sensor system and name, the plain name, or the default heading', () => {
    const title = getEl('looks-title')!;
    const set = (sensor: unknown) => (LookAnglesPlugin as any).setTitle_(defaultSat, sensor);

    set({ system: 'Sys', name: 'Nm' });
    expect(title.textContent).toContain(`Sys (Nm)`);
    expect(title.textContent).toContain(defaultSat.name);
    set({ name: 'Plain' });
    expect(title.textContent).toContain('Plain');
    expect(title.textContent).not.toContain('Sys');
    set(undefined);
    expect(title.textContent).not.toContain(defaultSat.name);
    expect(title.textContent).not.toBe('');
    title.remove();
    expect(() => set({ name: 'x' })).not.toThrow();
  });
});

describe('MultiSensorLookAnglesPlugin callbacks and propagation', () => {
  let plugin: any;

  beforeEach(() => {
    setupStandardEnvironment([SelectSatManager]);
    plugin = new MultiSensorLookAnglesPlugin();
    websiteInit(plugin);
    vi.spyOn(plugin, 'refreshSideMenuData').mockImplementation(() => undefined);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('bottom icon refreshes only for a selected satellite', () => {
    const getSelected = vi.fn().mockReturnValue({ isSatellite: () => false });

    mockSelection({ getSelectedSat: getSelected });
    plugin.bottomIconCallback();
    expect(plugin.refreshSideMenuData).not.toHaveBeenCalled();
    getSelected.mockReturnValue(null);
    plugin.bottomIconCallback();
    expect(plugin.refreshSideMenuData).not.toHaveBeenCalled();
    getSelected.mockReturnValue(defaultSat);
    plugin.bottomIconCallback();
    expect(plugin.refreshSideMenuData).toHaveBeenCalledWith(defaultSat);
  });

  it('static offset changes refresh the table for a satellite and are ignored otherwise', () => {
    const getSelected = vi.fn().mockReturnValue(null);

    mockSelection({ getSelectedSat: getSelected });
    const handler = (): void => EventBus.getInstance().emit(EventBusEvent.staticOffsetChange, 0);

    handler();
    expect(plugin.refreshSideMenuData).not.toHaveBeenCalled();
    getSelected.mockReturnValue(defaultSat);
    handler();
    expect(plugin.refreshSideMenuData).toHaveBeenCalledWith(defaultSat);
  });

  it('enables on satellite selection with a sensor and disables otherwise', () => {
    const enable = vi.spyOn(plugin, 'setBottomIconToEnabled').mockImplementation(() => undefined);
    const disable = vi.spyOn(plugin, 'setBottomIconToDisabled').mockImplementation(() => undefined);
    const close = vi.spyOn(plugin, 'closeSideMenu').mockImplementation(() => undefined);
    const selected = vi.spyOn(ServiceLocator.getSensorManager(), 'isSensorSelected').mockReturnValue(true);

    plugin.isMenuButtonActive = true;
    plugin.checkIfCanBeEnabled_(defaultSat);
    expect(enable).toHaveBeenCalledTimes(1);
    expect(plugin.refreshSideMenuData).toHaveBeenCalledWith(defaultSat);

    plugin.isMenuButtonActive = false;
    plugin.checkIfCanBeEnabled_(defaultSat);
    expect(plugin.refreshSideMenuData).toHaveBeenCalledTimes(1);

    selected.mockReturnValue(false);
    plugin.checkIfCanBeEnabled_(defaultSat);
    expect(close).not.toHaveBeenCalled();
    plugin.isMenuButtonActive = true;
    plugin.checkIfCanBeEnabled_(undefined);
    expect(close).toHaveBeenCalledTimes(1);
    expect(disable).toHaveBeenCalledTimes(2);
  });

  describe('propagateMultiSite_', () => {
    const now = new Date('2024-01-01T00:00:00Z');
    const sensor = { ...defaultSensor, objName: 'SENSOR-X' } as unknown as DetailedSensor;
    const empty = { time: '', el: 0, az: 0, rng: 0, objName: '' };

    it('returns an empty row when the position cannot be computed', () => {
      vi.spyOn(SatMath, 'getRae').mockReturnValue({ az: null, el: 10, rng: 100 } as never);
      expect((MultiSensorLookAnglesPlugin as any).propagateMultiSite_(now, {}, sensor)).toEqual(empty);
    });

    it.each([
      ['elevation', { az: 1, el: null, rng: 5 }],
      ['range', { az: 1, el: 2, rng: null }],
    ])('returns an empty row when the %s is missing', (_name, rae) => {
      vi.spyOn(SatMath, 'getRae').mockReturnValue(rae as never);
      const check = vi.spyOn(SatMath, 'checkIsInView');

      expect((MultiSensorLookAnglesPlugin as any).propagateMultiSite_(now, {}, sensor)).toEqual(empty);
      expect(check).not.toHaveBeenCalled();
    });

    it('labels an in-view row with an empty name for an unnamed sensor', () => {
      vi.spyOn(SatMath, 'getRae').mockReturnValue({ az: 1, el: 2, rng: 3 } as never);
      vi.spyOn(SatMath, 'checkIsInView').mockReturnValue(true);
      expect((MultiSensorLookAnglesPlugin as any).propagateMultiSite_(now, {}, {} as never).objName).toBe('');
    });

    it('returns the angles when the satellite is in view', () => {
      vi.spyOn(SatMath, 'getRae').mockReturnValue({ az: 120 as Degrees, el: 33 as Degrees, rng: 900 as Kilometers } as never);
      vi.spyOn(SatMath, 'checkIsInView').mockReturnValue(true);
      expect((MultiSensorLookAnglesPlugin as any).propagateMultiSite_(now, {}, sensor)).toEqual({
        time: now.toISOString(),
        el: 33,
        az: 120,
        rng: 900,
        objName: 'SENSOR-X',
      });
    });

    it('returns an empty row when the satellite is outside the field of view', () => {
      vi.spyOn(SatMath, 'getRae').mockReturnValue({ az: 120, el: 33, rng: 900 } as never);
      vi.spyOn(SatMath, 'checkIsInView').mockReturnValue(false);
      expect((MultiSensorLookAnglesPlugin as any).propagateMultiSite_(now, {}, sensor)).toEqual(empty);
    });
  });
});

describe('SensorInfoPlugin line toggles', () => {
  let plugin: any;
  let lineManager: { lines: any[]; createSensorToSun: ReturnType<typeof vi.fn>; createSensorToMoon: ReturnType<typeof vi.fn> };
  let play: ReturnType<typeof vi.spyOn>;
  let toast: ReturnType<typeof vi.spyOn>;

  const sunLine = (): any => Object.assign(Object.create(SensorToSunLine.prototype), { isGarbage: false });
  const moonLine = (): any => Object.assign(Object.create(SensorToMoonLine.prototype), { isGarbage: false });
  const label = (id: string): string => getEl(id)!.querySelector('.kt-action-label')!.textContent ?? '';

  beforeEach(() => {
    setupStandardEnvironment([]);
    plugin = new SensorInfoPlugin();
    websiteInit(plugin);
    lineManager = { lines: [], createSensorToSun: vi.fn(), createSensorToMoon: vi.fn() };
    vi.spyOn(ServiceLocator, 'getLineManager').mockReturnValue(lineManager as never);
    vi.spyOn(keepTrackApi, 'getLineManager').mockReturnValue(lineManager as never);
    play = vi.spyOn(ServiceLocator.getSoundManager()!, 'play').mockImplementation(() => undefined);
    toast = vi.spyOn(ServiceLocator.getUiManager(), 'toast').mockImplementation(() => undefined);
    play.mockClear();
    toast.mockClear();
    ServiceLocator.getSensorManager().currentSensors = [defaultSensor];
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('syncs the button labels and flags with the lines that exist', () => {
    const sun = sunLine();
    const moon = moonLine();

    plugin.checkIfLinesVisible_({ lines: [sun, moon, {}] });
    expect(plugin.isSunLineVisible_).toBe(true);
    expect(plugin.isMoonLineVisible_).toBe(true);
    const removeSun = label('sensor-sun-btn');
    const removeMoon = label('sensor-moon-btn');

    plugin.checkIfLinesVisible_({ lines: [] });
    expect(plugin.isSunLineVisible_).toBe(false);
    expect(plugin.isMoonLineVisible_).toBe(false);
    expect(label('sensor-sun-btn')).not.toBe(removeSun);
    expect(label('sensor-moon-btn')).not.toBe(removeMoon);

    plugin.checkIfLinesVisible_({ lines: [moon] });
    expect(plugin.isSunLineVisible_).toBe(false);
    expect(plugin.isMoonLineVisible_).toBe(true);
    expect(label('sensor-moon-btn')).toBe(removeMoon);
  });

  it('looks at the buttons only when the menu is open and a sun or moon line came or went', () => {
    const check = vi.spyOn(plugin, 'checkIfLinesVisible_');
    const added = (lines: unknown[]) => EventBus.getInstance().emit(EventBusEvent.onLineAdded, { lines } as never);

    plugin.isMenuButtonActive = false;
    added([sunLine()]);
    expect(check).not.toHaveBeenCalled();

    plugin.isMenuButtonActive = true;
    added([{}, {}]);
    expect(check).not.toHaveBeenCalled();
    added([{}, sunLine()]);
    expect(check).toHaveBeenCalledTimes(1);
    expect(plugin.isSunLineVisible_).toBe(true);
    added([{}, sunLine(), {}]);
    expect(check).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['sensor-sun-btn', 'createSensorToSun', 'isSunLineVisible_', sunLine],
    ['sensor-moon-btn', 'createSensorToMoon', 'isMoonLineVisible_', moonLine],
  ] as const)('%s adds a line, then marks it garbage on the next click', (id, create, flag, makeLine) => {
    getEl(id)!.click();
    expect((lineManager as any)[create]).toHaveBeenCalledWith(defaultSensor);
    expect(plugin[flag]).toBe(true);
    expect(label(id)).toContain('Remove Line');
    expect(play).toHaveBeenLastCalledWith(SoundNames.TOGGLE_ON);
    expect(toast).not.toHaveBeenCalled();

    const line = makeLine();

    lineManager.lines = [{}, line];
    getEl(id)!.click();
    expect(line.isGarbage).toBe(true);
    expect(plugin[flag]).toBe(false);
    expect(label(id)).toContain('Add Line');
    expect(play).toHaveBeenLastCalledWith(SoundNames.TOGGLE_OFF);
  });

  it.each([
    ['sensor-sun-btn', 'createSensorToSun', 'isSunLineVisible_', 'Add Line'],
    ['sensor-moon-btn', 'createSensorToMoon', 'isMoonLineVisible_', 'Add Line'],
  ] as const)('%s blocks the action with 0 or 2 sensors and draws only for 1', (id, create, flag) => {
    const sensorManager = ServiceLocator.getSensorManager();

    for (const sensors of [[], [defaultSensor, defaultSensor]]) {
      sensorManager.currentSensors = sensors;
      const before = label(id);

      play.mockClear();
      toast.mockClear();
      getEl(id)!.click();
      expect(toast).toHaveBeenCalledTimes(1);
      expect((lineManager as any)[create]).not.toHaveBeenCalled();
      expect(label(id)).toBe(before);
      expect(plugin[flag]).toBe(false);
      expect(play).not.toHaveBeenCalled();
    }

    sensorManager.currentSensors = [defaultSensor];
    toast.mockClear();
    getEl(id)!.click();
    expect(toast).not.toHaveBeenCalled();
    expect((lineManager as any)[create]).toHaveBeenCalledTimes(1);
    expect((lineManager as any)[create]).toHaveBeenCalledWith(defaultSensor);
  });

  it.each([
    ['sensor-sun-btn', 'isSunLineVisible_'],
    ['sensor-moon-btn', 'isMoonLineVisible_'],
  ] as const)('%s does nothing when its line is flagged visible but no line object exists', (id, flag) => {
    plugin[flag] = true;
    lineManager.lines = [{}];
    getEl(id)!.click();
    expect(play).not.toHaveBeenCalled();
    expect(plugin[flag]).toBe(true);
  });
});
