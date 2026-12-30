import { SoundNames } from '@app/engine/audio/sounds';
import { CameraType } from '@app/engine/camera/camera-type';
import { CameraState } from '@app/engine/camera/state/camera-state';
import { settingsManager } from '@app/engine/core/engine-settings';
import { FeatureProviders } from '@app/engine/core/feature-providers';
import { FocusTarget } from '@app/engine/core/focus-target';
import { GetSatType } from '@app/engine/core/interfaces';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { EventBus } from '@app/engine/events/event-bus';
import { EventBusEvent } from '@app/engine/events/event-bus-events';
import { t7e } from '@app/engine/locales/keys';
import { lineManagerInstance } from '@app/engine/rendering/line-manager';
import { getContainerRoot } from '@engine/core/host';
import { eci2lla, Kilometers } from '@ootk/src/main';
import { userActionGate } from '../../core/user-action-gate';
import { isContextMenuGroupMember } from '../../plugins/components/context-menu/context-menu-groups';
import { closeColorbox } from '../../utils/colorbox';
import { errorManagerInstance } from '../../utils/errorManager';
import { getEl } from '../../utils/get-el';
import { InputManager, LatLon } from '../input-manager';
import { KeyboardInput } from './keyboard-input';
import { isNativeKeyboardTarget } from './keyboard-native-target';
import { SideMenuKeys } from './side-menu-keys';

export class MouseInput {
  private dragHasMoved = false;
  /** True when the current left press only dismissed the right-click menu, so its release must not select or deselect. */
  private isClickConsumed_ = false;
  private readonly keyboard_: KeyboardInput;
  private readonly sideMenuKeys_ = new SideMenuKeys(() => MouseInput.isMouseTaken_() || ServiceLocator.getInputManager().isRmbMenuOpen || MouseInput.hasVisibleOverlay_());
  private mouseTimeout = -1;

  init(canvasDOM: HTMLCanvasElement) {
    const rightBtnMenuDOM = getEl('right-btn-menu')!;
    const satHoverBoxDOM = getEl('sat-hoverbox');
    const resetCameraDOM = getEl('reset-camera-rmb');
    const clearScreenDOM = getEl('clear-screen-rmb');
    const clearLinesDOM = getEl('clear-lines-rmb');
    const toggleTimeDOM = getEl('toggle-time-rmb');

    this.bindWheelZoomBlockers_();

    if (settingsManager.disableWindowScroll || settingsManager.disableNormalEvents) {
      /*
       * window.addEventListener(
       *   'scroll',
       *   function () {
       *     window.scrollTo(0, 0);
       *     return false;
       *   },
       *   { passive: false }
       * );
       */
    }

    this.mouseMoveTimeout = -1;
    this.bindCanvasPointerPresence_(canvasDOM);

    if (!settingsManager.disableUI) {
      this.bindUiEvents_(canvasDOM, rightBtnMenuDOM, [toggleTimeDOM, resetCameraDOM, clearScreenDOM, clearLinesDOM]);
    }

    if (!settingsManager.disableCameraControls) {
      this.bindCameraMouseDown_();
      this.bindCameraMouseUp_();
    }

    if (settingsManager.disableUI) {
      this.bindHoverBoxHideOnWheel_(canvasDOM, satHoverBoxDOM);
    }

    this.bindPopUpDismissClicks_();
  }

  private bindHoverBoxHideOnWheel_(canvasDOM: HTMLCanvasElement, satHoverBoxDOM: HTMLElement | null): void {
    canvasDOM.addEventListener('wheel', () => {
      if (satHoverBoxDOM) {
        satHoverBoxDOM.style.display = 'none';
      }
    });
  }

  private bindPopUpDismissClicks_(): void {
    getEl('nav-wrapper', true)?.addEventListener('click', () => {
      ServiceLocator.getInputManager().hidePopUps();
    });
    getEl('nav-footer', true)?.addEventListener('click', () => {
      ServiceLocator.getInputManager().hidePopUps();
    });
    getEl('ui-wrapper', true)?.addEventListener('click', () => {
      ServiceLocator.getInputManager().hidePopUps();
    });
  }

