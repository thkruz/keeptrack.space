import { settingsManager } from '@app/engine/core/engine-settings';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { EventBus } from '@app/engine/events/event-bus';
import { EventBusEvent } from '@app/engine/events/event-bus-events';
import { isNativeKeyboardTarget } from '@app/engine/input/input-manager/keyboard-native-target';
import { KeyEvent } from '../input-manager';
export class KeyboardInput {
  keyStates = new Map<string, boolean>();
  keyUpEvents = <KeyEvent[]>[];

  private readonly appModifierOwners_ = new Set<string>();
  private readonly nativeKeyOwners_ = new Set<string>();

  /** Mark every key released, as when the window loses focus. For UI that swallowed keyup events (a modal input). */
  releaseAllKeys(): void {
    this.resetKeyStates_();
  }

  private resetKeyStates_ = (): void => {
    this.keyStates.clear();
    this.appModifierOwners_.clear();
    this.nativeKeyOwners_.clear();
  };

  // Observe ownership before a target can stop propagation or remove itself.
  // This observer never cancels events or interferes with modal/help capture handlers.
  private observeNativeKeyDown_ = (event: KeyboardEvent): void => {
    const identity = event.code || event.key;

    if (event.repeat && this.nativeKeyOwners_.has(identity)) {
      return;
    }
    this.nativeKeyOwners_.delete(identity);
    if (event.key === 'Tab' || ((event.key === 'Enter' || event.key === ' ') && isNativeKeyboardTarget(event.target))) {
      this.nativeKeyOwners_.add(identity);
      this.keyStates.set(event.key, false);
    }
  };

  private routeKeyEvent_(event: KeyboardEvent, isDown: boolean): void {
    const identity = event.code || event.key;
    const owned = this.nativeKeyOwners_.has(identity);

    if (!isDown) {
      this.nativeKeyOwners_.delete(identity);
    }
    if (owned || event.key === 'Tab' || this.isNativeEnterOrSpace_(event)) {
      this.keyStates.set(event.key, false);
      return;
    }
    const blocked = this.isKeyboardBlocked_(event);

    if (blocked) {
      if (!isDown) {
        this.releaseBlockedKey_(event);
      }
      return;
    }
    if (isDown) {
      this.keyDownHandler_(event);
    } else {
      this.keyUpHandler_(event);
    }
  }

  private isKeyboardBlocked_(event: KeyboardEvent): boolean {
    return (event.target instanceof Element && event.target.classList.contains('keyboard-priority')) || ServiceLocator.getUiManager().isCurrentlyTyping;
  }

  private isNativeEnterOrSpace_(event: KeyboardEvent): boolean {
    return (event.key === 'Enter' || event.key === ' ') && isNativeKeyboardTarget(event.target);
  }

  /** Key-up while typing owns the keyboard: clear the key and, for an application-owned modifier, tell listeners. */
  private releaseBlockedKey_(event: KeyboardEvent): void {
    this.keyStates.set(event.key, false);
    if (this.appModifierOwners_.delete(event.key)) {
      if (event.key === 'Shift') {
        // Typing owns held letter keys now; never synthesize fresh application downs.
        for (let i = 65; i <= 90; i++) {
          this.keyStates.set(String.fromCodePoint(i), false);
          this.keyStates.set(String.fromCodePoint(i).toLowerCase(), false);
        }
      }
      EventBus.getInstance().emit(EventBusEvent.KeyUp, event.key, event.code, false, this.keyStates.get('Shift') ?? false, this.keyStates.get('Control') ?? false, event.altKey);
    }
  }

  init() {
    if (!settingsManager.isEmbedMode) {
      window.addEventListener('blur', this.resetKeyStates_);
      window.addEventListener('focus', this.resetKeyStates_);
    }

    if (!settingsManager.disableUI) {
      // Listen for keyboard events on the parent window if in embed mode and inside an iframe
      if (window !== window.parent && settingsManager.isEmbedMode) {
        // Listen for keyboard events sent from the parent via postMessage
        window.addEventListener('message', (event: MessageEvent) => {
          if (event.origin !== window.origin || event.origin === 'null' || event.source !== window.parent) {
            return;
          }
          this.onParentKeyMessage_(event);
        });
        /**
         * Example code for the parent window to post keyboard events to the iframe.
         * This should be placed in the parent window's code, not here.
         *
         * window.addEventListener('keydown', (e) => {
         *   iframe.contentWindow.postMessage({ type: 'keydown', event: {
         *     key: e.key,
         *     code: e.code,
         *     shiftKey: e.shiftKey,
         *     ctrlKey: e.ctrlKey,
         *     altKey: e.altKey,
         *     metaKey: e.metaKey
         *   } }, window.origin);
         * });
         * window.addEventListener('keyup', (e) => {
         *   iframe.contentWindow.postMessage({ type: 'keyup', event: {
         *     key: e.key,
         *     code: e.code,
         *     shiftKey: e.shiftKey,
         *     ctrlKey: e.ctrlKey,
         *     altKey: e.altKey,
         *     metaKey: e.metaKey
         *   } }, window.origin);
         * });
         */
      }

      // Non-cancelling capture preserves ownership even if the target removes itself.
      window.addEventListener('keydown', this.observeNativeKeyDown_, true);
      window.addEventListener('keydown', (event: KeyboardEvent) => this.routeKeyEvent_(event, true));
      window.addEventListener('keyup', (event: KeyboardEvent) => this.routeKeyEvent_(event, false));
    }
  }

