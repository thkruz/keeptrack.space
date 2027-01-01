import { Camera } from '@app/engine/camera/camera';
import { Container } from '@app/engine/core/container';
import { Singletons } from '@app/engine/core/interfaces';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { EventBus } from '@app/engine/events/event-bus';
import { EventBusEvent } from '@app/engine/events/event-bus-events';
// The module instance the commands and the view use (setupStandardEnvironment replaces the global one).
import { SettingsManager, settingsManager } from '@app/settings/settings';
import {
  CameraType,
  getCamera,
  getCameraViewSnapshot,
  getTime,
  jumpToNow,
  lookAtLatLon,
  pauseTime,
  restoreCameraView,
  resumeTime,
  SatLabelMode,
  saveSettings,
  setCameraMode,
  setCameraZoom,
  setResumeRate,
  setTimeRate,
  settings,
  stepTime,
  stopCameraAutoPan,
  syncSimulationClock,
  updateCameraSettings,
  updateDisplaySettings,
  updateFilterSettings,
  updateObjectColors,
  updatePluginSettings,
  updateSearchSettings,
} from '@keeptrack/plugin-api';
import { setupStandardEnvironment } from '@keeptrack/plugin-api/testing';
import type { Degrees, Kilometers, Radians } from 'ootk';
import { vi } from 'vitest';

