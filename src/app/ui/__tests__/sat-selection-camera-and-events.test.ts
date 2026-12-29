/* eslint-disable @typescript-eslint/no-explicit-any */

import { OemSatellite } from '@app/app/objects/oem-satellite';
import { SatSelection } from '@app/app/ui/sat-selection';
import { CameraType } from '@app/engine/camera/camera-type';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { EventBus } from '@app/engine/events/event-bus';
import { EventBusEvent } from '@app/engine/events/event-bus-events';
import { MissileObject } from '@app/engine/objects/MissileObject';
import { DetailedSensor } from '@app/engine/sensors/DetailedSensor';
import { errorManagerInstance } from '@app/engine/utils/errorManager';
import { TopMenu } from '@app/plugins/top-menu/top-menu';
import { defaultSat, defaultSensor } from '@test/environment/apiMocks';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { vi } from 'vitest';

const fakeCamera = (cameraType: CameraType) => {
  const state = {
    camDistBuffer: 777,
    effectiveMinDistanceFromTarget: 55,
    minDistanceFromTarget: 1 as number | null,
    earthCenteredLastZoom: 0,
    camZoomSnappedOnSat: false,
    ftsRotateReset: false,
    camAngleSnappedOnSat: false,
    isAutoPitchYawToTarget: true,
    panCurrent: { x: 9, y: 9, z: 9 },
  };

  return { cameraType, state, zoomLevel: vi.fn(() => 0.42), autoRotate: vi.fn() };
};

