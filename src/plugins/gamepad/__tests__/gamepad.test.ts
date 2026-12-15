import { CameraType } from '@app/engine/camera/camera-type';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { EventBus } from '@app/engine/events/event-bus';
import { EventBusEvent } from '@app/engine/events/event-bus-events';
import { type CameraMotionFrame, registerCameraInputSource } from '@app/plugin-api/camera-modes';
import { GamepadPlugin } from '@app/plugins/gamepad/gamepad';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { vi } from 'vitest';

// GamepadPlugin is not a standard bottom-icon plugin (no addHtml/addJs), so the
// generic suite does not apply. Cover construction + the no-gamepad update path.
describe('GamepadPlugin', () => {
  beforeEach(() => {
    setupStandardEnvironment();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('constructs without throwing', () => {
    expect(() => new GamepadPlugin()).not.toThrow();
  });

  it('initializes without throwing', () => {
    const plugin = new GamepadPlugin();

    expect(() => plugin.init()).not.toThrow();
  });
});

const fakeGamepad = (over: Partial<Gamepad> = {}): Gamepad =>
  ({
    id: 'Test Controller (STANDARD GAMEPAD)',
    index: 0,
    connected: true,
    mapping: 'standard',
    timestamp: 0,
    vibrationActuator: null as never,
    buttons: Array.from({ length: 17 }, () => ({ pressed: false, touched: false, value: 0 })) as never,
    axes: [0, 0, 0, 0],
    ...over,
  }) as Gamepad;

describe('GamepadPlugin input handling', () => {
  let plugin: GamepadPlugin;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const p = () => plugin as any;

  beforeEach(() => {
    setupStandardEnvironment();
    plugin = new GamepadPlugin();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  describe('validateController', () => {
    it('rejects a controller with too few buttons', () => {
      expect(p().validateController(fakeGamepad({ buttons: [] as never }))).toBe(false);
    });

    it('rejects a controller with too few axes', () => {
      expect(p().validateController(fakeGamepad({ axes: [0, 0] }))).toBe(false);
    });

    it('accepts a standard controller', () => {
      expect(p().validateController(fakeGamepad())).toBe(true);
    });

    it('only reports an unsupported controller once', () => {
      p().validateController(fakeGamepad({ buttons: [] as never }));
      p().validateController(fakeGamepad({ buttons: [] as never }));

      expect(p().previouslyReportedGamepads).toContain('Test Controller (STANDARD GAMEPAD)');
    });
  });

  it('updateGamepad processes a connected standard controller', () => {
    vi.stubGlobal('navigator', { ...navigator, getGamepads: () => [fakeGamepad()] });

    expect(() => plugin.updateGamepad(0)).not.toThrow();
    expect(p().currentController).not.toBeNull();
  });

  it('updateGamepad bails when no controller is present', () => {
    vi.stubGlobal('navigator', { ...navigator, getGamepads: () => [] });

    expect(() => plugin.updateGamepad(0)).not.toThrow();
  });

  it('updateButtons_ dispatches every button-press handler', () => {
    // All buttons pressed at once exercises each case in the dispatch switch.
    p().currentController = fakeGamepad({
      buttons: Array.from({ length: 17 }, () => ({ pressed: true, touched: true, value: 1 })) as never,
    });

    vi.spyOn(ServiceLocator, 'getHoverManager').mockReturnValue({ hoveringSat: -1 } as never);
    expect(() => p().updateButtons_()).not.toThrow();
    expect(p().buttonsPressedHistory.length).toBeGreaterThan(0);

    // Releasing the buttons updates state on the next pass.
    p().currentController = fakeGamepad();
    expect(() => p().updateButtons_()).not.toThrow();
  });

  const motion = (over: Partial<CameraMotionFrame> = {}): CameraMotionFrame => ({
    dtMs: 16,
    cameraType: CameraType.FIXED_TO_EARTH,
    zoomLevel: 0.5,
    pitchRate: 0,
    yawRate: 0,
    zoomTarget: 0.5,
    forwardSpeed: 0,
    sideSpeed: 0,
    verticalSpeed: 0,
    localRotatePitch: 0,
    localRotateYaw: 0,
    isLocalRotateHeld: false,
    ...over,
  });

  it('updateZoom_ moves the zoom target in orbit views and the vertical speed in first-person views', () => {
    const controller = fakeGamepad();

    // Triggers are buttons 6 (LT) and 7 (RT).
    (controller.buttons[7] as { value: number }).value = 1;
    p().currentController = controller;

    const orbit = motion();

    p().updateZoom_(orbit);
    expect(orbit.zoomTarget).toBeCloseTo(0.5 - 16 / 500);

    const fps = motion({ cameraType: CameraType.FPS });

    p().updateZoom_(fps);
    expect(fps.verticalSpeed).toBeLessThan(0);
    expect(fps.zoomTarget).toBe(0.5);
  });

  it('the left stick writes orbit rates, the right stick holds a local rotation', () => {
    settingsManager.isLimitedGamepadControls = false;
    p().currentController = fakeGamepad({ axes: [0.8, -0.9, 0.7, 0.6] });
    const m = motion();

    p().updateLeftStick_(m);
    expect(m.yawRate).toBeGreaterThan(0);
    expect(m.pitchRate).toBeGreaterThan(0);

    p().updateRightStick_(m);
    expect(m.isLocalRotateHeld).toBe(true);
    expect(m.localRotatePitch).toBeCloseTo(-120);
    expect(m.localRotateYaw).toBeCloseTo(-140);
  });

  it('the B button zooms out through the input source on the next frame', () => {
    vi.spyOn(ServiceLocator, 'getHoverManager').mockReturnValue({ hoveringSat: -1 } as never);
    settingsManager.isLimitedGamepadControls = false;
    p().btnB_();
    p().currentController = fakeGamepad();
    const m = motion();

    p().updateMotion_(m);
    expect(m.zoomTarget).toBe(0.8);

    const next = motion();

    p().updateMotion_(next);
    expect(next.zoomTarget).toBe(0.5);
  });

  it('getController skips empty slots', () => {
    const pad = fakeGamepad();

    vi.stubGlobal('navigator', { ...navigator, getGamepads: () => [null, pad] });
    expect(GamepadPlugin.getController(0)).toBe(pad);
    expect(GamepadPlugin.getController(1)).toBeNull();
  });

  it('registers its input source and button poll once, and destroy releases them', () => {
    vi.stubGlobal('navigator', { ...navigator, getGamepads: () => [] });
    const on = vi.spyOn(EventBus.getInstance(), 'on');

    plugin.init();
    plugin.initializeGamepad(fakeGamepad());
    plugin.initializeGamepad(fakeGamepad());
    expect(on.mock.calls.filter(([event]) => event === EventBusEvent.updateLoop).length).toBe(2); // poll + input-source loop
    const unregister = vi.spyOn(EventBus.getInstance(), 'unregister');
    const removeListener = vi.spyOn(window, 'removeEventListener');

    plugin.destroy();
    expect(unregister.mock.calls.filter(([event]) => event === EventBusEvent.updateLoop).length).toBe(2);
    expect(removeListener).toHaveBeenCalledWith('gamepadconnected', expect.any(Function));
    expect(removeListener).toHaveBeenCalledWith('gamepaddisconnected', expect.any(Function));
    // The input source name is free again
    expect(() => registerCameraInputSource({ name: 'gamepad', onFrame: () => undefined }).dispose()).not.toThrow();
  });
});
