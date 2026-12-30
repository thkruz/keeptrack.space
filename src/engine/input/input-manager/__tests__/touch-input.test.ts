/* eslint-disable dot-notation */

import { PluginRegistry } from '@app/engine/core/plugin-registry';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { EventBus } from '@app/engine/events/event-bus';
import { EventBusEvent } from '@app/engine/events/event-bus-events';
import { InputManager } from '@app/engine/input/input-manager';
import { TouchInput } from '@app/engine/input/input-manager/touch-input';
import { SelectSatManager } from '@app/plugins/select-sat-manager/select-sat-manager';
import { setContainerRoot } from '@engine/core/host';
import { captureSelectionRequests, mockPrimaryFocus } from '@test/environment/selection-requests';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { vi } from 'vitest';

const makeCamera = () => ({
  state: {
    mouseX: 0,
    mouseY: 0,
    isDragging: true,
    camPitchSpeed: 1,
    camYawSpeed: 1,
    isAutoPitchYawToTarget: true,
    zoomTarget: 0.5,
    isZoomIn: false,
    camAngleSnappedOnSat: true,
    localRotateCurrent: { pitch: 0, roll: 0, yaw: 0 },
    localRotateTarget: { pitch: 0, roll: 0, yaw: 0 },
    localRotateSpeed: { pitch: 0, roll: 0, yaw: 0 },
  },
  autoRotate: vi.fn(),
  // Mirror the Camera.zoomTouchPinch Earth-centered fallback (no satellite focused here).
  zoomTouchPinch(pinchRatio: number) {
    const dampenedRatio = 1 + (pinchRatio - 1) * (settingsManager.touchPinchSensitivity ?? 0.5);

    this.state.isZoomIn = pinchRatio > 1;
    this.state.zoomTarget /= dampenedRatio;
  },
  // Mirror Camera.rollTouchTwist: write the delta straight into current/target roll.
  rollTouchTwist(deltaRoll: number) {
    this.state.localRotateCurrent.roll += deltaRoll;
    this.state.localRotateTarget.roll = this.state.localRotateCurrent.roll;
    this.state.localRotateSpeed.roll = 0;
  },
});

const touchEvt = (touches: { clientX?: number; clientY?: number; pageX?: number; pageY?: number; identifier?: number }[]) =>
  ({
    touches: touches.map((t, i) => ({ clientX: t.clientX ?? 0, clientY: t.clientY ?? 0, pageX: t.pageX ?? 0, pageY: t.pageY ?? 0, identifier: t.identifier ?? i })),
  }) as unknown as TouchEvent;