describe('SatSelection camera switch, sensor pick and addJs events', () => {
  let manager: SatSelection;
  let cam: ReturnType<typeof fakeCamera>;
  const useCamera = (type: CameraType) => {
    cam = fakeCamera(type);
    vi.spyOn(ServiceLocator, 'getMainCamera').mockReturnValue(cam as never);
  };

  beforeEach(() => {
    setupStandardEnvironment([TopMenu]);
    manager = SatSelection.getInstance();
    settingsManager.isFocusOnSatelliteWhenSelected = true;
    settingsManager.isMobileModeEnabled = false;
    useCamera(CameraType.FIXED_TO_SAT_ECI);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe('switchToSatCenteredCamera_', () => {
    const run = (target?: unknown) => (manager as any).switchToSatCenteredCamera_(target);

    it('does nothing when focus-on-select is disabled', () => {
      settingsManager.isFocusOnSatelliteWhenSelected = false;
      run(defaultSat);

      expect(cam.state.camZoomSnappedOnSat).toBe(false);
      expect(cam.state.camDistBuffer).toBe(777);
    });

    it('frames a freshly selected satellite at its initial distance, above the minimum standoff', () => {
      run(defaultSat);

      expect(cam.state.camZoomSnappedOnSat).toBe(true);
      expect(cam.state.minDistanceFromTarget).toBeGreaterThan(0);
      expect(cam.state.camDistBuffer).toBeGreaterThan(cam.state.minDistanceFromTarget!);
      expect(cam.state.camDistBuffer).not.toBe(777);
    });

    it('keeps the current standoff when switching from one selected object to another', () => {
      (manager as any).primarySatObj = { id: 5 };
      run(defaultSat);

      expect(cam.state.camDistBuffer).toBe(777);
      expect(cam.state.minDistanceFromTarget).toBeGreaterThan(0);
    });

    it('uses the fixed missile radius for a missile target', () => {
      const missile = Object.create(MissileObject.prototype);

      run(missile);
      const missileMin = cam.state.minDistanceFromTarget;

      expect(missileMin).toBeGreaterThan(0);
      expect(cam.state.camDistBuffer).toBeGreaterThan(missileMin!);
    });

    it('falls back to the effective minimum when the target has no known size', () => {
      run(undefined);

      expect(cam.state.minDistanceFromTarget).toBeNull();
      expect(cam.state.camDistBuffer).toBe(55);
    });

    it('preserves the standoff for a size-less target when already focused on something', () => {
      (manager as any).primarySatObj = { id: 3 };
      run(undefined);

      expect(cam.state.minDistanceFromTarget).toBeNull();
      expect(cam.state.camDistBuffer).toBe(777);
    });

    it('raises both floors on mobile', () => {
      run(defaultSat);
      const desktop = { min: cam.state.minDistanceFromTarget!, framing: cam.state.camDistBuffer };

      settingsManager.isMobileModeEnabled = true;
      settingsManager.touchMinSatDistance = 5000;
      useCamera(CameraType.FIXED_TO_SAT_ECI);
      run(defaultSat);

      expect(cam.state.minDistanceFromTarget).toBe(Math.max(desktop.min, 5000));
      expect(cam.state.camDistBuffer).toBe(Math.max(desktop.framing, 10000));
    });

    it('leaves the Earth-fixed view for the last satellite camera and remembers the zoom', () => {
      useCamera(CameraType.FIXED_TO_EARTH);
      manager.lastSatCameraType = CameraType.FIXED_TO_SAT_LVLH;
      run(defaultSat);

      expect(cam.state.earthCenteredLastZoom).toBe(0.42);
      expect(cam.cameraType).toBe(CameraType.FIXED_TO_SAT_LVLH);
      expect(cam.state.ftsRotateReset).toBe(true);
    });

    it.each([CameraType.FIXED_TO_SAT_LVLH, CameraType.FIXED_TO_SAT_ECI])('resets the orientation in %s mode', (type) => {
      useCamera(type);
      run(defaultSat);

      expect(cam.state.ftsRotateReset).toBe(true);
      expect(cam.state.camAngleSnappedOnSat).toBe(false);
      expect(cam.state.isAutoPitchYawToTarget).toBe(false);
    });

    it('snaps the angle onto the satellite in other camera modes', () => {
      useCamera(CameraType.DEFAULT);
      run(defaultSat);

      expect(cam.state.camAngleSnappedOnSat).toBe(true);
      expect(cam.state.ftsRotateReset).toBe(false);
    });
  });

  describe('objects with their own camera mode', () => {
    const run = (target?: unknown) => (manager as any).switchToSatCenteredCamera_(target);
    const lvlhObject = () => {
      const obj = Object.create(OemSatellite.prototype);

      Object.defineProperty(obj, 'followCameraType', { value: CameraType.FIXED_TO_SAT_LVLH });
      obj.id = 900;

      return obj;
    };

    beforeEach(() => {
      (manager as any).primarySatObj = { id: -1 };
      manager.lastSatCameraType = CameraType.FIXED_TO_SAT_ECI;
    });

    it.each([CameraType.FIXED_TO_EARTH, CameraType.FIXED_TO_SAT_ECI])('enters LVLH from mode %s', (type) => {
      useCamera(type);
      run(lvlhObject());

      expect(cam.cameraType).toBe(CameraType.FIXED_TO_SAT_LVLH);
    });

    it('keeps ECI for an ordinary satellite, also straight after such an object', () => {
      useCamera(CameraType.FIXED_TO_EARTH);
      run(defaultSat);
      expect(cam.cameraType).toBe(CameraType.FIXED_TO_SAT_ECI);

      (manager as any).primarySatObj = lvlhObject();
      useCamera(CameraType.FIXED_TO_SAT_LVLH);
      run(defaultSat);
      expect(cam.cameraType).toBe(CameraType.FIXED_TO_SAT_ECI);
    });

    it('returns to the LVLH mode a user chose for the satellite before such an object', () => {
      (manager as any).primarySatObj = { id: 5 };
      useCamera(CameraType.FIXED_TO_SAT_LVLH);
      run(lvlhObject());
      (manager as any).primarySatObj = lvlhObject();
      run(defaultSat);
      expect(cam.cameraType).toBe(CameraType.FIXED_TO_SAT_LVLH);
    });

    it('leaves the LVLH mode a user chose for an ordinary satellite alone', () => {
      useCamera(CameraType.FIXED_TO_SAT_LVLH);
      (manager as any).primarySatObj = { id: 5 };
      run(defaultSat);
      expect(cam.cameraType).toBe(CameraType.FIXED_TO_SAT_LVLH);
    });
  });

  describe('selectSensorObject_', () => {
    const run = (sensor: unknown) => (manager as any).selectSensorObject_(sensor);

    it('logs and stops when the object is not a sensor', () => {
      const log = vi.spyOn(errorManagerInstance, 'log').mockImplementation(() => undefined);
      const reset = vi.spyOn(manager as any, 'selectSatReset_').mockImplementation(() => undefined);

      run({ isSensor: () => false });

      expect(log).toHaveBeenCalledTimes(1);
      expect(reset).not.toHaveBeenCalled();
      expect(cam.autoRotate).not.toHaveBeenCalled();
    });

    it('stops rotation, zeroes the pan and clears the selection for a sensor', () => {
      const reset = vi.spyOn(manager as any, 'selectSatReset_').mockImplementation(() => undefined);
      const emit = vi.spyOn(EventBus.getInstance(), 'emit');

      run(defaultSensor as DetailedSensor);

      expect(cam.autoRotate).toHaveBeenCalledWith(false);
      expect(cam.state.panCurrent).toEqual({ x: 0, y: 0, z: 0 });
      expect(reset).toHaveBeenCalledTimes(1);
      expect(emit).toHaveBeenCalledWith(EventBusEvent.selectSatData, undefined, undefined);
      expect(emit).not.toHaveBeenCalledWith(EventBusEvent.sensorDotSelected, expect.anything());
    });

    it('announces the dot pick and saves the zoom from the Earth-fixed view', () => {
      useCamera(CameraType.FIXED_TO_EARTH);
      vi.spyOn(manager as any, 'selectSatReset_').mockImplementation(() => undefined);
      const emit = vi.spyOn(EventBus.getInstance(), 'emit');

      run(defaultSensor as DetailedSensor);

      expect(cam.state.earthCenteredLastZoom).toBe(0.42);
      expect(emit).toHaveBeenCalledWith(EventBusEvent.sensorDotSelected, defaultSensor);
    });

    it('re-enables the sensor menu buttons that exist in the DOM', () => {
      vi.spyOn(manager as any, 'selectSatReset_').mockImplementation(() => undefined);
      document.body.insertAdjacentHTML('beforeend', '<div id="menu-sensor-info" class="bmenu-item-disabled"></div><div id="menu-astronomy" class="bmenu-item-disabled"></div>');

      run(defaultSensor as DetailedSensor);

      expect(document.getElementById('menu-sensor-info')!.classList.contains('bmenu-item-disabled')).toBe(false);
      expect(document.getElementById('menu-astronomy')!.classList.contains('bmenu-item-disabled')).toBe(false);
    });
  });

  describe('init listeners', () => {
    const emit = (event: EventBusEvent) => EventBus.getInstance().emit(event as never);

    beforeEach(() => {
      manager.init();
    });

    it('refreshes the select box at the end of a frame only while an object is selected', () => {
      const update = vi.spyOn(ServiceLocator.getUiManager(), 'updateSelectBox').mockImplementation(() => undefined);

      update.mockClear();

      manager.selectedSat = -1;
      emit(EventBusEvent.endOfDraw);
      expect(update).not.toHaveBeenCalled();

      manager.selectedSat = 3;
      (manager as any).primarySatObj = defaultSat;
      emit(EventBusEvent.endOfDraw);
      expect(update).toHaveBeenCalledTimes(1);
    });

    it('skips the select box refresh when nothing is held as the primary object', () => {
      const update = vi.spyOn(ServiceLocator.getUiManager(), 'updateSelectBox').mockImplementation(() => undefined);

      update.mockClear();

      manager.selectedSat = 3;
      (manager as any).primarySatObj = null;
      emit(EventBusEvent.endOfDraw);

      expect(update).not.toHaveBeenCalled();
    });

    it('drops every cached object reference when the catalog is reloaded', () => {
      manager.secondarySat = 9;
      (manager as any).secondarySatObj = defaultSat;
      (manager as any).primarySatObj = defaultSat;
      (manager as any).lastSelectedSat_ = 4;

      emit(EventBusEvent.catalogReloaded);

      expect(manager.secondarySat).toBe(-1);
      expect(manager.secondarySatObj).toBeNull();
      expect(manager.primarySatObj).toBe((manager as any).noSatObj_);
      expect(manager.lastSelected()).toBe(-1);
    });
  });
});
