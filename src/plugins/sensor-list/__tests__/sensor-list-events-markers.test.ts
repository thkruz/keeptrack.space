/* eslint-disable dot-notation, @typescript-eslint/no-explicit-any */
import { sensors } from '@app/app/data/catalogs/sensors';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { EventBus } from '@app/engine/events/event-bus';
import { EventBusEvent } from '@app/engine/events/event-bus-events';
import { applyAccountKey } from '@app/engine/persistence/account-key-appliers';
import { StorageKey } from '@app/engine/persistence/storage-key';
import { DetailedSensor } from '@app/engine/sensors/DetailedSensor';
import { DateTimeManager } from '@app/plugins/date-time-manager/date-time-manager';
import { SensorListPlugin } from '@app/plugins/sensor-list/sensor-list';
import { TopMenu } from '@app/plugins/top-menu/top-menu';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

describe('SensorListPlugin context menu, events and markers', () => {
  let plugin: SensorListPlugin;
  const p = () => plugin as any;
  let sm: any;

  beforeEach(() => {
    (DateTimeManager.prototype as any).uiManagerFinal_ = vi.fn();
    setupStandardEnvironment([TopMenu, DateTimeManager]);
    EventBus.getInstance().unregisterAllEvents();
    plugin = new SensorListPlugin();
    sm = ServiceLocator.getSensorManager();
    sm.clearSecondarySensors = vi.fn();
    sm.setSensor = vi.fn();
    sm.loadSensorJson = vi.fn();
    sm.currentSensors = [{ lat: 1, lon: 2, zoom: undefined }];
  });

  afterEach(() => {
    EventBus.getInstance().unregisterAllEvents();
    document.body.innerHTML = '';
    settingsManager.isMobileModeEnabled = false;
    vi.restoreAllMocks();
  });

  describe('onContextMenuAction', () => {
    const sensorObj = Object.values(sensors)[0];

    it('ignores other targets', () => {
      const spy = vi.spyOn(ServiceLocator, 'getCatalogManager');

      plugin.onContextMenuAction('something-else', 1);

      expect(spy).not.toHaveBeenCalled();
    });

    it('ignores catalog objects that are not sensors', () => {
      vi.spyOn(ServiceLocator, 'getCatalogManager').mockReturnValue({ getObject: () => ({}) } as never);

      plugin.onContextMenuAction('use-sensor-rmb', 5);

      expect(sm.setSensor).not.toHaveBeenCalled();
    });

    it('looks up -1 when no id is given', () => {
      const getObject = vi.fn(() => null);

      vi.spyOn(ServiceLocator, 'getCatalogManager').mockReturnValue({ getObject } as never);
      plugin.onContextMenuAction('use-sensor-rmb');

      expect(getObject).toHaveBeenCalledWith(-1);
    });

    it('selects a clicked sensor and plays the click sound', () => {
      const play = vi.fn();

      vi.spyOn(ServiceLocator, 'getCatalogManager').mockReturnValue({ getObject: () => sensorObj } as never);
      vi.spyOn(ServiceLocator, 'getSoundManager').mockReturnValue({ play } as never);
      expect(sensorObj).toBeInstanceOf(DetailedSensor);

      plugin.onContextMenuAction('use-sensor-rmb', 3);

      expect(sm.clearSecondarySensors).toHaveBeenCalled();
      expect(sm.setSensor).toHaveBeenCalledWith(sensorObj, sensorObj.sensorId ?? null);
      expect(play).toHaveBeenCalledTimes(1);
    });
  });

  describe('addJs event handlers', () => {
    const emit = (event: EventBusEvent, ...args: unknown[]) => (EventBus.getInstance().emit as any)(event, ...args);
    let lookAt: ReturnType<typeof vi.fn>;

    beforeEach(() => {
      lookAt = vi.fn();
      vi.spyOn(ServiceLocator, 'getMainCamera').mockReturnValue({ lookAtLatLon: lookAt } as never);
      plugin.addJs();
    });

    it('ignores sensor dots on mobile and non-sensor objects', () => {
      settingsManager.isMobileModeEnabled = true;
      emit(EventBusEvent.sensorDotSelected, { isSensor: () => true, sensorId: 1 });
      settingsManager.isMobileModeEnabled = false;
      emit(EventBusEvent.sensorDotSelected, { isSensor: () => false });

      expect(sm.setSensor).not.toHaveBeenCalled();
    });

    it('selects a clicked sensor dot and moves the camera to it', () => {
      emit(EventBusEvent.sensorDotSelected, { isSensor: () => true, sensorId: 7 });

      expect(sm.setSensor).toHaveBeenCalledWith(null, 7);
      // No date argument: the camera turns the longitude at the simulation time
      expect(lookAt).toHaveBeenCalledWith(1, 2, expect.anything(), undefined);
    });

    it('loads the saved sensor after the cruncher is ready only when allowed', () => {
      settingsManager.disableUI = false;
      settingsManager.isLoadLastSensor = true;
      emit(EventBusEvent.onCruncherReady);
      expect(sm.loadSensorJson).toHaveBeenCalledTimes(1);

      settingsManager.isLoadLastSensor = false;
      emit(EventBusEvent.onCruncherReady);
      expect(sm.loadSensorJson).toHaveBeenCalledTimes(1);

      settingsManager.isLoadLastSensor = true;
      settingsManager.disableUI = true;
      emit(EventBusEvent.onCruncherReady);
      expect(sm.loadSensorJson).toHaveBeenCalledTimes(1);
      settingsManager.disableUI = false;
    });

    it('loads the stored sensor when the current sensor key is applied, and clears the selection when none is stored', () => {
      emit(EventBusEvent.remoteSettingsApplied, [StorageKey.COLOR_SCHEME]);
      expect(sm.loadSensorJson).not.toHaveBeenCalled();

      applyAccountKey(StorageKey.CURRENT_SENSOR, '{"objName":"X"}');
      expect(sm.loadSensorJson).toHaveBeenCalledWith('{"objName":"X"}');

      sm.loadSensorJson.mockClear();
      applyAccountKey(StorageKey.CURRENT_SENSOR, null);
      expect(sm.loadSensorJson).not.toHaveBeenCalled();
      expect(sm.clearSecondarySensors).toHaveBeenCalled();
    });
  });

  describe('markers', () => {
    const group = () => p().sensorGroups_[0];
    let lines: { hasSensorMarkers: ReturnType<typeof vi.fn>; removeLinesByKind: ReturnType<typeof vi.fn>; createSensorMarkers: ReturnType<typeof vi.fn> };
    let marked: Set<string>;

    beforeEach(() => {
      marked = new Set();
      lines = {
        hasSensorMarkers: vi.fn((h: string) => marked.has(h)),
        removeLinesByKind: vi.fn(),
        createSensorMarkers: vi.fn(),
      };
      vi.spyOn(ServiceLocator, 'getLineManager').mockReturnValue(lines as never);
      const host = document.createElement('div');

      host.id = 'sensor-list-content';
      for (const g of p().sensorGroups_.slice(0, 2)) {
        const btn = document.createElement('button');

        btn.className = 'sensor-mark-toggle';
        btn.dataset.markGroup = g.name;
        host.appendChild(btn);
      }
      document.body.appendChild(host);
    });

    const toggleEl = (name: string) => Array.from(document.querySelectorAll<HTMLElement>('.sensor-mark-toggle')).find((e) => e.dataset.markGroup === name)!;

    it('updateMarkToggleState_ reflects the state on the toggle and ignores unknown groups', () => {
      const name = group().name;

      p().updateMarkToggleState_(name, true);
      expect(toggleEl(name).classList.contains('is-marked')).toBe(true);
      expect(toggleEl(name).getAttribute('aria-pressed')).toBe('true');

      p().updateMarkToggleState_(name, false);
      expect(toggleEl(name).classList.contains('is-marked')).toBe(false);
      expect(toggleEl(name).getAttribute('aria-pressed')).toBe('false');

      expect(() => p().updateMarkToggleState_('no-such-group', true)).not.toThrow();
    });

    it('does nothing for an unknown group', () => {
      p().toggleSensorGroupMarkers_('no-such-group');

      expect(lines.createSensorMarkers).not.toHaveBeenCalled();
      expect(lines.removeLinesByKind).not.toHaveBeenCalled();
    });

    it('draws markers for an unmarked group and switches its toggle on', () => {
      const g = group();

      p().toggleSensorGroupMarkers_(g.name);

      expect(lines.createSensorMarkers).toHaveBeenCalledTimes(1);
      expect(lines.createSensorMarkers.mock.calls[0][1]).toBe(g.header);
      expect(toggleEl(g.name).classList.contains('is-marked')).toBe(true);
    });

    it('removes markers when the group was already marked', () => {
      const g = group();

      marked.add(g.header);
      p().updateMarkToggleState_(g.name, true);
      p().toggleSensorGroupMarkers_(g.name);

      expect(lines.removeLinesByKind).toHaveBeenCalledWith('sensorMarker', g.header);
      expect(lines.createSensorMarkers).not.toHaveBeenCalled();
      expect(toggleEl(g.name).classList.contains('is-marked')).toBe(false);
    });

    it('clears every other marked group first so only one stays marked', () => {
      const [first, second] = p().sensorGroups_;

      marked.add(second.header);
      p().updateMarkToggleState_(second.name, true);
      p().toggleSensorGroupMarkers_(first.name);

      expect(lines.removeLinesByKind).toHaveBeenCalledWith('sensorMarker', second.header);
      expect(toggleEl(second.name).classList.contains('is-marked')).toBe(false);
      expect(toggleEl(first.name).classList.contains('is-marked')).toBe(true);
    });
  });
});