  private bindWheelZoomBlockers_(): void {
    if (settingsManager.disableZoomControls || settingsManager.disableNormalEvents) {
      const stopWheelZoom = (event: Event) => {
        if (this.keyboard_.getKey('Control')) {
          event.preventDefault();
        }
      };

      getContainerRoot().addEventListener('mousewheel', stopWheelZoom, { passive: false });
      getContainerRoot().addEventListener('DOMMouseScroll', stopWheelZoom, { passive: false });
    }
  }

  private bindCanvasPointerPresence_(canvasDOM: HTMLCanvasElement): void {
    canvasDOM.addEventListener('mouseleave', () => {
      ServiceLocator.getInputManager().isPointerOverCanvas = false;
      ServiceLocator.getHoverManager()?.clearHover();
    });
    canvasDOM.addEventListener('mouseenter', () => {
      ServiceLocator.getInputManager().isPointerOverCanvas = true;
    });
    canvasDOM.addEventListener('mousemove', (e) => {
      ServiceLocator.getInputManager().isPointerOverCanvas = !MouseInput.isMouseTaken_();
      this.canvasMouseMove_(e);
      settingsManager.lastInteractionTime = Date.now();
    });
  }

  private bindUiEvents_(canvasDOM: HTMLCanvasElement, rightBtnMenuDOM: HTMLElement, extraRmbTargets: (HTMLElement | null)[]): void {
    canvasDOM.addEventListener('wheel', (evt: WheelEvent) => {
      this.canvasWheel_(evt);
      settingsManager.lastInteractionTime = Date.now();
    });

    if (!settingsManager.isMobileModeEnabled) {
      canvasDOM.addEventListener('click', (e: MouseEvent) => {
        this.canvasClick_(e);
      });
      canvasDOM.addEventListener('mousedown', (e: MouseEvent) => {
        this.canvasMouseDown_(e);
      });
      canvasDOM.addEventListener('mouseup', (e: MouseEvent) => {
        this.canvasMouseUp_(e);
      });
      // A drag that leaves the canvas and is released over a side menu never reaches the canvas
      // mouseup, which left the camera dragging (and turning) until the next press on the canvas.
      // Capture phase, because menus may stop the event before it bubbles to the window.
      window.addEventListener(
        'mouseup',
        (e: MouseEvent) => {
          if (e.target !== canvasDOM) {
            this.releaseOffCanvas_();
          }
        },
        true
      );
    }

    // Escape dismisses the right-click menu
    window.addEventListener('keydown', (e: KeyboardEvent) => this.dismissRmbMenuOnEscape_(e));

    // One Escape rule: the first press closes whatever is open (search, right-click menu,
    // drawer, dialog, side menu); the next press, from the bare scene, deselects the object.
    // Capture phase so the state is read before the other Escape handlers close things.
    window.addEventListener('keydown', (e: KeyboardEvent) => this.deselectOnEscape_(e), true);
    window.addEventListener('keydown', (e: KeyboardEvent) => this.sideMenuKeys_.finishEscape(e));
    window.addEventListener('keydown', (e: KeyboardEvent) => this.sideMenuKeys_.enterOnTab(e), true);

    this.bindRmbClickTargets_(extraRmbTargets);
    this.bindRmbMenuHover_(canvasDOM, rightBtnMenuDOM);
  }

