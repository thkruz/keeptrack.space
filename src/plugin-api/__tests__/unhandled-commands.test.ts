import { Camera } from '@app/engine/camera/camera';
import { CameraType } from '@app/engine/camera/camera-type';
import { Container } from '@app/engine/core/container';
import { FocusTarget } from '@app/engine/core/focus-target';
import { Singletons } from '@app/engine/core/interfaces';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { EventBus } from '@app/engine/events/event-bus';
import { EventBusEvent } from '@app/engine/events/event-bus-events';
// The module instance the commands use (setupStandardEnvironment replaces the global one).
import { settingsManager } from '@app/settings/settings';
import {
  clearCameraPan,
  holdCameraOrientation,
  isUpdatableSettingKey,
  jumpToFollowDistance,
  releaseCameraSpeedModifiers,
  restoreCameraState,
  restorePluginSettings,
  saveCameraState,
  setCameraFollowDistance,
  setCameraLookDirection,
  setCameraViewShift,
  setCatalogReferenceTime,
  snapCameraView,
  syncSimulationClock,
  updateObjectSizeSettings,
  updateSetting,
} from '@keeptrack/plugin-api';
import { setAccountApiKey, setDebugMobilePicking, setDebugPickingOverlay, setLoginGateBypass } from '@keeptrack/plugin-api/internal';
import { setupStandardEnvironment } from '@keeptrack/plugin-api/testing';
import type { Degrees, Kilometers, Radians } from 'ootk';
import { vi } from 'vitest';

