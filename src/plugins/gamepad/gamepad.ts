import {
  type CameraMotionFrame,
  CameraType,
  DisposableStore,
  EventBus,
  EventBusEvent,
  errorManagerInstance,
  keepTrackApi,
  registerCameraInputSource,
  setCameraAutoRotate,
  settingsManager,
  ToastMsgType,
  t7e,
  toDisposable,
  updateCameraSettings,
} from '@keeptrack/plugin-api';
import { ControllerPanel } from '@keeptrack/plugin-api/internal';

const LB = 4;
const LT = 6;
const RT = 7;
const VIEW = 8;
const MENU = 9;
/** Hold time that turns View or Menu into its second action. */
const HOLD_MS = 550;
/** A shorter LB press still means "previous satellite". */
const WHEEL_HOLD_MS = 180;
/** Stick deflection that counts as a direction in menus. */
const MENU_STICK = 0.55;

/** Reads the pad and passes camera motion to the camera and button presses to the controller menus. */
export class GamepadPlugin {
  readonly id = 'GamepadPlugin';
  dependencies_: string[] = [];
  currentController: Gamepad | null = null;
  deadzone = 0.16;
  private buttonsPressed_: boolean[] = [];
  private previouslyReportedGamepads = [] as string[];
  private readonly panel_ = new ControllerPanel();
  private direction_ = -1;
  private repeatAt_ = 0;
  private hold_: { key: number; since: number } | null = null;
  private wheelSince_: number | null = null;
  private isWheelHeld_ = false;
  /** Set when the wheel closes: ignore sticks and D-pad until they are let go, so the aim does not carry on into the next screen. */
  private isWaitingForNeutral_ = false;
  private active_ = false;
  private suspended_ = false;
  /** Window listeners, the button poll and the camera input source; released by destroy(). */
  private readonly disposables_ = new DisposableStore();
  /** True once the first controller connected and the per-frame work is registered. */
  private isPolling_ = false;

  init(): void {
    // A connection can arrive between UI initialization and catalog readiness; polling waits for the catalog.
    this.listen_('gamepadconnected', (e) => this.initializeGamepad((e as GamepadEvent).gamepad));
    this.listen_('gamepaddisconnected', (e) => {
      const { gamepad } = e as GamepadEvent;

      if (!this.currentController || (gamepad && gamepad.index !== this.currentController.index)) {
        return;
      }
      this.reset_();
      this.currentController = null;
      if (settingsManager.cruncherReady) {
        keepTrackApi.getUiManager().toast(t7e('plugins.GamepadPlugin.disconnected'), ToastMsgType.normal);
      }
    });
    this.listen_('blur', () => {
      this.suspended_ = true;
      this.reset_();
    });
    this.listen_('focus', () => {
      this.suspended_ = false;
    });
    const desktop = (event: Event) => {
      if (this.active_ && event.isTrusted) {
        this.reset_();
      }
    };

    this.listen_('pointermove', desktop, true);
    this.listen_('pointerdown', desktop, true);
    this.listen_('keydown', desktop, true);
    this.listen_('focusin', (event) => this.panel_.onFocus(event.target));
    const connected = GamepadPlugin.connected_();

    if (connected) {
      this.initializeGamepad(connected);
    }
  }

  private listen_(type: string, handler: (event: Event) => void, isCapture = false): void {
    window.addEventListener(type, handler, isCapture);
    this.disposables_.add(toDisposable(() => window.removeEventListener(type, handler, isCapture)));
  }

  /** Releases the window listeners, the button poll, the camera input source and the controller menus. */
  destroy(): void {
    this.reset_();
    this.panel_.destroy();
    this.disposables_.dispose();
    this.isPolling_ = false;
    this.currentController = null;
  }

  private reset_(): void {
    this.panel_.hide();
    this.active_ = false;
    this.direction_ = -1;
    this.buttonsPressed_ = [];
    this.hold_ = null;
    this.wheelSince_ = null;
    this.isWheelHeld_ = false;
    this.isWaitingForNeutral_ = false;
  }