  private bindRmbClickTargets_(extraRmbTargets: (HTMLElement | null)[]): void {
    // Create Event Listeners for Right Menu Buttons.
    // Single-action items (no submenu) are clicked directly on their L1 element.
    // A group's own submenu gets no listener: its members already have one, and a click
    // bubbling to the group as well would fire the action twice.
    const rmbClickTargets = ServiceLocator.getInputManager()
      .rmbMenuItems.filter((item) => !item.isGroup)
      .map(({ elementIdL1, elementIdL2 }) => (elementIdL2 ? getEl(elementIdL2, true) : getEl(elementIdL1, true)))
      .concat(extraRmbTargets);

    // A built-in moved into a group is also a registered item; listen once per element.
    Array.from(new Set(rmbClickTargets)).forEach((el) => {
      el?.addEventListener('click', (e: MouseEvent) => {
        // If the element is hiddeen ignore the click
        if (el.style.display === 'none') {
          return;
        }
        this.rmbMenuActions_(e);
      });
    });
  }

  private bindRmbMenuHover_(canvasDOM: HTMLCanvasElement, rightBtnMenuDOM: HTMLElement): void {
    ServiceLocator.getInputManager().rmbMenuItems.forEach((item) => {
      // Group members sit inside their group's submenu, which opens from the group's entry.
      if (isContextMenuGroupMember(item)) {
        return;
      }
      const { elementIdL1, elementIdL2 } = item;
      const el1 = getEl(elementIdL1, true);
      const el2 = elementIdL2 ? getEl(elementIdL2, true) : null;

      if (!el1 || (elementIdL2 && !el2)) {
        errorManagerInstance.warn(t7e('errorMsgs.rmbMenuMissingElements').replace('{ids}', `${elementIdL1}, ${elementIdL2}`));

        return;
      }

      el1.addEventListener('mouseenter', () => {
        ServiceLocator.getInputManager().clearRMBSubMenu();
        if (el2) {
          InputManager.showDropdownSubMenu(rightBtnMenuDOM, el2, canvasDOM, el1);
        }
      });
      el2?.addEventListener('mouseleave', () => {
        el2.style.display = 'none';
      });
    });
  }

  private bindCameraMouseDown_(): void {
    window.addEventListener('mousedown', (evt) => {
      const cameraState = (ServiceLocator.getViewportManager()?.getInputCamera() ?? ServiceLocator.getMainCamera()).state;

      /*
       * Camera Manager Events
       * Middle Mouse Button MMB
       */
      if (evt.button === 1) {
        this.startLocalRotate_(cameraState, evt);
      }

      // Right Mouse Button RMB
      if (evt.button === 2 && (this.keyboard_.getKey('Shift') || this.keyboard_.getKey('Control'))) {
        this.startPan_(cameraState);
      }
    });
  }

  private startLocalRotate_(cameraState: CameraState, evt: MouseEvent): void {
    cameraState.localRotateStartPosition = cameraState.localRotateCurrent;
    if (this.keyboard_.getKey('Shift')) {
      cameraState.isLocalRotateRoll = true;
      cameraState.isLocalRotateYaw = false;
    } else {
      cameraState.isLocalRotateRoll = false;
      cameraState.isLocalRotateYaw = true;
    }

    evt.preventDefault();
  }

  private startPan_(cameraState: CameraState): void {
    cameraState.panStartPosition = cameraState.panCurrent;
    if (this.keyboard_.getKey('Shift')) {
      cameraState.isScreenPan = false;
      cameraState.isWorldPan = true;
    } else {
      cameraState.isScreenPan = true;
      cameraState.isWorldPan = false;
    }
  }

  private bindCameraMouseUp_(): void {
    window.addEventListener('mouseup', (evt: MouseEvent) => {
      const cameraState = (ServiceLocator.getViewportManager()?.getInputCamera() ?? ServiceLocator.getMainCamera()).state;

      // Camera Manager Events
      if (evt.button === 1) {
        cameraState.isLocalRotateRoll = false;
        cameraState.isLocalRotateYaw = false;
      }
      if (evt.button === 2) {
        cameraState.isScreenPan = false;
        cameraState.isWorldPan = false;
      }
    });
  }

  clickedSat = 0;
  dragPosition = [<Kilometers>0, <Kilometers>0, <Kilometers>0];
  isMouseMoving = false;
  isStartedOnCanvas = false;
  latLon: LatLon;
  mouseMoveTimeout = -1;
  mouseSat = -1;
  touchSat: number;