describe('Plugin API 2.0 manager contracts', () => {
  beforeEach(() => {
    setupStandardEnvironment();
  });

  describe('time', () => {
    it('reads the live clock and returns copies', () => {
      const tm = ServiceLocator.getTimeManager();

      tm.simulationTimeObj.setTime(Date.UTC(2026, 0, 1));
      const copy = getTime().simulationTimeObj;

      copy.setTime(0);
      expect(tm.simulationTimeObj.getTime()).toBe(Date.UTC(2026, 0, 1));
      expect(getTime().simulationTimeMs).toBe(Date.UTC(2026, 0, 1));
      expect(getTime().propRate).toBe(tm.propRate);
    });

    it('syncSimulationClock advances the clock, and posts it to the propagation worker only on request', () => {
      const tm = ServiceLocator.getTimeManager();
      const calculate = vi.spyOn(tm, 'calculateSimulationTime');
      const synchronize = vi.spyOn(tm, 'synchronize').mockImplementation(() => undefined);

      syncSimulationClock();
      expect(calculate).toHaveBeenCalledTimes(1);
      expect(synchronize).not.toHaveBeenCalled();

      syncSimulationClock({ propagate: true });
      expect(calculate).toHaveBeenCalledTimes(2);
      expect(synchronize).toHaveBeenCalledTimes(1);
    });

    it('rejects writes through the view', () => {
      const view = getTime();

      expect(() => {
        // @ts-expect-error read-only contract
        view.propRate = 5;
      }).toThrow(TypeError);
    });

    it('setTimeRate validates, delegates to changePropRate and emits propRateChanged', () => {
      const tm = ServiceLocator.getTimeManager();
      const spy = vi.spyOn(tm, 'changePropRate');
      const heard = vi.fn();

      EventBus.getInstance().on(EventBusEvent.propRateChanged, heard);
      expect(() => setTimeRate(Number.NaN)).toThrow(RangeError);
      setTimeRate(30, { showToast: false });
      expect(spy).toHaveBeenCalledWith(30, false);
      expect(heard).toHaveBeenCalledWith(30);
    });

    it('pauseTime remembers the rate and resumeTime returns to it', () => {
      const tm = ServiceLocator.getTimeManager();

      tm.propRate = 10;
      pauseTime({ showToast: false });
      expect(tm.propRate).toBe(0);
      expect(tm.lastPropRate).toBe(10);
      resumeTime({ showToast: false });
      expect(tm.propRate).toBe(10);
    });

    it('setResumeRate only changes the resume rate', () => {
      const tm = ServiceLocator.getTimeManager();

      tm.propRate = 0;
      setResumeRate(4);
      expect(tm.propRate).toBe(0);
      expect(tm.lastPropRate).toBe(4);
      expect(() => setResumeRate(0)).toThrow(RangeError);
    });

    it('stepTime and jumpToNow go through changeSimulationTime / changeStaticOffset', () => {
      const tm = ServiceLocator.getTimeManager();
      const jump = vi.spyOn(tm, 'changeSimulationTime').mockImplementation(() => undefined);
      const offset = vi.spyOn(tm, 'changeStaticOffset').mockImplementation(() => undefined);

      vi.spyOn(tm, 'calculateSimulationTime').mockImplementation(() => tm.simulationTimeObj);
      tm.simulationTimeObj.setTime(1_000_000);
      stepTime(60_000);
      expect(jump).toHaveBeenCalledWith(1_060_000);
      expect(() => stepTime(Number.POSITIVE_INFINITY)).toThrow(RangeError);
      jumpToNow();
      expect(offset).toHaveBeenCalledWith(0);
    });
  });

  describe('camera', () => {
    beforeEach(() => {
      Container.getInstance().registerSingleton(Singletons.MainCamera, new Camera());
    });

    it('reads the live camera through a frozen view', () => {
      const camera = ServiceLocator.getMainCamera();

      camera.state.mouseX = 12;
      expect(getCamera().state.mouseX).toBe(12);
      expect(getCamera().cameraType).toBe(camera.cameraType);
      expect(Object.isFrozen(getCamera().state)).toBe(true);
      expect(() => {
        // @ts-expect-error read-only contract
        getCamera().state.zoomTarget = 0.5;
      }).toThrow(TypeError);
      expect(() => {
        // @ts-expect-error read-only contract
        getCamera().cameraType = CameraType.FPS;
      }).toThrow(TypeError);
      const point = getCamera().state.screenDragPoint;

      expect(Object.isFrozen(point)).toBe(true);
    });

    it('setCameraMode and setCameraZoom keep the camera validation', () => {
      expect(() => setCameraMode(999 as CameraType)).toThrow(RangeError);
      setCameraMode(CameraType.FIXED_TO_EARTH);
      expect(getCamera().cameraType).toBe(CameraType.FIXED_TO_EARTH);
      expect(() => setCameraZoom(2)).toThrow();
      setCameraZoom(0.25);
      expect(getCamera().state.zoomTarget).toBeCloseTo(0.25);
    });

    it('lookAtLatLon turns the longitude into a view angle at the given date, not only at the simulation time', () => {
      const camera = ServiceLocator.getMainCamera();
      const spy = vi.spyOn(camera, 'lookAtLatLon');
      const date = new Date('2026-03-01T12:00:00Z');

      lookAtLatLon(10 as Degrees, 20 as Degrees, 0, date);
      expect(spy).toHaveBeenLastCalledWith(10, 20, 0, date);
      const yawAtDate = getCamera().state.camYawTarget;

      lookAtLatLon(10 as Degrees, 20 as Degrees, 0, new Date('2026-03-01T18:00:00Z'));
      // Six hours later the Earth has turned a quarter turn, so the same longitude needs a different yaw
      expect(getCamera().state.camYawTarget).not.toBeCloseTo(yawAtDate, 3);
      expect(getCamera().cameraType).toBe(CameraType.FIXED_TO_EARTH);
    });

    it('snapshot is frozen and restores mode, orientation and zoom', () => {
      setCameraZoom(0.3);
      const snap = getCameraViewSnapshot();

      expect(Object.isFrozen(snap)).toBe(true);
      setCameraZoom(0.9);
      restoreCameraView({ ...snap, camPitchTarget: 0.2 as Radians });
      const state = getCamera().state;

      expect(state.zoomTarget).toBeCloseTo(0.3);
      expect(state.camPitchTarget).toBeCloseTo(0.2);
      expect(state.isAutoPitchYawToTarget).toBe(true);
      stopCameraAutoPan();
      expect(getCamera().state.isAutoPitchYawToTarget).toBe(false);
    });
  });

  describe('settings', () => {
    it('reads live values and refuses writes, also nested ones', () => {
      settingsManager.searchLimit = 77;
      expect(settings.searchLimit).toBe(77);
      expect(() => {
        // @ts-expect-error read-only contract
        settings.searchLimit = 5;
      }).toThrow(TypeError);
      expect(() => {
        // @ts-expect-error nested values are read-only too
        settings.filter.debris = false;
      }).toThrow(TypeError);
      expect(() => {
        // @ts-expect-error nested arrays are read-only too
        settings.selectedColor[0] = 1;
      }).toThrow(TypeError);
      expect(settingsManager.selectedColor).not.toBe(settings.selectedColor);
      expect('notASetting' in settings).toBe(false);
    });

    it('validates the whole patch before writing any key', () => {
      settingsManager.searchLimit = 50;
      settingsManager.isDrawMilkyWay = false;
      // @ts-expect-error searchLimit is a search setting, not a display setting
      expect(() => updateDisplaySettings({ isDrawMilkyWay: true, searchLimit: 3 })).toThrow(/not a display setting/u);
      expect(settingsManager.isDrawMilkyWay).toBe(false);
      expect(() => updateSearchSettings({ searchLimit: 0 })).toThrow(/integer of at least 1/u);
      // @ts-expect-error wrong value type
      expect(() => updateDisplaySettings({ isDrawMilkyWay: 'yes' })).toThrow(/boolean/u);
      expect(() => updateDisplaySettings({ satLabelMode: 99 as SatLabelMode })).toThrow(/one of/u);
      expect(() => updateCameraSettings({ minZoomDistance: 9000 as Kilometers, maxZoomDistance: 100 as Kilometers })).toThrow(/maxZoomDistance/u);
      expect(settingsManager.searchLimit).toBe(50);
    });

    it('writes, emits settingsUpdated with the changed keys, and stays quiet when nothing changed', () => {
      const heard = vi.fn();

      settingsManager.isDrawMilkyWay = false;
      settingsManager.satLabelMode = SatLabelMode.OFF;
      EventBus.getInstance().on(EventBusEvent.settingsUpdated, heard);
      const changed = updateDisplaySettings({ isDrawMilkyWay: true, satLabelMode: SatLabelMode.OFF });

      expect(changed).toEqual(['isDrawMilkyWay']);
      expect(settingsManager.isDrawMilkyWay).toBe(true);
      expect(heard).toHaveBeenCalledWith('display', ['isDrawMilkyWay']);
      heard.mockClear();
      updateDisplaySettings({ isDrawMilkyWay: true });
      expect(heard).not.toHaveBeenCalled();
    });

    it('does not persist until saveSettings', () => {
      const save = vi.spyOn(SettingsManager, 'preserveSettings').mockImplementation(() => undefined);

      updateSearchSettings({ searchLimit: 123 });
      expect(save).not.toHaveBeenCalled();
      saveSettings();
      expect(save).toHaveBeenCalledTimes(1);
    });

    it('accepts a colour key that a colour scheme has registered, and only once it is registered', () => {
      const manager = ServiceLocator.getColorSchemeManager();
      const scheme = Object.values(manager.colorSchemeInstances)[0];

      expect(() => updateObjectColors({ colors: { schemeOwnKey: [1, 1, 1, 1] } })).toThrow(RangeError);
      scheme.colorTheme.schemeOwnKey = [0.5, 0.5, 0.5, 1];
      expect(updateObjectColors({ colors: { schemeOwnKey: [1, 1, 1, 1] } })).toEqual(['colors.schemeOwnKey']);
      expect(settingsManager.colors.schemeOwnKey).toEqual([1, 1, 1, 1]);
      expect(() => updateObjectColors({ colors: { schemeOwnKey: [1, 2, 1, 1] } })).toThrow(RangeError);
    });

    it('a min and max zoom distance written together are checked as a pair, not one after the other', () => {
      settingsManager.minZoomDistance = 100 as Kilometers;
      settingsManager.maxZoomDistance = 200 as Kilometers;
      expect(updateCameraSettings({ minZoomDistance: 5000 as Kilometers, maxZoomDistance: 9000 as Kilometers }).sort()).toEqual(['maxZoomDistance', 'minZoomDistance']);
      expect(settingsManager.minZoomDistance).toBe(5000);
      expect(settingsManager.maxZoomDistance).toBe(9000);
    });

    it('smooth camera moves can be turned off', () => {
      settingsManager.isSmoothCameraTransitions = true;
      expect(updateCameraSettings({ isSmoothCameraTransitions: false })).toEqual(['isSmoothCameraTransitions']);
      expect(settingsManager.isSmoothCameraTransitions).toBe(false);
    });

    it('filters, colours and plugin blocks accept only existing keys', () => {
      settingsManager.filter = { debris: true, rocketBodies: true };
      const filterKey = Object.keys(settingsManager.filter)[0] as keyof typeof settingsManager.filter;

      expect(updateFilterSettings({ [filterKey]: !settingsManager.filter[filterKey] })).toEqual([`filter.${filterKey}`]);
      expect(() => updateFilterSettings({ nope: true } as never)).toThrow(/not a filter setting/u);
      // A key no base colour and no scheme knows is refused, whatever its shape
      expect(() => updateObjectColors({ colors: { 'not a key': [1, 1, 1, 1] } })).toThrow(RangeError);
      expect(() => updateObjectColors({ colors: { unknownColorKey: [1, 1, 1, 1] } })).toThrow(RangeError);
      expect(settingsManager.colors).not.toHaveProperty('unknownColorKey');
      const baseKey = Object.keys(settingsManager.colors).find((k) => Array.isArray(settingsManager.colors[k])) as string;

      expect(() => updateObjectColors({ colors: { [baseKey]: [1, 2, 1, 1] } })).toThrow(RangeError);
      expect(() => updateObjectColors({ selectedColor: [2, 0, 0, 1] })).toThrow(RangeError);
      updateObjectColors({ selectedColor: [1, 0, 0, 1] });
      expect(settingsManager.selectedColor).toEqual([1, 0, 0, 1]);
      const [configKey, block] = Object.entries(settingsManager.plugins).find(([, b]) => b && Object.keys(b).length > 1) ?? [];

      expect(configKey).toBeDefined();
      expect(() => updatePluginSettings(configKey as never, { enabled: false })).toThrow(/not a plugin setting/u);
      const own = Object.keys(block as object).find((k) => k !== 'enabled') as string;

      expect(updatePluginSettings(configKey as never, { [own]: (block as Record<string, unknown>)[own] })).toEqual([]);
    });
  });
});