  initializeGamepad(gamepad: Gamepad): void {
    if (!gamepad || !this.validateController(gamepad)) {
      return;
    }
    // Register the per-frame work once: a reconnect reuses it
    if (!this.isPolling_) {
      this.isPolling_ = true;
      const poll = () => {
        if (this.currentController && !this.suspended_) {
          this.updateGamepad();
        }
      };

      // Buttons run on the update loop, outside the input source's motion window, so the commands they call
      // (selection, auto-rotate, zoom) are not overwritten by the motion frame.
      EventBus.getInstance().on(EventBusEvent.updateLoop, poll);
      this.disposables_.add(toDisposable(() => EventBus.getInstance().unregister(EventBusEvent.updateLoop, poll)));
      this.disposables_.add(registerCameraInputSource({ name: 'gamepad', onFrame: (motion) => this.updateMotion_(motion) }));
    }
    this.reset_();
    this.currentController = gamepad;
    if (settingsManager.cruncherReady) {
      keepTrackApi.getUiManager().toast(t7e('plugins.GamepadPlugin.connected'), ToastMsgType.normal);
    }
  }

  updateGamepad(index = this.currentController?.index ?? 0): void {
    const controller = GamepadPlugin.getController(index);

    if (!controller || !this.validateController(controller)) {
      return;
    }
    this.currentController = controller;
    if (!settingsManager.cruncherReady) {
      return;
    }
    const isMoving = this.isMoving_();
    const isPressed = controller.buttons.some((b) => b.pressed || b.value > 0.05);

    if (!this.active_ && !isMoving && !isPressed) {
      return;
    }
    const isLimited = settingsManager.isLimitedGamepadControls;

    if (!this.active_ && !isLimited) {
      this.panel_.show(controller.id);
    }
    this.active_ = true;
    if (!isLimited) {
      this.panel_.update();
    }
    const wasWheelOpen = this.panel_.isWheelOpen;

    this.updateButtons_();
    if (this.panel_.isWheelOpen) {
      const [lx, ly, rx, ry] = controller.axes;

      this.panel_.aimWheel(lx, ly, rx, ry);

      return;
    }
    if (wasWheelOpen) {
      this.isWaitingForNeutral_ = true;
    }
    if (this.isWaitingForNeutral_) {
      this.isWaitingForNeutral_ = isMoving || [12, 13, 14, 15].some((i) => controller.buttons[i].pressed);

      return;
    }
    const dt = Math.min(keepTrackApi.getRenderer().dt, 50);

    if (isLimited || this.panel_.globe) {
      this.panel_.zoom((controller.buttons[LT].value - controller.buttons[RT].value) * dt * 1.6);
    }
    if (!isLimited) {
      const [x, y] = this.stick_(2);

      if (x || y) {
        this.panel_.move(x, y, dt);
      }
    }
  }

  private isMoving_(): boolean {
    const [lx, ly, rx, ry] = this.currentController!.axes;

    return Math.hypot(lx, ly) > this.deadzone || Math.hypot(rx, ry) > this.deadzone;
  }

  private validateController(controller: Gamepad): boolean {
    if (controller.buttons.length >= 16 && controller.axes.length >= 4) {
      return true;
    }
    // Report each pad once
    if (!this.previouslyReportedGamepads.includes(controller.id)) {
      errorManagerInstance.warn(t7e('plugins.GamepadPlugin.notSupported'));
      this.previouslyReportedGamepads.push(controller.id);
    }

    return false;
  }