  constructor(keyboard: KeyboardInput) {
    this.keyboard_ = keyboard;
  }

  /** Near the ground of a planet or moon the mouse looks around, and there is no pointer that could hover or click. */
  private static isMouseTaken_(): boolean {
    return ServiceLocator.getMainCamera()?.walk?.hasMouse ?? false;
  }

  private canvasMouseMove_(evt: MouseEvent): void {
    if (MouseInput.isMouseTaken_()) {
      return;
    }
    if (this.mouseMoveTimeout === -1) {
      this.mouseMoveTimeout = requestAnimationFrame(() => {
        this.canvasMouseMoveFire_(evt);
      });
    }
  }

  /** Canvas-relative cursor coordinates (y from top) for a mouse event. */
  static getCanvasCoords(evt: MouseEvent): { x: number; y: number } {
    const offset = MouseInput.getContainerOffset_();

    return { x: evt.clientX - offset.x, y: evt.clientY - offset.y };
  }

  private static containerOffset_: { x: number; y: number } | null = null;
  private static containerOffsetRoot_: HTMLElement | null = null;
  private static containerOffsetResizeObserver_: ResizeObserver | null = null;
  private static isContainerOffsetListening_ = false;

  /** Drops the cached container offset; the next mouse event measures it again. */
  static invalidateContainerOffset(): void {
    MouseInput.containerOffset_ = null;
  }

  /**
   * Container offset used for canvas coords. Reading scroll/offset properties forces a layout when the
   * DOM was written earlier in the frame (hover card), so it is measured once and invalidated on
   * window resize, scroll, and container resize instead of on every mousemove.
   */
  private static getContainerOffset_(): { x: number; y: number } {
    const container = getContainerRoot();

    if (MouseInput.containerOffset_ && MouseInput.containerOffsetRoot_ === container) {
      return MouseInput.containerOffset_;
    }

    if (!MouseInput.isContainerOffsetListening_ && typeof window !== 'undefined') {
      MouseInput.isContainerOffsetListening_ = true;
      window.addEventListener('resize', MouseInput.invalidateContainerOffset);
      // Capture so scrolls of the container itself (which do not bubble) are seen too.
      window.addEventListener('scroll', MouseInput.onScrollInvalidate_, true);
    }
    if (MouseInput.containerOffsetRoot_ !== container) {
      MouseInput.containerOffsetResizeObserver_?.disconnect();
      MouseInput.containerOffsetRoot_ = container;
      if (container && typeof ResizeObserver !== 'undefined') {
        // Observer callbacks run after layout, so measuring here is free and keeps mousemove read-free.
        MouseInput.containerOffsetResizeObserver_ = new ResizeObserver(() => MouseInput.measureContainerOffset_());
        MouseInput.containerOffsetResizeObserver_.observe(container);
      }
    }

    return MouseInput.measureContainerOffset_();
  }

  private static measureContainerOffset_(): { x: number; y: number } {
    const container = MouseInput.containerOffsetRoot_ ?? getContainerRoot();

    MouseInput.containerOffset_ = {
      x: container.scrollLeft - window.scrollX + container.offsetLeft,
      y: container.scrollTop - window.scrollY + container.offsetTop,
    };

    return MouseInput.containerOffset_;
  }

  /** Scrolls inside side menus, lists, etc. cannot move the container; only window/ancestor scrolls matter. */
  private static readonly onScrollInvalidate_ = (evt: Event): void => {
    const target = evt.target;
    const container = MouseInput.containerOffsetRoot_;

    if (target === document || target === window || target === container || (target instanceof Node && container && target.contains(container))) {
      MouseInput.invalidateContainerOffset();
    }
  };

  /** Canvas coords for an event, or null when the event carries no usable client position. */
  private static getEventCanvasCoords_(evt: MouseEvent): { x: number; y: number } | null {
    if (typeof evt.clientX !== 'number' || typeof evt.clientY !== 'number' || Number.isNaN(evt.clientX) || Number.isNaN(evt.clientY)) {
      return null;
    }

    return MouseInput.getCanvasCoords(evt);
  }

