import { Camera } from '@app/engine/camera/camera';
import { CameraState } from '@app/engine/camera/state/camera-state';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { EventBus } from '@app/engine/events/event-bus';
import { EventBusEvent } from '@app/engine/events/event-bus-events';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/* eslint-disable @typescript-eslint/no-explicit-any */

describe('CameraInputHandler', () => {
  let camera: Camera;
  let handler: any;

  beforeEach(() => {
    setupStandardEnvironment();
    EventBus.getInstance().unregisterAllEvents();
    camera = new Camera();
    handler = camera.inputHandler;
  });

  afterEach(() => {
    EventBus.getInstance().unregisterAllEvents();
    vi.restoreAllMocks();
  });

  describe('canvasMouseDown_', () => {
    beforeEach(() => {
      vi.spyOn(camera.transition, 'cancel').mockImplementation(() => undefined);
      vi.spyOn(camera, 'autoRotate').mockImplementation(() => undefined);
      camera.state.mouseX = 12;
      camera.state.mouseY = 34;
    });

    it('starts a left-button drag from the current mouse and angle state', () => {
      camera.state.speedModifier = 1;
      settingsManager.cameraMovementSpeed = 9;
      settingsManager.cameraMovementSpeedMin = 9;
      settingsManager.disableUI = false;

      handler.canvasMouseDown_({ button: 0 } as MouseEvent);

      expect(camera.state.screenDragPoint).toEqual([12, 34]);
      expect(camera.state.isDragging).toBe(true);
      expect(camera.state.isAutoPitchYawToTarget).toBe(false);
      expect(settingsManager.cameraMovementSpeed).toBe(0.003);
      expect(settingsManager.cameraMovementSpeedMin).toBe(0.005);
      expect(camera.transition.cancel).toHaveBeenCalled();
      expect(camera.autoRotate).toHaveBeenCalledWith(false);
    });

    it('does not drag on other buttons, keeps modified speeds and honors disableUI', () => {
      camera.state.speedModifier = 3;
      camera.state.isDragging = false;
      settingsManager.cameraMovementSpeed = 9;
      settingsManager.disableUI = true;

      handler.canvasMouseDown_({ button: 2 } as MouseEvent);

      expect(camera.state.isDragging).toBe(false);
      expect(settingsManager.cameraMovementSpeed).toBe(9);
      expect(camera.autoRotate).not.toHaveBeenCalled();
      settingsManager.disableUI = false;
    });

    it('dispatches the drag to the pane camera chosen by the viewport manager', () => {
      const pane = new Camera();

      vi.spyOn(pane.transition, 'cancel').mockImplementation(() => undefined);
      vi.spyOn(pane, 'autoRotate').mockImplementation(() => undefined);
      pane.state.mouseX = 7;
      pane.state.mouseY = 8;
      vi.spyOn(ServiceLocator, 'getViewportManager').mockReturnValue({ getInputCamera: () => pane } as never);

      handler.canvasMouseDown_({ button: 0 } as MouseEvent);

      expect(pane.state.screenDragPoint).toEqual([7, 8]);
      expect(pane.state.isDragging).toBe(true);
      expect(camera.state.isDragging).not.toBe(true);
    });
  });

  describe('registerKeyboardEvents', () => {
    const spyAll = () => {
      const names = Object.getOwnPropertyNames(Object.getPrototypeOf(handler)).filter((n) => /^key(Down|Up)/u.test(n));
      const spies: Record<string, ReturnType<typeof vi.fn>> = {};

      for (const n of names) {
        spies[n] = vi.spyOn(handler, n).mockImplementation(() => undefined) as never;
      }

      return spies;
    };
    const down = (key: string, code = '', isRepeat = false) => EventBus.getInstance().emit(EventBusEvent.KeyDown, key, code, isRepeat, false);
    const up = (key: string, code = '') => EventBus.getInstance().emit(EventBusEvent.KeyUp, key, code, false, false);
    const called = (spies: Record<string, ReturnType<typeof vi.fn>>, prefix: string) => Object.keys(spies).filter((k) => k.startsWith(prefix) && spies[k].mock.calls.length > 0);

    it('routes exact key names and lowercase WASDQE to the matching key-down handler', () => {
      const spies = spyAll();

      handler.registerKeyboardEvents();
      down('W');
      expect(spies.keyDownW_).toHaveBeenCalledTimes(1);
      down('w');
      expect(spies.keyDownW_.mock.calls.length).toBeGreaterThan(1);
      down('ArrowUp');
      expect(spies.keyDownArrowUp_).toHaveBeenCalledTimes(1);
      down('Shift');
      expect(spies.keyDownShift_).toHaveBeenCalledTimes(1);
      down('r');
      expect(spies.keyDownr_).toHaveBeenCalledTimes(1);
      down('x');
      expect(called(spies, 'keyDown')).toHaveLength(4);
    });

    it('routes key-up to the matching handler and ignores keys with no key-up', () => {
      const spies = spyAll();

      handler.registerKeyboardEvents();
      up('S');
      expect(spies.keyUpS_).toHaveBeenCalledTimes(1);
      up('q');
      expect(spies.keyUpQ_).toHaveBeenCalled();
      up('ArrowLeft');
      expect(spies.keyUpArrowLeft_).toHaveBeenCalledTimes(1);
      up('v');
      up('r');
      expect(called(spies, 'keyUp')).toHaveLength(3);
    });

    it('routes numpad codes on key down and the four rotate codes on key up', () => {
      const spies = spyAll();

      handler.registerKeyboardEvents();
      down('8', 'Numpad8');
      down('+', 'NumpadAdd');
      down('-', 'NumpadSubtract');
      expect(spies.keyDownNumpad8_).toHaveBeenCalledTimes(1);
      expect(spies.keyDownNumpadAdd_).toHaveBeenCalledTimes(1);
      expect(spies.keyDownNumpadSubtract_).toHaveBeenCalledTimes(1);
      up('6', 'Numpad6');
      expect(spies.keyUpNumpad6_).toHaveBeenCalledTimes(1);
      up('+', 'NumpadAdd');
      expect(called(spies, 'keyUp')).toEqual(['keyUpNumpad6_']);
    });

    it('resets the camera rotation on a non-repeated backtick', () => {
      spyAll();
      const reset = vi.spyOn(camera, 'resetRotation').mockImplementation(() => undefined);

      handler.registerKeyboardEvents();
      down('`', '', true);
      expect(reset).not.toHaveBeenCalled();
      down('a', '', false);
      expect(reset).not.toHaveBeenCalled();
      down('`', '', false);
      expect(reset).toHaveBeenCalledTimes(1);
    });
  });
});