  private updateButtons_(): void {
    const pad = this.currentController!;
    const now = performance.now();
    const isLimited = settingsManager.isLimitedGamepadControls;
    let direction = -1;

    for (let i = 0; i < 16; i++) {
      const down = pad.buttons[i].pressed;
      const previous = this.buttonsPressed_[i] ?? false;

      this.buttonsPressed_[i] = down;
      if (down && i >= 12) {
        direction = i;
      } else if (isLimited || i === LT || i === RT) {
        // Limited controls keep only the D-pad; the triggers are read as analog values.
      } else if (i === LB) {
        this.updateWheelButton_(down, previous, now);
      } else if (i === VIEW || i === MENU) {
        if (down && !previous) {
          this.hold_ = { key: i, since: now };
        } else if (this.hold_?.key === i && (!down || now - this.hold_.since >= HOLD_MS)) {
          this.panel_.press(i, now - this.hold_.since >= HOLD_MS);
          this.hold_ = null;
        }
      } else if (down && !previous) {
        this.panel_.press(i);
      }
    }
    if (this.isWaitingForNeutral_) {
      return;
    }
    if (direction === -1 && !isLimited && this.panel_.navigating && !this.panel_.isWheelOpen) {
      direction = this.stickDirection_();
    }
    this.updateDirection_(direction, now, isLimited);
  }

  /** Hold LB for the wheel and let go to choose the aimed item. A tap keeps its old meaning. */
  private updateWheelButton_(down: boolean, previous: boolean, now: number): void {
    if (this.panel_.isWheelOpen) {
      if (this.isWheelHeld_ ? !down : down && !previous) {
        if (this.isWheelHeld_) {
          this.panel_.releaseWheel();
        } else {
          this.panel_.press(1);
        }
        this.isWheelHeld_ = false;
      }
    } else if (down && !previous) {
      if (!this.panel_.canOpenWheel) {
        this.panel_.press(LB);
      } else if (this.panel_.isWheelOneTouch) {
        this.panel_.openWheel(false);
      } else {
        this.wheelSince_ = now;
      }
    } else if (this.wheelSince_ !== null) {
      if (!down) {
        this.wheelSince_ = null;
        this.panel_.press(LB);
      } else if (now - this.wheelSince_ >= WHEEL_HOLD_MS) {
        this.wheelSince_ = null;
        this.isWheelHeld_ = this.panel_.openWheel(true);
      }
    }
  }

  private stickDirection_(): number {
    const [x, y] = this.currentController!.axes;

    if (Math.max(Math.abs(x), Math.abs(y)) <= MENU_STICK) {
      return -1;
    }
    const isHorizontal = Math.abs(x) > Math.abs(y);

    return (isHorizontal ? 14 : 12) + Number((isHorizontal ? x : y) > 0);
  }

  private updateDirection_(direction: number, now: number, isLimited: boolean): void {
    const isChanged = direction !== this.direction_;

    this.direction_ = direction;
    if (direction < 0 || (!isChanged && (isLimited || now < this.repeatAt_))) {
      return;
    }
    this.repeatAt_ = now + (isChanged ? 400 : 140);
    if (isLimited) {
      this.toggleAutoRotate_(direction);
    } else {
      this.panel_.press(direction);
    }
  }

  private toggleAutoRotate_(direction: number): void {
    if (direction === 12) {
      updateCameraSettings({ isAutoRotateD: false, isAutoRotateU: !settingsManager.isAutoRotateU });
    } else if (direction === 13) {
      updateCameraSettings({ isAutoRotateU: false, isAutoRotateD: !settingsManager.isAutoRotateD });
    } else if (direction === 14) {
      updateCameraSettings({ isAutoRotateR: false, isAutoRotateL: !settingsManager.isAutoRotateL });
    } else {
      updateCameraSettings({ isAutoRotateL: false, isAutoRotateR: !settingsManager.isAutoRotateR });
    }
    setCameraAutoRotate(true);
  }

  /** Camera input source: the left stick, and the triggers in the views that fly instead of orbit. */
  private updateMotion_(motion: CameraMotionFrame): void {
    if (!this.currentController || !this.active_ || this.suspended_ || this.isWaitingForNeutral_) {
      return;
    }
    if (!settingsManager.isLimitedGamepadControls && !this.panel_.globe) {
      return;
    }
    this.updateVerticalSpeed_(motion);
    this.updateLeftStick_(motion);
    this.updateLook_(motion);
  }