  /**
   * Writes the event position into the camera's mouse state. mousemove is throttled through
   * requestAnimationFrame, so a press that arrives in the same frame as the move (or with no
   * move at all since load, e.g. the very first right-click of a session) would otherwise see
   * the stale initial mouseX/mouseY of 0,0. Button events always carry a fresh position.
   */
  private static syncPointerToCamera_(evt: MouseEvent, camera: { state: { mouseX: number; mouseY: number } }): void {
    const coords = MouseInput.getEventCanvasCoords_(evt);

    if (coords) {
      camera.state.mouseX = coords.x;
      camera.state.mouseY = coords.y;
    }
  }

  private canvasMouseMoveFire_(evt: MouseEvent) {
    const { x, y } = MouseInput.getCanvasCoords(evt);

    // Route to the pane under the cursor (or the pane that captured the drag)
    const camera = ServiceLocator.getViewportManager()?.cameraForInput(x, y) ?? ServiceLocator.getMainCamera();
    const state = camera.state;

    state.mouseX = x;
    state.mouseY = y;

    // Check for drag movement
    if (state.isDragging && (state.screenDragPoint[0] !== state.mouseX || state.screenDragPoint[1] !== state.mouseY)) {
      this.dragHasMoved = true;
      state.camAngleSnappedOnSat = false;
    }

    this.isMouseMoving = true;

    // Reset mouse moving state
    clearTimeout(this.mouseTimeout);
    this.mouseTimeout = window.setTimeout(() => {
      this.isMouseMoving = false;
    }, 150);

    // Clear RAF instead of setTimeout
    cancelAnimationFrame(this.mouseMoveTimeout);
    this.mouseMoveTimeout = -1;
  }

  private dismissRmbMenuOnEscape_(evt: KeyboardEvent): void {
    const inputManager = ServiceLocator.getInputManager();

    if (evt.key === 'Escape' && inputManager.isRmbMenuOpen) {
      inputManager.hidePopUps();
    }
  }

  /**
   * Escape on the bare scene deselects the selected object (closing the info box).
   * Anything else that Escape closes takes the press instead, so one Escape never
   * closes search and drops the selection in the same keystroke. Decision (#482): Escape drops only the selected
   * object; the observing sensor stays until Reset Sensor.
   */
  private deselectOnEscape_(evt: KeyboardEvent): void {
    // Escape gives the mouse back first.
    if (evt.key !== 'Escape' || evt.defaultPrevented || MouseInput.isMouseTaken_()) {
      return;
    }

    const uiManager = ServiceLocator.getUiManager();
    const searchManager = uiManager?.searchManager;

    if (searchManager?.isSearchOpen) {
      // Search owns this press even when its input is not focused.
      searchManager.closeSearch(true);

      return;
    }

    if (ServiceLocator.getInputManager().isRmbMenuOpen) {
      return;
    }

    if (this.sideMenuKeys_.claimEscape(evt)) {
      return;
    }

    this.deselectOnBareScene_(evt);
  }

  private deselectOnBareScene_(evt: KeyboardEvent): void {
    const target = evt.target instanceof Element ? evt.target : null;

    // Typing fields, dialogs and the open drawer keep their own Escape.
    if (isNativeKeyboardTarget(target) || MouseInput.hasVisibleOverlay_()) {
      return;
    }

    if (FocusTarget.getInstance().primaryId !== -1 && userActionGate.allowSelection(-1)) {
      FocusTarget.getInstance().requestSelect(-1);
    }
  }