  /** True when the message carries a key event this window should handle. */
  private isAcceptableParentKeyMessage_(event: MessageEvent): boolean {
    // If event.target's class contains "keyboard-priority", ignore it
    if (event.target instanceof Element && event.target.classList.contains('keyboard-priority')) {
      return false;
    }

    if (!event.data || typeof event.data !== 'object') {
      return false;
    }
    if (!event.data.event || typeof event.data.event.key !== 'string') {
      return false;
    }

    return true;
  }

  private onParentKeyMessage_(event: MessageEvent): void {
    if (!this.isAcceptableParentKeyMessage_(event)) {
      return;
    }
    if (event.data.type === 'keydown') {
      this.observeNativeKeyDown_(event.data.event as KeyboardEvent);
      this.routeKeyEvent_(event.data.event as KeyboardEvent, true);
    } else if (event.data.type === 'keyup') {
      this.routeKeyEvent_(event.data.event as KeyboardEvent, false);
    }
  }

  getKeyStates() {
    return Array.from(this.keyStates.entries());
  }

  getKey(key: string) {
    return this.keyStates.get(key);
  }

  private keyUpHandler_(evt: KeyboardEvent) {
    const key = evt.key;
    const code = evt.code;
    const isShiftPressed = this.keyStates.get('Shift') ?? false;
    const isCtrlPressed = this.keyStates.get('Control') ?? false;
    const isAltPressed = evt.altKey;

    this.keyStates.set(key, false);
    this.appModifierOwners_.delete(key);

    if (settingsManager.isDisableKeyboard) {
      return;
    }

    this.preventDefaultForHandledKey_(evt, key);

    EventBus.getInstance().emit(EventBusEvent.KeyUp, key, code, false, isShiftPressed, isCtrlPressed, isAltPressed);

    if (key === 'Shift') {
      this.lowercaseHeldLetters_(code, isShiftPressed, isCtrlPressed, isAltPressed);
    }
  }

  private lowercaseHeldLetters_(code: string, isShiftPressed: boolean, isCtrlPressed: boolean, isAltPressed: boolean): void {
    // Loop through all uppercase letters and change them to lowercase when the shift key is released
    for (let i = 97; i <= 122; i++) {
      const lower = String.fromCharCode(i);
      const upper = lower.toUpperCase();

      if (this.keyStates.get(upper)) {
        this.keyStates.set(upper, false);
        this.keyStates.set(lower, true);
        EventBus.getInstance().emit(EventBusEvent.KeyUp, upper, code, false, isShiftPressed, isCtrlPressed, isAltPressed);
        EventBus.getInstance().emit(EventBusEvent.KeyDown, lower, code, false, isShiftPressed, isCtrlPressed, isAltPressed);
      }
    }
  }

  private preventDefaultForHandledKey_(evt: KeyboardEvent, key: string): void {
    /*
     * Prevent default browser behavior for handled keys
     * Don't prevent default for function keys (F1-F12)
     * when Shift is pressed
     */
    if (!/^f\d{1,2}$/iu.test(key) && !evt.shiftKey) {
      evt.preventDefault?.();
    }
  }

  private keyDownHandler_(evt: KeyboardEvent) {
    const key = evt.key;
    const isRepeat = this.keyStates.get(key) || false;
    const code = evt.code;
    const isShiftPressed = this.keyStates.get('Shift') ?? false;
    const isCtrlPressed = this.keyStates.get('Control') ?? false;
    const isAltPressed = evt.altKey;

    this.keyStates.set(key, true);

    if (settingsManager.isDisableKeyboard) {
      return;
    }

    this.preventDefaultForHandledKey_(evt, key);

    if (['Shift', 'Control', 'Alt', 'Meta'].includes(key)) {
      this.appModifierOwners_.add(key);
    }
    EventBus.getInstance().emit(EventBusEvent.KeyDown, key, code, isRepeat, isShiftPressed, isCtrlPressed, isAltPressed);

    if (key === 'Shift') {
      this.uppercaseHeldLetters_(code, isRepeat, isShiftPressed, isCtrlPressed, isAltPressed);
    }
  }

  private uppercaseHeldLetters_(code: string, isRepeat: boolean, isShiftPressed: boolean, isCtrlPressed: boolean, isAltPressed: boolean): void {
    // Loop through all uppercase letters and change them to lowercase when the shift key is released
    for (let i = 97; i <= 122; i++) {
      const lower = String.fromCharCode(i);
      const upper = lower.toUpperCase();

      if (this.keyStates.get(lower)) {
        this.keyStates.set(lower, false);
        this.keyStates.set(upper, true);
        EventBus.getInstance().emit(EventBusEvent.KeyUp, lower, code, isRepeat, isShiftPressed, isCtrlPressed, isAltPressed);
        EventBus.getInstance().emit(EventBusEvent.KeyDown, upper, code, isRepeat, isShiftPressed, isCtrlPressed, isAltPressed);
      }
    }
  }
}
