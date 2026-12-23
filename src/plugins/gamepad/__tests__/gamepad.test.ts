import { CameraType } from '@app/engine/camera/camera-type';
import { EventBus } from '@app/engine/events/event-bus';
import { EventBusEvent } from '@app/engine/events/event-bus-events';
import { type CameraMotionFrame } from '@app/plugin-api/camera-modes';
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

  const press = (...pressed: number[]) => {
    p().currentController = fakeGamepad({
      buttons: Array.from({ length: 17 }, (_, i) => ({ pressed: pressed.includes(i), touched: false, value: Number(pressed.includes(i)) })) as never,
    });
    p().updateButtons_();
  };

  describe('LB', () => {
    let now = 0;
    let isOpen = false;
    const panel = () => p().panel_;

    beforeEach(() => {
      now = 1000;
      isOpen = false;
      vi.spyOn(performance, 'now').mockImplementation(() => now);
      vi.spyOn(panel(), 'press').mockImplementation(() => undefined);
      vi.spyOn(panel(), 'openWheel').mockImplementation(() => {
        isOpen = true;

        return isOpen;
      });
      vi.spyOn(panel(), 'releaseWheel').mockImplementation(() => {
        isOpen = false;
      });
      vi.spyOn(panel(), 'isWheelOpen', 'get').mockImplementation(() => isOpen);
      vi.spyOn(panel(), 'canOpenWheel', 'get').mockReturnValue(true);
    });

    it('a tap still means previous satellite', () => {
      press(4);
      now += 100;
      press();

      expect(panel().press).toHaveBeenCalledWith(4);
      expect(panel().openWheel).not.toHaveBeenCalled();
    });

    it('a hold opens the wheel and letting go commits it', () => {
      press(4);
      now += 200;
      press(4);
      expect(panel().openWheel).toHaveBeenCalledWith(true);
      expect(panel().releaseWheel).not.toHaveBeenCalled();
      press();

      expect(panel().releaseWheel).toHaveBeenCalledOnce();
      expect(panel().press).not.toHaveBeenCalled();
    });

    it('one press opens the wheel in one-press mode, and a second press closes it', () => {
      vi.spyOn(panel(), 'isWheelOneTouch', 'get').mockReturnValue(true);
      press(4);
      expect(panel().openWheel).toHaveBeenCalledWith(false);
      press();
      expect(panel().releaseWheel).not.toHaveBeenCalled();
      press(4);
      expect(panel().press).toHaveBeenCalledWith(1);
    });
  });

  it('holding a button presses it once, and a held direction repeats', () => {
    let now = 1000;

    vi.spyOn(performance, 'now').mockImplementation(() => now);
    const onPress = vi.spyOn(p().panel_, 'press').mockImplementation(() => undefined);

    press(0, 13);
    now += 100;
    press(0, 13);
    expect(onPress.mock.calls).toEqual([[0], [13]]);
    now += 350;
    press(0, 13);
    expect(onPress.mock.calls).toEqual([[0], [13], [13]]);
  });

  it('the triggers change only the vertical speed, and only in views that fly', () => {
    p().currentController = fakeGamepad({
      buttons: Array.from({ length: 17 }, (_, i) => ({ pressed: false, touched: false, value: i === 6 ? 1 : 0 })) as never,
    });
    const orbit = motion();
    const fps = motion({ cameraType: CameraType.FPS });

    p().updateVerticalSpeed_(orbit);
    p().updateVerticalSpeed_(fps);

    expect(orbit).toEqual(motion());
    expect(fps.verticalSpeed).toBeGreaterThan(0);
  });

  it('the left stick writes orbit rates and stops auto-rotate drift', () => {
    p().currentController = fakeGamepad({ axes: [1, 1, 0, 0] });
    const frame = motion();

    p().updateLeftStick_(frame);
    expect(frame.yawRate).toBeGreaterThan(0);
    expect(frame.pitchRate).toBeLessThan(0);
  });

  it('a stick inside the dead zone does nothing', () => {
    p().currentController = fakeGamepad({ axes: [0.1, 0.1, 0, 0] });
    const frame = motion();

    p().updateLeftStick_(frame);
    expect(frame).toEqual(motion());
  });

  it('registers its work once, and destroy releases it', () => {
    const on = vi.spyOn(EventBus.getInstance(), 'on');
    const unregister = vi.spyOn(EventBus.getInstance(), 'unregister');
    const count = () => on.mock.calls.filter(([event]) => event === EventBusEvent.updateLoop).length;

    plugin.init();
    plugin.initializeGamepad(fakeGamepad());
    const first = count();

    expect(first).toBeGreaterThan(0);
    plugin.initializeGamepad(fakeGamepad());
    expect(count()).toBe(first);

    plugin.destroy();
    expect(unregister).toHaveBeenCalledWith(EventBusEvent.updateLoop, expect.any(Function));
    expect(plugin.currentController).toBeNull();
  });
});