  /** True when the open drawer, an open dialog or a really visible role=dialog is on screen. */
  private static hasVisibleOverlay_(): boolean {
    if (document.querySelector('.plugin-drawer.open, dialog[open]')) {
      return true;
    }

    return Array.from(document.querySelectorAll('[role="dialog"]:not([hidden])')).some((el) => {
      // A closed modal keeps its role=dialog box inside a display:none overlay; the box's own style still says block.
      if (typeof el.checkVisibility === 'function' && !el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) {
        return false;
      }
      const style = window.getComputedStyle(el);

      if (style.display === 'none' || style.visibility === 'hidden' || Number.parseFloat(style.opacity) === 0 || el.hasAttribute('inert')) {
        return false;
      }
      // Zero-size leftovers (closed login / email modals keep display:block) are not on screen.
      const rect = el.getBoundingClientRect();

      return rect.width > 0 && rect.height > 0;
    });
  }

  private canvasClick_(evt: MouseEvent) {
    if (settingsManager.disableNormalEvents) {
      evt.preventDefault();
    }
    ServiceLocator.getInputManager().hidePopUps();
    closeColorbox();
  }

  private canvasMouseDown_(evt: MouseEvent) {
    if (settingsManager.disableNormalEvents) {
      evt.preventDefault();
    }
    if (MouseInput.isMouseTaken_()) {
      return;
    }
    const timeManagerInstance = ServiceLocator.getTimeManager();

    this.isStartedOnCanvas = true;

    // Capture the pane under the cursor so the whole drag routes to it
    const coords = MouseInput.getCanvasCoords(evt);

    ServiceLocator.getViewportManager()?.beginInputCapture(coords.x, coords.y);
    const camera = ServiceLocator.getViewportManager()?.getInputCamera() ?? ServiceLocator.getMainCamera();

    MouseInput.syncPointerToCamera_(evt, camera);

    if (evt.button === 2) {
      this.dragPosition = InputManager.getEarthScreenPoint(camera.state.mouseX, camera.state.mouseY, camera);

      const gmst = ServiceLocator.getTimeManager().gmst;

      this.latLon = eci2lla({ x: this.dragPosition[0], y: this.dragPosition[1], z: this.dragPosition[2] }, gmst);
    }

    if (evt.button === 0) {
      if (settingsManager.isFreezePropRateOnDrag) {
        timeManagerInstance.calculateSimulationTime();
        timeManagerInstance.lastPropRate = timeManagerInstance.propRate * 1;
        timeManagerInstance.changePropRate(0);
      }
    }

    const inputManager = ServiceLocator.getInputManager();

    // A left press while the right-click menu is open only dismisses the menu
    this.isClickConsumed_ = evt.button === 0 && inputManager.isRmbMenuOpen === true;
    if (evt.button === 0 && this.mouseSat === -1 && camera.walk?.isOn && !this.isClickConsumed_) {
      camera.walk.takeMouse(evt.currentTarget as HTMLCanvasElement);
      this.isClickConsumed_ = true;
      ServiceLocator.getHoverManager()?.clearHover();
    }
    inputManager.hidePopUps();

    EventBus.getInstance().emit(EventBusEvent.canvasMouseDown, evt);
  }

  private canvasMouseUp_(evt: MouseEvent) {
    if (settingsManager.disableNormalEvents) {
      evt.preventDefault();
    }
    const timeManagerInstance = ServiceLocator.getTimeManager();

    if (!this.isStartedOnCanvas) {
      return;
    }
    this.isStartedOnCanvas = false;

    const isClickConsumed = this.isClickConsumed_;

    this.isClickConsumed_ = false;

    if (!this.dragHasMoved && !isClickConsumed) {
      this.handleClickRelease_(evt);
    }

    EventBus.getInstance().emit(EventBusEvent.urlUpdateRequested, true);

    this.endDragRelease_(timeManagerInstance);
  }

  /** Ends a press that began on the canvas but was released elsewhere: the drag stops, and it is not a click. */
  private releaseOffCanvas_(): void {
    if (!this.isStartedOnCanvas) {
      return;
    }
    this.isStartedOnCanvas = false;
    this.isClickConsumed_ = false;

    EventBus.getInstance().emit(EventBusEvent.urlUpdateRequested, true);

    this.endDragRelease_(ServiceLocator.getTimeManager());
  }