describe('CameraState.reset', () => {
  beforeEach(() => {
    setupStandardEnvironment();
  });

  const dirty = () => {
    const state = new CameraState();

    state.zoomLevel = 0.3;
    state.zoomTarget = 0.2;
    state.isZoomIn = true;
    state.camPitch = 1 as never;
    state.camYaw = 2 as never;
    state.camPitchSpeed = 3;
    state.camYawSpeed = 4;
    state.position = [1, 2, 3];
    state.hasPrevGmst = true;
    state.fpsRun = 5;
    state.fpsForwardSpeed = 6;

    return state;
  };

  it('soft reset restores position, rotation and fps state but keeps the zoom level', () => {
    const state = dirty();

    state.reset();

    expect(state.zoomLevel).toBe(0.3);
    expect(state.zoomTarget).toBe(settingsManager.initZoomLevel ?? CameraState.DEFAULT_ZOOM);
    expect(state.isZoomIn).toBe(false);
    expect(state.position).toEqual([0, 0, 0]);
    expect(state.camPitch).toBe(0);
    expect(state.camYaw).toBe(0);
    expect(state.camPitchSpeed).toBe(0);
    expect(state.camYawSpeed).toBe(0);
    expect(state.hasPrevGmst).toBe(false);
    expect(state.fpsRun).toBe(1);
    expect(state.fpsForwardSpeed).toBe(0);
  });

  it('hard reset also restores the zoom level', () => {
    const state = dirty();

    state.reset(true);

    expect(state.zoomLevel).toBe(settingsManager.initZoomLevel ?? CameraState.DEFAULT_ZOOM);
  });

  it('falls back to the default zoom when no initial zoom is configured', () => {
    const state = dirty();
    const original = settingsManager.initZoomLevel;

    (settingsManager as any).initZoomLevel = undefined;
    state.reset(true);
    (settingsManager as any).initZoomLevel = original;

    expect(state.zoomLevel).toBe(CameraState.DEFAULT_ZOOM);
    expect(state.zoomTarget).toBe(CameraState.DEFAULT_ZOOM);
  });
});