describe('Plugin API 2.0 commands for the unhandled write sites', () => {
  beforeEach(() => {
    setupStandardEnvironment();
  });

  describe('camera', () => {
    let camera: Camera;

    beforeEach(() => {
      camera = new Camera();
      Container.getInstance().registerSingleton(Singletons.MainCamera, camera);
    });

    afterEach(() => {
      vi.restoreAllMocks();
    });

    it('sets the look direction and stops rotation momentum', () => {
      camera.state.camPitchSpeed = 0.2;
      camera.state.camYawSpeed = 0.3;
      setCameraLookDirection(10 as Degrees, 20 as Degrees);
      expect([camera.state.fpsPitch, camera.state.fpsYaw, camera.state.camPitchSpeed, camera.state.camYawSpeed]).toEqual([10, 20, 0, 0]);
      expect(() => setCameraLookDirection(Number.NaN as Degrees, 0 as Degrees)).toThrow(RangeError);
    });

    it('releases speed modifiers, clears pan and sets follow distance', () => {
      camera.state.speedModifier = 5;
      camera.state.fpsRun = 3;
      camera.state.panCurrent = { x: 1, y: 2, z: 3 };
      releaseCameraSpeedModifiers();
      clearCameraPan();
      expect([camera.state.speedModifier, camera.state.fpsRun]).toEqual([1, 1]);
      expect(camera.state.panCurrent).toEqual({ x: 0, y: 0, z: 0 });
      camera.cameraType = CameraType.FIXED_TO_SAT_LVLH;
      camera.state.ftsRotateReset = true;
      setCameraFollowDistance(5000 as Kilometers);
      expect(camera.state.ftsRotateReset).toBe(false);
      expect(camera.state.camZoomSnappedOnSat).toBe(true);
      expect(camera.state.camDistBuffer).toBeGreaterThan(0);
      expect(() => setCameraFollowDistance(-1 as Kilometers)).toThrow(RangeError);
    });

    it('snaps the view with current and target values equal', () => {
      camera.state.isAutoPitchYawToTarget = true;
      camera.state.camPitchSpeed = 0.2;
      camera.state.camYawSpeed = -0.3;
      snapCameraView(0.5 as Radians, 1 as Radians, 0.4);
      expect([camera.state.camPitch, camera.state.camPitchTarget, camera.state.camYaw, camera.state.camYawTarget]).toEqual([0.5, 0.5, 1, 1]);
      expect([camera.state.zoomLevel, camera.state.zoomTarget]).toEqual([0.4, 0.4]);
      expect(camera.state.isAutoPitchYawToTarget).toBe(false);
      expect([camera.state.camPitchSpeed, camera.state.camYawSpeed]).toEqual([0, 0]);
      expect(() => snapCameraView(0 as Radians, 0 as Radians, 2)).toThrow(RangeError);
    });

    it('moves the picture on the screen by a share of its size', () => {
      const surface = { drawingBufferWidth: 1600, drawingBufferHeight: 900 } as never;
      const onScreen = () => {
        const m = Camera.calculatePMatrix(surface, camera);
        const [x, y, z] = [120, 800, -90];
        const at = (r: number) => m[r] * x + m[4 + r] * y + m[8 + r] * z + m[12 + r];

        return [at(0) / at(3), at(1) / at(3)];
      };

      vi.spyOn(ServiceLocator, 'getRenderer').mockReturnValue({ updatePMatrix: vi.fn() } as never);
      const before = onScreen();

      setCameraViewShift(0.1, 0.25);
      expect(ServiceLocator.getRenderer().updatePMatrix).toHaveBeenCalled();
      expect(onScreen()[0] - before[0]).toBeCloseTo(0.2, 5);
      expect(onScreen()[1] - before[1]).toBeCloseTo(0.5, 5);
      setCameraViewShift(0, 0);
      expect(onScreen()).toEqual(before);
      expect(() => setCameraViewShift(0, 2)).toThrow(RangeError);
    });

    it('jumps to the follow distance once, and eases after that', () => {
      const sat = { position: { x: 0, y: 9000, z: 2000 }, active: false, isMissile: () => false, isSatellite: () => true } as never;

      vi.spyOn(FocusTarget, 'getInstance').mockReturnValue({ primaryId: 5, getPrimaryObject: () => sat } as never);
      camera.state.camDistBuffer = 100 as Kilometers;
      camera.state.camSnapToSat.altitude = 3000 as never;
      camera.state.zoomLevel = 0.9;
      jumpToFollowDistance();
      camera.snapToSat(sat, new Date(), false);
      expect(camera.state.zoomLevel).toBe(camera.state.zoomTarget);
      expect(camera.calcDistanceBasedOnZoom()).toBeCloseTo(Math.hypot(9000, 2000) + 100, 3);

      camera.state.zoomLevel = 0.9;
      camera.snapToSat(sat, new Date(), false);
      expect(camera.state.zoomLevel).toBe(0.9);
    });

    it.each([
      ['lets go of the zoom near the Earth', 9000, false],
      ['keeps following a craft in deep space', 1_500_000, true],
    ])('on a phone, %s', (_name, distance, isFollowed) => {
      const sat = { position: { x: 0, y: distance, z: 0 }, active: false, isMissile: () => false, isSatellite: () => true } as never;
      vi.spyOn(FocusTarget, 'getInstance').mockReturnValue({ primaryId: 5, getPrimaryObject: () => sat } as never);
      const wasMobile = settingsManager.isMobileModeEnabled;

      settingsManager.isMobileModeEnabled = true;
      camera.state.camZoomSnappedOnSat = true;
      camera.state.camSnapToSat.altitude = 3000 as never;
      camera.snapToSat(sat, new Date(), false);
      settingsManager.isMobileModeEnabled = wasMobile;
      expect(camera.state.camZoomSnappedOnSat).toBe(isFollowed);
    });

    it('holds the orientation target across an action, also when it throws', () => {
      camera.state.camPitchTarget = 0.1 as Radians;
      camera.state.isAutoPitchYawToTarget = false;
      camera.state.isAutoRotate = true;
      const result = holdCameraOrientation(() => {
        camera.camSnap(1 as Radians, 1 as Radians);
        camera.state.isAutoRotate = false;

        return 'ok';
      });

      expect(result).toBe('ok');
      expect(camera.state.camPitchTarget).toBe(0.1);
      expect(camera.state.isAutoPitchYawToTarget).toBe(false);
      expect(camera.state.isAutoRotate).toBe(true);
      expect(() =>
        holdCameraOrientation(() => {
          camera.state.camPitchTarget = 2 as Radians;
          throw new Error('boom');
        })
      ).toThrow('boom');
      expect(camera.state.camPitchTarget).toBe(0.1);
    });

    it('saves and restores the whole state through an opaque token', () => {
      camera.state.camPitch = 0.25 as Radians;
      const token = saveCameraState();

      camera.state.camPitch = 1 as Radians;
      restoreCameraState(token);
      expect(camera.state.camPitch).toBe(0.25);
      expect(Object.keys(token)).toEqual([]);
      expect(() => restoreCameraState({} as typeof token)).toThrow(TypeError);
      // @ts-expect-error the token is opaque
      expect(token.camPitch).toBeUndefined();
    });
  });

  describe('settings', () => {
    it('routes a runtime key to its group command with the same validation and event', () => {
      const spy = vi.fn();

      EventBus.getInstance().on(EventBusEvent.settingsUpdated, spy);
      const key: string = 'isDrawOrbits';

      expect(isUpdatableSettingKey(key)).toBe(true);
      if (isUpdatableSettingKey(key)) {
        updateSetting(key, !settingsManager.isDrawOrbits);
      }
      expect(spy).toHaveBeenCalledWith('display', ['isDrawOrbits']);
      expect(isUpdatableSettingKey('apiKey')).toBe(false);
      // @ts-expect-error keys outside the groups are not accepted
      expect(() => updateSetting('apiKey', 'x')).toThrow(RangeError);
      // @ts-expect-error the value type follows the key
      expect(() => updateSetting('isDrawOrbits', 3)).toThrow(RangeError);
    });

    it('accepts only the closed runtime-key list, not every group key', () => {
      // isDisableStars is in the display group but no plugin binds it at runtime: use updateDisplaySettings.
      expect(isUpdatableSettingKey('isDisableStars')).toBe(false);
      // @ts-expect-error a fixed-key setting is not a runtime key
      expect(() => updateSetting('isDisableStars', true)).toThrow(RangeError);
      expect(settingsManager.isDisableStars).not.toBeUndefined();
    });

    it('changes object size limits with range checks', () => {
      const spy = vi.fn();

      EventBus.getInstance().on(EventBusEvent.settingsUpdated, spy);
      const max = settingsManager.satShader.maxSizePlanetarium;

      expect(updateObjectSizeSettings({ minSizePlanetarium: max / 2 })).toEqual(['satShader.minSizePlanetarium']);
      expect(spy).toHaveBeenCalledWith('graphics', ['satShader.minSizePlanetarium']);
      expect(() => updateObjectSizeSettings({ minSizePlanetarium: max * 2 })).toThrow(RangeError);
      expect(() => updateObjectSizeSettings({ minSize: 0 })).toThrow(RangeError);
      // @ts-expect-error only the four size keys
      expect(() => updateObjectSizeSettings({ starMinSize: 3 })).toThrow(RangeError);
    });

    it('sets the catalog reference time and restores plugin blocks', () => {
      setCatalogReferenceTime(new Date(1000));
      expect(settingsManager.catalogReferenceTime).toBe(1000);
      setCatalogReferenceTime(null);
      expect(settingsManager.catalogReferenceTime).toBeNull();
      expect(() => setCatalogReferenceTime(new Date(Number.NaN))).toThrow(RangeError);

      const key = Object.keys(settingsManager.plugins)[0] as Parameters<typeof restorePluginSettings>[0];
      const block = { enabled: true, extra: 1 };

      restorePluginSettings(key, block);
      expect(settingsManager.plugins[key]).toEqual(block);
      expect(settingsManager.plugins[key]).not.toBe(block);
      expect(() => restorePluginSettings('no-such-plugin' as typeof key, true)).toThrow(RangeError);
    });

    it('setDebugPickingOverlay switches the dot picking overlay and rejects a non-boolean', () => {
      const dots = ServiceLocator.getDotsManager();

      setDebugPickingOverlay(true);
      expect(dots.debugShowPicking).toBe(true);
      setDebugPickingOverlay(false);
      expect(dots.debugShowPicking).toBe(false);
      expect(() => setDebugPickingOverlay('yes' as unknown as boolean)).toThrow(TypeError);
    });

    it('account and debug commands set their settings', () => {
      setLoginGateBypass(true);
      setAccountApiKey('k');
      setDebugMobilePicking(true);
      expect([settingsManager.isDisableLoginGate, settingsManager.apiKey, settingsManager.debugMobilePicking]).toEqual([true, 'k', true]);
      setLoginGateBypass(false);
      setDebugMobilePicking(false);
    });
  });

  describe('time', () => {
    it('brings the clock to now and returns a copy', () => {
      const tm = ServiceLocator.getTimeManager();
      const spy = vi.spyOn(tm, 'calculateSimulationTime');
      const now = syncSimulationClock();

      expect(spy).toHaveBeenCalled();
      expect(now.getTime()).toBe(tm.simulationTimeObj.getTime());
      expect(now).not.toBe(tm.simulationTimeObj);
    });

    it('brings the sidereal angle along with the clock while the main loop stands still', () => {
      const tm = ServiceLocator.getTimeManager();

      tm.changePropRate(0, false);
      tm.changeSimulationTime(Date.UTC(2026, 5, 21, 0));
      syncSimulationClock();
      const before = tm.gmst;

      // Six hours turn the Earth by a quarter, and by a quarter of a degree more against the stars.
      tm.changeSimulationTime(Date.UTC(2026, 5, 21, 6));
      syncSimulationClock();
      expect((((tm.gmst - before) * 180) / Math.PI + 360) % 360).toBeCloseTo(90.246, 2);
    });
  });
});