  private endDragRelease_(timeManagerInstance: ReturnType<typeof ServiceLocator.getTimeManager>): void {
    // Force the search bar to get repainted because it gets overwritten a lot
    this.dragHasMoved = false;
    const viewportManager = ServiceLocator.getViewportManager();
    const releasedCamera = viewportManager?.getInputCamera() ?? ServiceLocator.getMainCamera();

    releasedCamera.state.isDragging = false;
    viewportManager?.endInputCapture();

    if (settingsManager.isFreezePropRateOnDrag) {
      timeManagerInstance.calculateSimulationTime();
      timeManagerInstance.changePropRate(timeManagerInstance.lastPropRate);
    }

    if (!settingsManager.disableUI) {
      releasedCamera.autoRotate(false);
    }
  }

  private handleClickRelease_(evt: MouseEvent): void {
    const input = ServiceLocator.getInputManager();
    const coords = MouseInput.getEventCanvasCoords_(evt);

    if (coords && input.pickAfterRotation(coords.x, coords.y, (id) => this.finishClickRelease_(evt, id))) {
      return;
    }
    this.finishClickRelease_(evt, this.mouseSat);
  }

  private finishClickRelease_(evt: MouseEvent, id: number): void {
    const coords = id === -1 ? MouseInput.getEventCanvasCoords_(evt) : null;

    this.clickedSat = coords ? InputManager.getModelIdAt(coords.x, coords.y) : id;
    if (evt.button === 0) {
      this.handleLeftClickRelease_(evt);
    }
    if (evt.button === 2) {
      this.handleRightClickRelease_(evt);
    }
  }

  private handleLeftClickRelease_(evt: MouseEvent): void {
    const catalogManagerInstance = ServiceLocator.getCatalogManager();
    const inputCamera = ServiceLocator.getViewportManager()?.getInputCamera() ?? ServiceLocator.getMainCamera();
    // Ctrl + Left Click assigns the clicked object as the secondary (reference)
    // object - a fast alternative to the right-click "Set Secondary Object" menu.
    if (this.keyboard_.getKey('Control') && this.clickedSat !== -1) {
      FocusTarget.getInstance().requestSecondary(this.clickedSat);
    } else if (inputCamera.cameraType === CameraType.SATELLITE_FIRST_PERSON) {
      this.selectClickedSatInFirstPerson_(catalogManagerInstance);
    } else if (userActionGate.allowSelection(this.clickedSat)) {
      FocusTarget.getInstance().requestSelect(this.clickedSat);
      const coords = this.clickedSat === -1 ? MouseInput.getEventCanvasCoords_(evt) : null;

      if (coords) {
        EventBus.getInstance().emit(EventBusEvent.emptySkyClicked, { x: coords.x, y: coords.y });
      }
    }
  }

  private selectClickedSatInFirstPerson_(catalogManagerInstance: ReturnType<typeof ServiceLocator.getCatalogManager>): void {
    // Left Mouse Button Clicked
    if (this.clickedSat !== -1 && !catalogManagerInstance.getObject(this.clickedSat, GetSatType.EXTRA_ONLY)?.isStatic()) {
      if (userActionGate.allowSelection(this.clickedSat)) {
        FocusTarget.getInstance().requestSelect(this.clickedSat);
      }
    }
  }

  private handleRightClickRelease_(evt: MouseEvent): void {
    // Right Mouse Button Clicked
    if (!this.keyboard_.getKey('Control') && !this.keyboard_.getKey('Shift')) {
      const rmbCamera = ServiceLocator.getViewportManager()?.getInputCamera() ?? ServiceLocator.getMainCamera();

      MouseInput.syncPointerToCamera_(evt, rmbCamera);
      ServiceLocator.getInputManager().openRmbMenu(this.clickedSat, MouseInput.getEventCanvasCoords_(evt) ?? undefined);
    }
  }