  private updateVerticalSpeed_(motion: CameraMotionFrame): void {
    switch (motion.cameraType) {
      case CameraType.FPS:
      case CameraType.SATELLITE_FIRST_PERSON:
      case CameraType.PLANETARIUM:
      case CameraType.ASTRONOMY: {
        const { buttons } = this.currentController!;

        motion.verticalSpeed += ((buttons[LT].value * 2) ** 3 - (buttons[RT].value * 2) ** 3) * motion.dtMs * settingsManager.cameraMovementSpeed;
        break;
      }
      default:
        break;
    }
  }

  private updateLeftStick_(motion: CameraMotionFrame): void {
    const [x, y] = this.stick_(0);

    if (x === 0 && y === 0) {
      return;
    }
    setCameraAutoRotate(false);
    const dt = motion.dtMs;

    switch (motion.cameraType) {
      case CameraType.FIXED_TO_EARTH:
      case CameraType.FIXED_TO_SAT_LVLH:
      case CameraType.FIXED_TO_SAT_ECI:
        // A changed rate releases the satellite snap and auto-pan (input source bookkeeping)
        motion.pitchRate -= (y ** 3 / 200) * dt * settingsManager.cameraMovementSpeed;
        motion.yawRate += (x ** 3 / 200) * dt * settingsManager.cameraMovementSpeed;
        break;
      case CameraType.FPS:
        if (y !== 0) {
          motion.forwardSpeed = -(y ** 3) * dt;
        }
        if (x !== 0) {
          motion.sideSpeed = x ** 3 * dt;
        }
        break;
      default:
        break;
    }
  }

  /** Views from a point have nothing to aim at, so the right stick turns the view; the left one does too unless it flies. */
  private updateLook_(motion: CameraMotionFrame): void {
    const isFlying = motion.cameraType === CameraType.FPS;

    if (!isFlying && ![CameraType.PLANETARIUM, CameraType.ASTRONOMY, CameraType.SATELLITE_FIRST_PERSON].includes(motion.cameraType)) {
      return;
    }
    const [rx, ry] = this.stick_(2);
    const [lx, ly] = isFlying ? [0, 0] : this.stick_(0);
    const rate = (motion.dtMs * settingsManager.cameraMovementSpeed) / 200;

    if (rx || ry || lx || ly) {
      // Push right to look right and up to look up: the opposite sign of orbiting around a target.
      motion.pitchRate += (ry ** 3 + ly ** 3) * rate;
      motion.yawRate -= (rx ** 3 + lx ** 3) * rate;
    }
  }

  /** A stick with the dead zone removed and the rest stretched back to 0..1. */
  private stick_(offset: number): [number, number] {
    const axes = this.currentController!.axes;
    const x = axes[offset];
    const y = axes[offset + 1];
    const length = Math.hypot(x, y);
    const scale = length > this.deadzone ? (Math.min(length, 1) - this.deadzone) / ((1 - this.deadzone) * length) : 0;

    return [x * scale, y * scale];
  }

  vibrate(vibrateTime?: number): void {
    this.currentController?.vibrationActuator
      ?.playEffect?.('dual-rumble', {
        duration: vibrateTime ?? 300,
        strongMagnitude: 1.0,
        weakMagnitude: 1.0,
        startDelay: 0,
      })
      ?.catch(() => undefined);
  }

  // A host embedding the globe can disable the Gamepad API via Permissions Policy.
  private static connected_(): Gamepad | undefined {
    try {
      return navigator.getGamepads?.().find((pad): pad is Gamepad => pad?.mapping === 'standard');
    } catch {
      return undefined;
    }
  }

  /** The pad in the browser's slot `index`, or null. */
  static getController(index = 0): Gamepad | null {
    try {
      return navigator.getGamepads?.()[index] ?? null;
    } catch {
      return null;
    }
  }
}
