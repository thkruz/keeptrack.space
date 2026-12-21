/* eslint-disable no-console */
/* eslint-disable class-methods-use-this */
import {
  type CameraMotionFrame,
  CameraType,
  DisposableStore,
  EventBus,
  EventBusEvent,
  errorManagerInstance,
  keepTrackApi,
  registerCameraInputSource,
  resetCameraRotation,
  SatSelection,
  setCameraAutoRotate,
  settingsManager,
  ToastMsgType,
  t7e,
  toDisposable,
  updateCameraSettings,
} from '@keeptrack/plugin-api';

export class GamepadPlugin {
  readonly id = 'GamepadPlugin';
  dependencies_: string[] = [];
  currentController: Gamepad | null = null;
  deadzone = 0.55;
  buttonsPressedHistory: number[] = [];
  buttonsPressed: boolean[] = [];
  previouslyReportedGamepads = [] as string[];
  /** Window listeners, the button poll and the camera input source; released by destroy(). */
  private readonly disposables_ = new DisposableStore();
  /** True once the first controller connected and the per-frame work is registered. */
  private isPolling_ = false;
  /** Zoom target a button asked for, applied through the input source on the next frame. */
  private pendingZoomTarget_: number | null = null;

  init(): void {
    const onConnected = (e: GamepadEvent) => {
      if (settingsManager.cruncherReady) {
        this.initializeGamepad(e.gamepad);
      } else {
        EventBus.getInstance().once(EventBusEvent.uiManagerInit, () => this.initializeGamepad(e.gamepad));
      }
    };
    const onDisconnected = () => {
      keepTrackApi.getUiManager().toast(t7e('plugins.GamepadPlugin.disconnected'), ToastMsgType.critical);
      this.currentController = null;
    };

    window.addEventListener('gamepadconnected', onConnected);
    window.addEventListener('gamepaddisconnected', onDisconnected);
    this.disposables_.add(
      toDisposable(() => {
        window.removeEventListener('gamepadconnected', onConnected);
        window.removeEventListener('gamepaddisconnected', onDisconnected);
      })
    );
  }

  /** Releases the window listeners, the button poll and the camera input source. */
  destroy(): void {
    this.disposables_.dispose();
    this.isPolling_ = false;
    this.currentController = null;
  }

  initializeGamepad(gamepad: Gamepad): void {
    keepTrackApi.getUiManager().toast(t7e('plugins.GamepadPlugin.connected'), ToastMsgType.normal);

    // Register the per-frame work once: a reconnect reuses it
    if (!this.isPolling_) {
      this.isPolling_ = true;
      const poll = () => this.updateGamepad();

      // Buttons run on the update loop, outside the input source's motion window, so the commands they call
      // (selection, auto-rotate, reset rotation) are not overwritten by the motion frame.
      EventBus.getInstance().on(EventBusEvent.updateLoop, poll);
      this.disposables_.add(toDisposable(() => EventBus.getInstance().unregister(EventBusEvent.updateLoop, poll)));
      this.disposables_.add(registerCameraInputSource({ name: 'gamepad', onFrame: (motion) => this.updateMotion_(motion) }));
    }

    this.currentController = gamepad;
  }

  /** Camera input source: triggers and sticks of the current controller as motion intents. */
  private updateMotion_(motion: CameraMotionFrame): void {
    if (this.pendingZoomTarget_ !== null) {
      motion.zoomTarget = this.pendingZoomTarget_;
      this.pendingZoomTarget_ = null;
    }
    this.updateZoom_(motion);
    this.updateLeftStick_(motion);
    this.updateRightStick_(motion);
  }

  updateGamepad(index?: number): void {
    index ??= 0; // Assume first gamepad if not specified
    const controller = GamepadPlugin.getController(index);

    if (controller === null) {
      return;
    } // No controller anymore - give up

    if (!this.validateController(controller)) {
      return;
    }

    this.currentController = controller;
    this.updateButtons_();
  }

  private validateController(controller: Gamepad): boolean {
    if (controller.buttons.length < 17) {
      // Check if this gamepad has already been reported
      if (!this.previouslyReportedGamepads.includes(controller.id)) {
        errorManagerInstance.warn(t7e('plugins.GamepadPlugin.notSupported'));
        this.previouslyReportedGamepads.push(controller.id);
      }

      return false;
    }
    if (controller.axes.length < 4) {
      if (!this.previouslyReportedGamepads.includes(controller.id)) {
        errorManagerInstance.warn(t7e('plugins.GamepadPlugin.notSupported'));
        this.previouslyReportedGamepads.push(controller.id);
      }

      return false;
    }

    return true;
  }