  private canvasWheel_(evt: WheelEvent): void {
    if (!settingsManager.disableUI && settingsManager.disableNormalEvents) {
      evt.preventDefault();
    }

    // Safer way to check if running inside an iframe
    const isInIframe = window.self !== window.top;

    if (isInIframe) {
      if (settingsManager.isEmbedMode) {
        evt.preventDefault();
      }
    }

    let delta = evt.deltaY;

    if (evt.deltaMode === 1) {
      delta *= 33.3333333;
    }

    // Route the zoom to the pane under the cursor
    const coords = MouseInput.getCanvasCoords(evt);
    const camera = ServiceLocator.getViewportManager()?.cameraForInput(coords.x, coords.y) ?? ServiceLocator.getMainCamera();

    camera.zoomWheel(delta);
  }

  private rmbMenuActions_(e: MouseEvent) {
    // No Right Click Without UI
    if (settingsManager.disableUI) {
      return;
    }
    const timeManagerInstance = ServiceLocator.getTimeManager();
    const uiManagerInstance = ServiceLocator.getUiManager();
    const colorSchemeManagerInstance = ServiceLocator.getColorSchemeManager();

    const target = <HTMLElement>e.target;
    let targetId = target.id;

    if (target.tagName === 'A') {
      targetId = (<HTMLElement>target.parentNode).id;
    }
    if (target.tagName === 'UL') {
      targetId = (<HTMLElement>target.firstChild).id;
    }

    // The menu must always close: a throwing action otherwise left isRmbMenuOpen true, and hover is a no-op while it is set.
    try {
      this.runRmbMenuAction_(targetId, timeManagerInstance, uiManagerInstance, colorSchemeManagerInstance);
    } finally {
      ServiceLocator.getSoundManager()?.play(SoundNames.CLICK);

      const rightButtonMenuElement = getEl('right-btn-menu');

      if (rightButtonMenuElement) {
        rightButtonMenuElement.style.display = 'none';
      }
      ServiceLocator.getInputManager().clearRMBSubMenu();
      ServiceLocator.getInputManager().isRmbMenuOpen = false;
    }
  }

  private runRmbMenuAction_(
    targetId: string,
    timeManagerInstance: ReturnType<typeof ServiceLocator.getTimeManager>,
    uiManagerInstance: ReturnType<typeof ServiceLocator.getUiManager>,
    colorSchemeManagerInstance: ReturnType<typeof ServiceLocator.getColorSchemeManager>
  ): void {
    switch (targetId) {
      case 'reset-camera-rmb':
        if (FocusTarget.getInstance().primaryId !== -1) {
          ServiceLocator.getMainCamera().resetRotation();
        } else {
          ServiceLocator.getMainCamera().state.reset();
        }
        break;
      case 'clear-lines-rmb':
        lineManagerInstance.clear();
        break;
      case 'toggle-time-rmb':
        timeManagerInstance.toggleTime();
        break;
      case 'clear-screen-rmb':
        this.clearScreen_(uiManagerInstance, colorSchemeManagerInstance);
        break;
      default:
        EventBus.getInstance().emit(EventBusEvent.rmbMenuActions, targetId, this.clickedSat);
        break;
    }
  }

  private clearScreen_(
    uiManagerInstance: ReturnType<typeof ServiceLocator.getUiManager>,
    colorSchemeManagerInstance: ReturnType<typeof ServiceLocator.getColorSchemeManager>
  ): void {
    FeatureProviders.timeReplay?.stop();
    uiManagerInstance.doSearch('');
    uiManagerInstance.searchManager.closeSearch();
    uiManagerInstance.hideSideMenus();

    // Revert any group color scheme back to a non group scheme
    colorSchemeManagerInstance.isUseGroupColorScheme = false;

    // Clear Screen is a full reset, so drop the secondary (reference) object too -
    // deselecting only the primary left the secondary object and its orbit on screen.
    FocusTarget.getInstance().requestSecondary(-1);
    if (userActionGate.allowSelection(-1)) {
      FocusTarget.getInstance().requestSelect(-1);
    }
  }
}