describe('TouchInput', () => {
  let touch: TouchInput;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const t = () => touch as any;
  let camera: ReturnType<typeof makeCamera>;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let inputManager: any;
  let selectSat: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    setupStandardEnvironment([SelectSatManager]);
    touch = new TouchInput();

    camera = makeCamera();
    vi.spyOn(ServiceLocator, 'getMainCamera').mockReturnValue(camera as never);

    inputManager = {
      hidePopUps: vi.fn(),
      openRmbMenu: vi.fn(),
      pickAfterRotation: vi.fn(() => false),
      getSatIdFromCoord: vi.fn(() => 5),
      requestSatIdFromCoord: vi.fn((_x: number, _y: number, select: (id: number) => void) => select(5)),
      getSatIdFromCoordNeighborhood: vi.fn(() => ({ id: 5, offsetX: 0, offsetY: 0, hitCount: 1, patchData: 'x' })),
      mouse: {},
    };
    vi.spyOn(ServiceLocator, 'getInputManager').mockReturnValue(inputManager as never);

    ({ selectSat } = captureSelectionRequests());

    settingsManager.debugMobilePicking = false;
  });

  afterEach(() => vi.restoreAllMocks());

  describe('canvasTouchStart', () => {
    it('starts a pinch with two fingers and halts camera rotation', () => {
      touch.canvasTouchStart(
        touchEvt([
          { pageX: 0, pageY: 0 },
          { pageX: 30, pageY: 40 },
        ])
      );

      expect(touch.isPinching).toBe(true);
      expect(touch.isPanning).toBe(false);
      expect(touch.startPinchDistance).toBeCloseTo(50); // hypot(30,40)
      expect(camera.state.isDragging).toBe(false);
    });

    it('starts a single-finger touch and seeds the start position', () => {
      const emit = vi.spyOn(EventBus.getInstance(), 'emit');

      touch.canvasTouchStart(touchEvt([{ clientX: 100, clientY: 200 }]));

      expect(touch.touchStartX).toBe(100);
      expect(touch.touchStartY).toBe(200);
      expect(camera.state.mouseX).toBe(100);
      expect(inputManager.hidePopUps).toHaveBeenCalled();
      expect(emit).toHaveBeenCalled();
    });
  });

  describe('canvasTouchEnd', () => {
    it('waits for the refreshed picking buffer when a tap follows a pinch within one frame', () => {
      inputManager.isPickBufferStaleAfterPinch = true;
      touch.tap({ x: 12, y: 34 });
      expect(inputManager.requestSatIdFromCoord).not.toHaveBeenCalled();

      inputManager.isPickBufferStaleAfterPinch = false;
      EventBus.getInstance().emit(EventBusEvent.endOfDraw, 16 as never);
      expect(inputManager.requestSatIdFromCoord).toHaveBeenCalledWith(12, 34, expect.any(Function));
      expect(selectSat).toHaveBeenCalledWith(5);
    });

    it.each([0, 500])('skips selection when the last pinch finger lifts after %i ms', (elapsed) => {
      const finger = { clientX: 10, clientY: 20, pageX: 10, pageY: 20 };

      touch.canvasTouchStart(touchEvt([finger, { ...finger, pageX: 60 }]));
      touch.canvasTouchEnd(touchEvt([finger]), camera as never);
      touch.touchStartTime = Date.now() - elapsed;
      touch.canvasTouchEnd(touchEvt([]), camera as never);

      expect(inputManager.requestSatIdFromCoord).not.toHaveBeenCalled();
      expect(inputManager.openRmbMenu).not.toHaveBeenCalled();

      touch.canvasTouchStart(touchEvt([finger]));
      touch.canvasTouchEnd(touchEvt([]), camera as never);
      expect(selectSat).toHaveBeenCalledWith(5);
    });

    it('fires a tap for a short stationary touch', () => {
      touch.touchStartTime = Date.now();
      touch.isPanning = false;
      touch.isPinching = false;
      touch.touchStartX = 10;
      touch.touchStartY = 20;

      touch.canvasTouchEnd(touchEvt([]), camera as never);

      expect(inputManager.requestSatIdFromCoord).toHaveBeenCalledWith(10, 20, expect.any(Function));
      expect(selectSat).toHaveBeenCalledWith(5);
    });

    it('fires a press (RMB menu) for a long touch', () => {
      touch.touchStartTime = Date.now() - 500; // exceeds pressMinTime
      touch.isPanning = false;
      touch.isPinching = false;

      touch.canvasTouchEnd(touchEvt([]), camera as never);

      expect(inputManager.openRmbMenu).toHaveBeenCalled();
    });

    it('resets rotation state when going from two fingers to one', () => {
      touch.touchStartTime = Date.now();
      touch.isPinching = true;

      touch.canvasTouchEnd(touchEvt([{ clientX: 7, clientY: 8 }]), camera as never);

      expect(touch.isPinching).toBe(false);
      expect(camera.state.camPitchSpeed).toBe(0);
      expect(touch.touchStartX).toBe(7);
    });

    it('clears drag state when the last finger lifts', () => {
      touch.touchStartTime = Date.now();
      touch.isPanning = true;
      touch.dragHasMoved = true;

      touch.canvasTouchEnd(touchEvt([]), camera as never);

      expect(touch.dragHasMoved).toBe(false);
      expect(camera.state.isDragging).toBe(false);
    });
  });

  describe('canvasTouchMove / processTouchMove_', () => {
    it('ignores a move with no touches', () => {
      expect(() => touch.canvasTouchMove(touchEvt([]))).not.toThrow();
    });

    it('caches touch data and schedules a processing frame', () => {
      touch.canvasTouchMove(touchEvt([{ clientX: 50, clientY: 60 }]));

      expect(touch.touchX).toBe(50);
      expect(touch.touchY).toBe(60);
      expect(t().touchMoveRafId_).not.toBe(-1);
    });

    it('pans on a single-finger move beyond the threshold', () => {
      touch.isPinching = false;
      touch.touchStartX = 0;
      touch.touchStartY = 0;
      touch.touchX = 100;
      touch.touchY = 100;
      t().cachedTouches_ = [{ clientX: 100, clientY: 100, pageX: 100, pageY: 100 }];

      t().processTouchMove_();

      expect(touch.isPanning).toBe(true);
      expect(camera.state.mouseX).toBe(100);
    });

    it('zooms on a two-finger pinch move', () => {
      touch.isPinching = true;
      touch.startPinchDistance = 50;
      t().cachedTouches_ = [
        { clientX: 0, clientY: 0, pageX: 0, pageY: 0, identifier: 0 },
        { clientX: 0, clientY: 0, pageX: 60, pageY: 80, identifier: 1 }, // hypot = 100
      ];

      t().processTouchMove_();

      expect(camera.state.isZoomIn).toBe(true);
    });

    it('measures the same pinch angle regardless of touch list order', () => {
      touch.isPinching = true;
      touch.startPinchDistance = 100;
      const pinchMoveSpy = vi.spyOn(touch, 'pinchMove');

      t().cachedTouches_ = [
        { clientX: 0, clientY: 0, pageX: 0, pageY: 0, identifier: 0 },
        { clientX: 0, clientY: 0, pageX: 60, pageY: 80, identifier: 1 },
      ];
      t().processTouchMove_();

      // Same fingers, but the browser reports them in the opposite order
      t().cachedTouches_ = [
        { clientX: 0, clientY: 0, pageX: 60, pageY: 80, identifier: 1 },
        { clientX: 0, clientY: 0, pageX: 0, pageY: 0, identifier: 0 },
      ];
      t().processTouchMove_();

      expect(pinchMoveSpy.mock.calls[0][0].pinchAngle).toBeCloseTo(pinchMoveSpy.mock.calls[1][0].pinchAngle);
    });
  });

  describe('tap', () => {
    it('selects the satellite under the tap and stops auto-movement', () => {
      touch.tap({ x: 42, y: 84 });

      expect(camera.state.isAutoPitchYawToTarget).toBe(false);
      expect(camera.autoRotate).toHaveBeenCalledWith(false);
      expect(selectSat).toHaveBeenCalledWith(5);
    });

    it('reports where a tap hit nothing, and only then', () => {
      const empty = vi.fn();

      EventBus.getInstance().on(EventBusEvent.emptySkyClicked, empty);
      touch.tap({ x: 42, y: 84 });
      expect(empty).not.toHaveBeenCalled();

      inputManager.requestSatIdFromCoord.mockImplementation((_x: number, _y: number, cb: (id: number) => void) => cb(-1));
      touch.tap({ x: 42, y: 84 });
      expect(empty).toHaveBeenCalledWith({ x: 42, y: 84 });
    });

    it('takes a tap or a long press on a part of a model as one on its object', () => {
      vi.spyOn(InputManager, 'getModelIdAt').mockReturnValue(25544);
      vi.spyOn(InputManager, 'getEarthScreenPoint').mockReturnValue([1000, 2000, 3000] as never);
      inputManager.requestSatIdFromCoord.mockImplementation((_x: number, _y: number, cb: (id: number) => void) => cb(-1));

      touch.tap({ x: 42, y: 84 });
      expect(selectSat).toHaveBeenCalledWith(25544);

      touch.touchStartX = 15;
      touch.touchStartY = 25;
      touch.press(touchEvt([]));
      expect(inputManager.openRmbMenu).toHaveBeenCalledWith(25544);
    });

    it('routes through the debug picking path when enabled', async () => {
      settingsManager.debugMobilePicking = true;
      touch.canvasDOM = document.createElement('canvas');
      setContainerRoot(document.createElement('div'));

      touch.tap({ x: 42, y: 84 });

      await vi.waitFor(() => expect(inputManager.getSatIdFromCoordNeighborhood).toHaveBeenCalledTimes(2));
      expect(document.getElementById('touch-debug-overlay')).not.toBeNull();
      expect(selectSat).toHaveBeenCalled();
    });
  });

  describe('pan', () => {
    it('updates the camera mouse position and unsnaps from the satellite', () => {
      touch.pan({ x: 12, y: 34 });

      expect(camera.state.mouseX).toBe(12);
      expect(camera.state.mouseY).toBe(34);
      expect(camera.state.camAngleSnappedOnSat).toBe(false);
    });
  });

  describe('press', () => {
    it('opens the right-click menu and stops auto-movement', () => {
      touch.press(touchEvt([]));

      expect(camera.autoRotate).toHaveBeenCalledWith(false);
      expect(inputManager.openRmbMenu).toHaveBeenCalled();
    });

    it('resolves the pressed object and surface location before opening the menu', () => {
      const earthPointSpy = vi.spyOn(InputManager, 'getEarthScreenPoint').mockReturnValue([1000, 2000, 3000] as never);

      touch.touchStartX = 15;
      touch.touchStartY = 25;

      touch.press(touchEvt([]));

      expect(inputManager.requestSatIdFromCoord).toHaveBeenCalledWith(15, 25, expect.any(Function));
      expect(earthPointSpy).toHaveBeenCalledWith(15, 25);
      expect(inputManager.mouse.latLon).toBeDefined();
      expect(inputManager.openRmbMenu).toHaveBeenCalledWith(5);
    });
  });

  describe('pinch', () => {
    it('records the starting distance and angle on pinchStart and clears the twist latch', () => {
      touch.isTwisting = true;

      touch.pinchStart({ pinchDistance: 123, pinchAngle: 1 });

      expect(touch.startPinchDistance).toBe(123);
      expect(touch.startPinchAngle).toBe(1);
      expect(touch.isTwisting).toBe(false);
    });

    it('zooms in when the fingers spread apart', () => {
      touch.startPinchDistance = 100;
      camera.state.zoomTarget = 0.5;

      touch.pinchMove({ pinchDistance: 200, pinchAngle: 0 });

      expect(camera.state.isZoomIn).toBe(true);
      expect(camera.state.zoomTarget).toBeLessThan(0.5);
      // startPinchDistance resets to the latest distance for the next frame.
      expect(touch.startPinchDistance).toBe(200);
    });
  });

  describe('twist', () => {
    beforeEach(() => {
      touch.pinchStart({ pinchDistance: 100, pinchAngle: 0 });
    });

    it('does not roll while the twist is below the activation threshold', () => {
      touch.pinchMove({ pinchDistance: 100, pinchAngle: 0.05 });

      expect(touch.isTwisting).toBe(false);
      expect(camera.state.localRotateCurrent.roll).toBe(0);
    });

    it('latches past the threshold without a jump, discarding the pre-threshold twist', () => {
      touch.pinchMove({ pinchDistance: 100, pinchAngle: 0.3 });

      expect(touch.isTwisting).toBe(true);
      expect(touch.startPinchAngle).toBe(0.3);
      expect(camera.state.localRotateCurrent.roll).toBe(0);
    });

    it('applies incremental roll with the sign flipped once latched', () => {
      touch.pinchMove({ pinchDistance: 100, pinchAngle: 0.3 }); // latch

      touch.pinchMove({ pinchDistance: 100, pinchAngle: 0.4 });

      // Finger angle +0.1 (visually clockwise) -> camera roll -0.1 (image rotates clockwise)
      expect(camera.state.localRotateCurrent.roll).toBeCloseTo(-0.1);
      expect(touch.startPinchAngle).toBe(0.4);
    });

    it('normalizes the twist delta across the +/-PI atan2 wrap', () => {
      touch.pinchStart({ pinchDistance: 100, pinchAngle: 3.1 });
      touch.isTwisting = true;

      // 3.1 -> -3.1 crosses the atan2 branch cut: real motion is +0.083 rad, not -6.2
      touch.pinchMove({ pinchDistance: 100, pinchAngle: -3.1 });

      expect(camera.state.localRotateCurrent.roll).toBeCloseTo(-(2 * Math.PI - 6.2));
    });

    it('zooms and rolls simultaneously in one gesture', () => {
      touch.isTwisting = true;
      camera.state.zoomTarget = 0.5;

      touch.pinchMove({ pinchDistance: 200, pinchAngle: -0.2 });

      expect(camera.state.zoomTarget).toBeLessThan(0.5);
      expect(camera.state.localRotateCurrent.roll).toBeCloseTo(0.2);
    });

    it('re-anchors the pinch when a finger lifts but two or more remain', () => {
      touch.isPinching = true;
      touch.isTwisting = true;
      touch.touchStartTime = Date.now();

      touch.canvasTouchEnd(
        touchEvt([
          { pageX: 0, pageY: 0, identifier: 1 },
          { pageX: 0, pageY: 40, identifier: 2 },
        ]),
        camera as never
      );

      expect(touch.startPinchDistance).toBeCloseTo(40);
      expect(touch.startPinchAngle).toBeCloseTo(Math.atan2(-40, 0));
      expect(touch.isTwisting).toBe(false);
      expect(touch.isPinching).toBe(true);
    });
  });

  describe('init', () => {
    it('wires touch listeners and disables native gestures in mobile mode', () => {
      settingsManager.isMobileModeEnabled = true;
      const canvas = document.createElement('canvas');
      const addSpy = vi.spyOn(canvas, 'addEventListener');

      touch.init(canvas);

      expect(canvas.style.touchAction).toBe('none');
      const events = addSpy.mock.calls.map((c) => c[0]);

      expect(events).toEqual(expect.arrayContaining(['touchstart', 'touchend', 'touchmove']));
    });

    it('does not wire touch listeners outside mobile mode', () => {
      settingsManager.isMobileModeEnabled = false;
      const canvas = document.createElement('canvas');
      const addSpy = vi.spyOn(canvas, 'addEventListener');

      touch.init(canvas);

      expect(addSpy).not.toHaveBeenCalled();
    });
  });
});