  private updateButtons_(): void {
    if (!this.currentController) {
      return;
    }

    const buttons = this.currentController.buttons;

    buttons.forEach((button, index) => {
      // if the button is pressed and wasnt pressed before
      if (button.pressed && !this.buttonsPressed[index]) {
        // button state is now pressed
        this.buttonsPressed[index] = true;
        this.buttonsPressedHistory.push(index);
        // Maximum of 20 in the history
        if (this.buttonsPressedHistory.length > 8) {
          this.buttonsPressedHistory.shift();
        }

        // Perform action
        switch (index) {
          case 0:
            this.btnA_();
            break;
          case 1:
            this.btnB_();
            break;
          case 2:
            this.btnX_();
            break;
          case 3:
            this.btnY_();
            break;
          case 4:
            this.btnLeftBumper();
            break;
          case 5:
            this.btnRightBumper_();
            break;
          case 8:
            this.btnHome_();
            break;
          case 9:
            this.btnStart_();
            break;
          case 10:
            this.btnLeftStick_();
            break;
          case 11:
            this.btnRightStick_();
            break;
          case 12:
            this.btnDpadUp_();
            break;
          case 13:
            this.btnDpadDown_();
            break;
          case 14:
            this.btnDpadLeft_();
            break;
          case 15:
            this.btnDpadRight_();
            break;
          case 16:
            this.btnXbox();
            break;
          default:
            /*
             * DEBUG:
             * console.debug(`Button ${index}`);
             */
            break;
        }
        // if the button is not pressed and was pressed before
      } else if (!button.pressed && this.buttonsPressed[index]) {
        // button state is now not pressed
        this.buttonsPressed[index] = false;
      }
    });
  }

  private btnA_() {
    if (settingsManager.isLimitedGamepadControls) {
      return;
    }
    console.log('A');
    SatSelection.getInstance().select(keepTrackApi.getHoverManager().hoveringSat);
  }

  private btnB_() {
    if (settingsManager.isLimitedGamepadControls) {
      return;
    }
    console.log('B');
    SatSelection.getInstance().select(-1);
    this.pendingZoomTarget_ = 0.8;
  }

  private btnX_() {
    if (settingsManager.isLimitedGamepadControls) {
      return;
    }
    console.log('X');
    setCameraAutoRotate();
  }

  private btnY_() {
    console.log('Y');
    /*
     * if (settingsManager.colors.transparent[3] === 0.2) {
     *   settingsManager.colors.transparent = [1, 1, 1, 0];
     *   settingsManager.dotsPerColor = null;
     * } else {
     *   settingsManager.colors.transparent = [1, 1, 1, 0.2];
     *   settingsManager.dotsPerColor = 100;
     * }
     * uiManager?.keyHandler({ key: 'C' });
     */
  }

  private btnLeftBumper() {
    if (settingsManager.isLimitedGamepadControls) {
      return;
    }
    console.log('Left Bumper');

    SatSelection.getInstance().selectPrev();
  }

  private btnRightBumper_() {
    if (settingsManager.isLimitedGamepadControls) {
      return;
    }
    console.log('Right Bumper');

    SatSelection.getInstance().selectNext();
  }

  private btnHome_() {
    if (settingsManager.isLimitedGamepadControls) {
      return;
    }
    console.log('Home');
    resetCameraRotation();
  }

  private btnXbox() {
    console.log('Xbox Button');
  }

  private btnStart_() {
    console.log('Start');
  }

  private btnLeftStick_() {
    console.log('Left Stick');
  }

  private btnRightStick_() {
    console.log('Right Stick');
  }

  private btnDpadUp_() {
    console.log('D-Pad Up');
    updateCameraSettings({ isAutoRotateD: false });
    updateCameraSettings({ isAutoRotateU: !settingsManager.isAutoRotateU });
    setCameraAutoRotate(true);
  }

  private btnDpadDown_() {
    console.log('D-Pad Down');
    updateCameraSettings({ isAutoRotateU: false });
    updateCameraSettings({ isAutoRotateD: !settingsManager.isAutoRotateD });
    setCameraAutoRotate(true);
  }

  private btnDpadLeft_() {
    console.log('D-Pad Left');
    updateCameraSettings({ isAutoRotateR: false });
    updateCameraSettings({ isAutoRotateL: !settingsManager.isAutoRotateL });
    setCameraAutoRotate(true);
  }

  private btnDpadRight_() {
    console.log('Right');
    updateCameraSettings({ isAutoRotateL: false });
    updateCameraSettings({ isAutoRotateR: !settingsManager.isAutoRotateR });
    setCameraAutoRotate(true);
  }

  private updateZoom_(motion: CameraMotionFrame): void {
    if (!this.currentController) {
      return;
    }

    const zoomOut = this.currentController.buttons[6].value;
    const zoomIn = this.currentController.buttons[7].value;

    if (zoomOut === 0 && zoomIn === 0) {
      return;
    } // Not Zooming
    const dt = motion.dtMs;

    switch (motion.cameraType) {
      case CameraType.FIXED_TO_EARTH:
      case CameraType.FIXED_TO_SAT_LVLH:
      case CameraType.FIXED_TO_SAT_ECI:
        // The input source releases the satellite snap and sets the zoom direction for a changed target
        motion.zoomTarget = motion.zoomLevel + (zoomOut / 500) * dt - (zoomIn / 500) * dt;
        break;
      case CameraType.FPS:
      case CameraType.SATELLITE_FIRST_PERSON:
      case CameraType.PLANETARIUM:
      case CameraType.ASTRONOMY:
        if (zoomOut !== 0) {
          motion.verticalSpeed += (zoomOut * 2) ** 3 * dt * settingsManager.cameraMovementSpeed;
        }
        if (zoomIn !== 0) {
          motion.verticalSpeed -= (zoomIn * 2) ** 3 * dt * settingsManager.cameraMovementSpeed;
        }
        break;
      default:
        break;
    }
  }

  private updateLeftStick_(motion: CameraMotionFrame): void {
    if (!this.currentController) {
      return;
    }

    const x = this.currentController.axes[0];
    const y = this.currentController.axes[1];

    if (x > this.deadzone || x < -this.deadzone || y > this.deadzone || y < -this.deadzone) {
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
        case CameraType.SATELLITE_FIRST_PERSON:
        case CameraType.PLANETARIUM:
        case CameraType.ASTRONOMY:
          if (y > this.deadzone || y < -this.deadzone) {
            motion.forwardSpeed = -(y ** 3) * dt;
          }
          if (x > this.deadzone || x < -this.deadzone) {
            motion.sideSpeed = x ** 3 * dt;
          }
          break;
        default:
          break;
      }
    }
  }

  private updateRightStick_(motion: CameraMotionFrame): void {
    if (settingsManager.isLimitedGamepadControls || !this.currentController) {
      return;
    }

    const x = this.currentController.axes[2];
    const y = this.currentController.axes[3];
    const dt = motion.dtMs;

    motion.isLocalRotateHeld = false;
    if (y > this.deadzone || y < -this.deadzone || x > this.deadzone || x < -this.deadzone) {
      setCameraAutoRotate(false);
      switch (motion.cameraType) {
        case CameraType.FIXED_TO_EARTH:
        case CameraType.FIXED_TO_SAT_LVLH:
        case CameraType.FIXED_TO_SAT_ECI:
          motion.isLocalRotateHeld = true;
          motion.localRotatePitch = -y * 200;
          motion.localRotateYaw = -x * 200;
          break;
        case CameraType.FPS:
        case CameraType.SATELLITE_FIRST_PERSON:
        case CameraType.PLANETARIUM:
        case CameraType.ASTRONOMY:
          motion.pitchRate += (y / 100) * dt * settingsManager.cameraMovementSpeed;
          motion.yawRate -= (x / 100) * dt * settingsManager.cameraMovementSpeed;
          break;
        default:
          break;
      }
    }
  }

  vibrate(vibrateTime?: number): void {
    if (!this.currentController) {
      return;
    }

    this.currentController.vibrationActuator.playEffect('dual-rumble', {
      duration: vibrateTime ?? 300,
      strongMagnitude: 1.0,
      weakMagnitude: 1.0,
      startDelay: 0,
    });
  }

  /** The index-th connected gamepad, or null. Walks the list without allocating (called every frame). */
  static getController(index = 0): Gamepad | null {
    const gamepads = navigator.getGamepads();
    let seen = 0;

    for (const gamepad of gamepads) {
      if (gamepad !== null) {
        if (seen === index) {
          return gamepad;
        }
        seen++;
      }
    }

    return null;
  }
}
