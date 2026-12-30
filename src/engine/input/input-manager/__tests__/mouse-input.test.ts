/* eslint-disable dot-notation */
import { CameraType } from '@app/engine/camera/camera-type';
import { PluginRegistry } from '@app/engine/core/plugin-registry';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { EventBus } from '@app/engine/events/event-bus';
import { EventBusEvent } from '@app/engine/events/event-bus-events';
import { InputManager } from '@app/engine/input/input-manager';
import { MouseInput } from '@app/engine/input/input-manager/mouse-input';
import { lineManagerInstance } from '@app/engine/rendering/line-manager';
import { KeepTrack } from '@app/keeptrack';
import { SelectSatManager } from '@app/plugins/select-sat-manager/select-sat-manager';
import { captureSelectionRequests, mockPrimaryFocus } from '@test/environment/selection-requests';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { vi } from 'vitest';

describe('MouseInput handlers', () => {
  let mouse: MouseInput;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const m = () => mouse as any;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let camera: any;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let inputManager: any;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let timeManager: any;
  let selectSat: ReturnType<typeof vi.fn>;
  let setSecondarySat: ReturnType<typeof vi.fn>;
  let keyboard: { getKey: ReturnType<typeof vi.fn> };

  beforeEach(() => {
    setupStandardEnvironment([SelectSatManager]);

    keyboard = { getKey: vi.fn(() => false) };
    mouse = new MouseInput(keyboard as never);

    camera = {
      state: { mouseX: 0, mouseY: 0, isDragging: false, screenDragPoint: [0, 0], camAngleSnappedOnSat: true, reset: vi.fn() },
      cameraType: CameraType.DEFAULT,
      zoomWheel: vi.fn(),
      autoRotate: vi.fn(),
      resetRotation: vi.fn(),
    };
    vi.spyOn(ServiceLocator, 'getMainCamera').mockReturnValue(camera as never);

    inputManager = {
      pickAfterRotation: vi.fn(() => false),
      hidePopUps: vi.fn(),
      openRmbMenu: vi.fn(),
      clearRMBSubMenu: vi.fn(),
      rmbMenuItems: [],
    };
    vi.spyOn(ServiceLocator, 'getInputManager').mockReturnValue(inputManager as never);

    timeManager = {
      gmst: 0,
      calculateSimulationTime: vi.fn(),
      changePropRate: vi.fn(),
      toggleTime: vi.fn(),
      lastPropRate: 0,
      propRate: 1,
    };
    vi.spyOn(ServiceLocator, 'getTimeManager').mockReturnValue(timeManager as never);
    vi.spyOn(ServiceLocator, 'getCatalogManager').mockReturnValue({ getObject: vi.fn(() => ({ isStatic: () => false })) } as never);
    vi.spyOn(ServiceLocator, 'getUiManager').mockReturnValue({
      doSearch: vi.fn(),
      searchManager: { closeSearch: vi.fn() },
      hideSideMenus: vi.fn(),
    } as never);
    vi.spyOn(ServiceLocator, 'getColorSchemeManager').mockReturnValue({ isUseGroupColorScheme: true } as never);
    vi.spyOn(ServiceLocator, 'getSoundManager').mockReturnValue({ play: vi.fn() } as never);

    ({ selectSat, setSecondarySat } = captureSelectionRequests());
    mockPrimaryFocus(0);

    settingsManager.disableNormalEvents = false;
    settingsManager.disableUI = false;
    settingsManager.isFreezePropRateOnDrag = false;

    // closeColorbox() (called by canvasClick_) does a strict getEl('colorbox-div').
    if (!document.getElementById('colorbox-div')) {
      document.body.insertAdjacentHTML('beforeend', '<div id="colorbox-div"></div>');
    }
  });

  afterEach(() => vi.restoreAllMocks());

  describe('canvasWheel_', () => {
    it('forwards a pixel-mode wheel delta to the camera zoom', () => {
      m().canvasWheel_({ deltaY: 120, deltaMode: 0, preventDefault: vi.fn() } as never);

      expect(camera.zoomWheel).toHaveBeenCalledWith(120);
    });

    it('scales a line-mode wheel delta before zooming', () => {
      m().canvasWheel_({ deltaY: 3, deltaMode: 1, preventDefault: vi.fn() } as never);

      expect(camera.zoomWheel).toHaveBeenCalledWith(expect.closeTo(100, 0));
    });

    it('prevents the default page scroll only when normal events are disabled and the UI is on', () => {
      const preventDefault = vi.fn();

      settingsManager.disableNormalEvents = true;
      m().canvasWheel_({ deltaY: 1, deltaMode: 0, preventDefault } as never);
      expect(preventDefault).toHaveBeenCalledTimes(1);

      settingsManager.disableUI = true;
      m().canvasWheel_({ deltaY: 1, deltaMode: 0, preventDefault } as never);
      expect(preventDefault).toHaveBeenCalledTimes(1);
    });

    it('prevents the default inside an embed iframe but not in a plain iframe', () => {
      const preventDefault = vi.fn();
      const selfDescriptor = Object.getOwnPropertyDescriptor(window, 'self') as PropertyDescriptor;

      Object.defineProperty(window, 'self', { value: {}, configurable: true });

      settingsManager.isEmbedMode = false;
      m().canvasWheel_({ deltaY: 1, deltaMode: 0, preventDefault } as never);
      expect(preventDefault).not.toHaveBeenCalled();

      settingsManager.isEmbedMode = true;
      m().canvasWheel_({ deltaY: 1, deltaMode: 0, preventDefault } as never);
      expect(preventDefault).toHaveBeenCalledTimes(1);

      settingsManager.isEmbedMode = false;
      Object.defineProperty(window, 'self', selfDescriptor);
    });

    it('zooms the camera of the pane under the cursor when a viewport manager exists', () => {
      const paneCamera = { zoomWheel: vi.fn() };
      const cameraForInput = vi.fn(() => paneCamera);

      vi.spyOn(MouseInput, 'getCanvasCoords').mockReturnValue({ x: 12, y: 34 } as never);
      vi.spyOn(ServiceLocator, 'getViewportManager').mockReturnValue({ cameraForInput } as never);

      m().canvasWheel_({ deltaY: 7, deltaMode: 0, preventDefault: vi.fn() } as never);

      expect(cameraForInput).toHaveBeenCalledWith(12, 34);
      expect(paneCamera.zoomWheel).toHaveBeenCalledWith(7);
      expect(camera.zoomWheel).not.toHaveBeenCalled();
    });
  });

  describe('canvasClick_', () => {
    it('hides popups on a canvas click', () => {
      m().canvasClick_({ preventDefault: vi.fn() } as never);

      expect(inputManager.hidePopUps).toHaveBeenCalled();
    });
  });

  describe('canvasMouseDown_', () => {
    it('computes a lat/lon for a right-button press on the earth', () => {
      vi.spyOn(InputManager, 'getEarthScreenPoint').mockReturnValue([1, 2, 3] as never);
      const emit = vi.spyOn(EventBus.getInstance(), 'emit');

      m().canvasMouseDown_({ button: 2, preventDefault: vi.fn() } as never);

      expect(mouse.isStartedOnCanvas).toBe(true);
      expect(mouse.latLon).toBeDefined();
      expect(emit).toHaveBeenCalled();
    });

    it('freezes the prop rate on a left-button drag start when enabled', () => {
      settingsManager.isFreezePropRateOnDrag = true;

      m().canvasMouseDown_({ button: 0, preventDefault: vi.fn() } as never);

      expect(timeManager.changePropRate).toHaveBeenCalledWith(0);
    });
  });

  describe('Escape deselects from the bare scene only', () => {
    const press = (target: EventTarget | null = document.body) => m().deselectOnEscape_({ key: 'Escape', defaultPrevented: false, target } as never);

    beforeEach(() => {
      mockPrimaryFocus(5);
      inputManager.isRmbMenuOpen = false;
      // The standard environment replaces the global Element; the handler needs the DOM one.
      vi.stubGlobal('Element', window.Element);
    });

    afterEach(() => {
      vi.unstubAllGlobals();
    });

    it('closes an open search first and keeps the selection', () => {
      const closeSearch = vi.fn();

      vi.spyOn(ServiceLocator, 'getUiManager').mockReturnValue({ searchManager: { isSearchOpen: true, closeSearch } } as never);
      press();
      expect(closeSearch).toHaveBeenCalledWith(true);
      expect(selectSat).not.toHaveBeenCalled();
    });

    it('deselects on the next press once search is closed', () => {
      vi.spyOn(ServiceLocator, 'getUiManager').mockReturnValue({ searchManager: { isSearchOpen: false, closeSearch: vi.fn() } } as never);
      press();
      expect(selectSat).toHaveBeenCalledWith(-1);
    });

    // #482 decision: Escape closes the topmost UI first, then drops only the selected object. The observing sensor stays.
    it('deselecting on Escape never resets the selected sensor', () => {
      const resetSensorSelected = vi.fn();

      vi.spyOn(ServiceLocator, 'getUiManager').mockReturnValue({ searchManager: { isSearchOpen: false, closeSearch: vi.fn() } } as never);
      vi.spyOn(ServiceLocator, 'getSensorManager').mockReturnValue({ resetSensorSelected } as never);
      press();
      expect(selectSat).toHaveBeenCalledWith(-1);
      expect(resetSensorSelected).not.toHaveBeenCalled();
    });

    it('ignores a role=dialog that is display:none but yields to a visible one', () => {
      vi.spyOn(ServiceLocator, 'getUiManager').mockReturnValue({ searchManager: { isSearchOpen: false, closeSearch: vi.fn() } } as never);
      document.body.innerHTML = '<div id="launchpad" role="dialog" style="display:none"></div>';
      press();
      expect(selectSat).toHaveBeenCalledWith(-1);
      selectSat.mockClear();
      const pad = document.getElementById('launchpad')!;

      pad.style.display = 'block';
      // A display:block dialog with no size (closed login / email modals) does not block Escape.
      press();
      expect(selectSat).toHaveBeenCalledWith(-1);
      selectSat.mockClear();
      pad.getBoundingClientRect = () => ({ width: 300, height: 200 }) as DOMRect;
      press();
      expect(selectSat).not.toHaveBeenCalled();
      pad.style.opacity = '0';
      press();
      expect(selectSat).toHaveBeenCalledWith(-1);
      selectSat.mockClear();
      pad.style.opacity = '1';
      pad.setAttribute('inert', '');
      press();
      expect(selectSat).toHaveBeenCalledWith(-1);
      document.body.innerHTML = '';
    });

    it('ignores a dialog box whose overlay is hidden (closed account modals) once an account dialog was opened and dismissed', () => {
      vi.spyOn(ServiceLocator, 'getUiManager').mockReturnValue({ searchManager: { isSearchOpen: false, closeSearch: vi.fn() } } as never);
      document.body.innerHTML = '<div id="modal-login-container" style="display:none"><div id="modal-login" role="dialog" style="display:block"></div></div>';
      const box = document.getElementById('modal-login')!;

      // A browser reports a size for the box only while the overlay is shown; mock a stale size to prove the ancestor check.
      box.getBoundingClientRect = () => ({ width: 400, height: 300 }) as DOMRect;
      (box as unknown as { checkVisibility: () => boolean }).checkVisibility = () => false;
      press();
      expect(selectSat).toHaveBeenCalledWith(-1);
      selectSat.mockClear();
      (box as unknown as { checkVisibility: () => boolean }).checkVisibility = () => true;
      press();
      expect(selectSat).not.toHaveBeenCalled();
      document.body.innerHTML = '';
    });

    it('keeps the selection while a side menu is open, and drops it on the next press', () => {
      vi.spyOn(ServiceLocator, 'getUiManager').mockReturnValue({ searchManager: { isSearchOpen: false, closeSearch: vi.fn() } } as never);
      document.body.innerHTML = '<div id="menu" class="side-menu-parent" style="display:block"></div>';
      press();
      expect(selectSat).not.toHaveBeenCalled();
      document.getElementById('menu')!.setAttribute('inert', '');
      press();
      expect(selectSat).toHaveBeenCalledWith(-1);
      document.body.innerHTML = '';
    });

    it('leaves the selection while the right-click menu is open or a field has focus', () => {
      vi.spyOn(ServiceLocator, 'getUiManager').mockReturnValue({ searchManager: { isSearchOpen: false, closeSearch: vi.fn() } } as never);
      inputManager.isRmbMenuOpen = true;
      press();
      inputManager.isRmbMenuOpen = false;
      press(document.createElement('input'));
      expect(selectSat).not.toHaveBeenCalled();
    });
  });

  describe('right-click menu dismissal', () => {
    it('closes the menu on Escape only while it is open', () => {
      inputManager.isRmbMenuOpen = false;
      m().dismissRmbMenuOnEscape_({ key: 'Escape' } as never);
      expect(inputManager.hidePopUps).not.toHaveBeenCalled();

      inputManager.isRmbMenuOpen = true;
      m().dismissRmbMenuOnEscape_({ key: 'a' } as never);
      expect(inputManager.hidePopUps).not.toHaveBeenCalled();

      m().dismissRmbMenuOnEscape_({ key: 'Escape' } as never);
      expect(inputManager.hidePopUps).toHaveBeenCalledTimes(1);
    });

    it('consumes the left click that dismisses the menu so it does not select or deselect', () => {
      inputManager.isRmbMenuOpen = true;
      mouse.mouseSat = -1;

      m().canvasMouseDown_({ button: 0, preventDefault: vi.fn() } as never);
      m().canvasMouseUp_({ button: 0, preventDefault: vi.fn() } as never);
      expect(inputManager.hidePopUps).toHaveBeenCalled();
      expect(selectSat).not.toHaveBeenCalled();

      // The next click, with the menu closed, selects normally.
      inputManager.isRmbMenuOpen = false;
      m().canvasMouseDown_({ button: 0, preventDefault: vi.fn() } as never);
      m().canvasMouseUp_({ button: 0, preventDefault: vi.fn() } as never);
      expect(selectSat).toHaveBeenCalledTimes(1);
    });
  });

  describe('canvasMouseUp_', () => {
    it('returns early when the gesture did not start on the canvas', () => {
      mouse.isStartedOnCanvas = false;

      m().canvasMouseUp_({ button: 0, preventDefault: vi.fn() } as never);

      expect(selectSat).not.toHaveBeenCalled();
    });

    it('selects the clicked satellite on a stationary left click', () => {
      mouse.isStartedOnCanvas = true;
      m().dragHasMoved = false;
      mouse.mouseSat = 42;
      const urlSpy = vi.spyOn(EventBus.getInstance(), 'emit');

      m().canvasMouseUp_({ button: 0, preventDefault: vi.fn() } as never);

      expect(selectSat).toHaveBeenCalledWith(42);
      expect(urlSpy).toHaveBeenCalledWith(EventBusEvent.urlUpdateRequested, true);
      expect(camera.state.isDragging).toBe(false);
    });

    it('reports where a left click hit nothing, and only then', () => {
      const empty = vi.fn();
      const release = (sat: number, evt: object) => {
        mouse.isStartedOnCanvas = true;
        m().dragHasMoved = false;
        mouse.mouseSat = sat;
        m().canvasMouseUp_({ clientX: 30, clientY: 40, preventDefault: vi.fn(), ...evt } as never);
      };

      vi.spyOn(MouseInput, 'getCanvasCoords').mockReturnValue({ x: 30, y: 40 } as never);
      EventBus.getInstance().on(EventBusEvent.emptySkyClicked, empty);
      release(42, { button: 0 });
      release(-1, { button: 2 });
      expect(empty).not.toHaveBeenCalled();

      release(-1, { button: 0 });
      expect(empty).toHaveBeenCalledWith({ x: 30, y: 40 });
    });

    it('takes a click on a part of a model as a click on its object, not on empty sky', () => {
      const empty = vi.fn();
      const at = vi.spyOn(InputManager, 'getModelIdAt').mockReturnValue(25544);

      vi.spyOn(MouseInput, 'getCanvasCoords').mockReturnValue({ x: 30, y: 40 } as never);
      EventBus.getInstance().on(EventBusEvent.emptySkyClicked, empty);
      for (const button of [0, 2]) {
        mouse.isStartedOnCanvas = true;
        m().dragHasMoved = false;
        mouse.mouseSat = -1;
        m().canvasMouseUp_({ button, clientX: 30, clientY: 40, preventDefault: vi.fn() } as never);
      }

      expect(at).toHaveBeenCalledWith(30, 40);
      expect(selectSat).toHaveBeenCalledWith(25544);
      expect(selectSat).not.toHaveBeenCalledWith(-1);
      expect(empty).not.toHaveBeenCalled();
      expect(inputManager.openRmbMenu.mock.calls[0][0]).toBe(25544);
    });

    it('sets the clicked satellite as secondary on a ctrl + left click', () => {
      keyboard.getKey.mockImplementation((key: string) => key === 'Control');
      mouse.isStartedOnCanvas = true;
      m().dragHasMoved = false;
      mouse.mouseSat = 42;

      m().canvasMouseUp_({ button: 0, preventDefault: vi.fn() } as never);

      expect(setSecondarySat).toHaveBeenCalledWith(42);
      expect(selectSat).not.toHaveBeenCalled();
    });

    it('does not set a secondary on a ctrl + left click over empty space', () => {
      keyboard.getKey.mockImplementation((key: string) => key === 'Control');
      mouse.isStartedOnCanvas = true;
      m().dragHasMoved = false;
      mouse.mouseSat = -1;

      m().canvasMouseUp_({ button: 0, preventDefault: vi.fn() } as never);

      expect(setSecondarySat).not.toHaveBeenCalled();
      expect(selectSat).toHaveBeenCalledWith(-1);
    });

    it('opens the right-click menu on a stationary right click', () => {
      mouse.isStartedOnCanvas = true;
      m().dragHasMoved = false;
      mouse.mouseSat = 7;

      m().canvasMouseUp_({ button: 2, preventDefault: vi.fn() } as never);

      expect(inputManager.openRmbMenu).toHaveBeenCalledWith(7, undefined);
    });

    it('opens the right-click menu at the click point even when no mousemove has fired yet', () => {
      mouse.isStartedOnCanvas = true;
      m().dragHasMoved = false;
      mouse.mouseSat = -1;
      camera.state.mouseX = 0;
      camera.state.mouseY = 0;
      vi.spyOn(MouseInput, 'getCanvasCoords').mockImplementation((evt: MouseEvent) => ({ x: evt.clientX, y: evt.clientY }));

      m().canvasMouseUp_({ button: 2, clientX: 420, clientY: 310, preventDefault: vi.fn() } as never);

      expect(inputManager.openRmbMenu).toHaveBeenCalledWith(-1, { x: 420, y: 310 });
      expect(camera.state.mouseX).toBe(420);
      expect(camera.state.mouseY).toBe(310);
    });
  });

  describe('a drag released off the canvas', () => {
    let canvas: HTMLCanvasElement;
    let menu: HTMLDivElement;
    let rmbMenu: HTMLDivElement;

    beforeEach(() => {
      canvas = document.createElement('canvas');
      menu = document.createElement('div');
      rmbMenu = document.createElement('div');
      document.body.append(canvas, menu, rmbMenu);
      m().bindUiEvents_(canvas, rmbMenu, []);
    });

    afterEach(() => {
      canvas.remove();
      menu.remove();
      rmbMenu.remove();
    });

    it('ends the drag when the button is released over a side menu that stops the event', () => {
      // A side menu covering part of the canvas swallows the release, as the sensor list does.
      menu.addEventListener('mouseup', (e) => e.stopPropagation());
      mouse.isStartedOnCanvas = true;
      m().dragHasMoved = true;
      camera.state.isDragging = true;
      const urlSpy = vi.spyOn(EventBus.getInstance(), 'emit');

      menu.dispatchEvent(new MouseEvent('mouseup', { button: 0, bubbles: true }));

      expect(camera.state.isDragging).toBe(false);
      expect(mouse.isStartedOnCanvas).toBe(false);
      expect(m().dragHasMoved).toBe(false);
      expect(urlSpy).toHaveBeenCalledWith(EventBusEvent.urlUpdateRequested, true);
      // A release off the canvas is not a click on the scene.
      expect(selectSat).not.toHaveBeenCalled();
      expect(inputManager.openRmbMenu).not.toHaveBeenCalled();
    });

    it('leaves a release over a menu alone when the press did not start on the canvas', () => {
      mouse.isStartedOnCanvas = false;
      camera.state.isDragging = true;

      menu.dispatchEvent(new MouseEvent('mouseup', { button: 0, bubbles: true }));

      expect(camera.state.isDragging).toBe(true);
    });

    it('still treats a release on the canvas as one click', () => {
      mouse.isStartedOnCanvas = true;
      m().dragHasMoved = false;
      mouse.mouseSat = 42;
      camera.state.isDragging = true;

      canvas.dispatchEvent(new MouseEvent('mouseup', { button: 0, bubbles: true }));

      expect(selectSat).toHaveBeenCalledTimes(1);
      expect(selectSat).toHaveBeenCalledWith(42);
      expect(camera.state.isDragging).toBe(false);
    });
  });

  describe('getCanvasCoords layout caching', () => {
    it('reads container layout once, not per mouse event, and again after invalidation', () => {
      const container = KeepTrack.getInstance().containerRoot;
      const offsetLeft = vi.fn(() => 5);

      Object.defineProperty(container, 'offsetLeft', { configurable: true, get: offsetLeft });
      MouseInput.invalidateContainerOffset();
      const evt = { clientX: 100, clientY: 50 } as MouseEvent;

      expect(MouseInput.getCanvasCoords(evt).x).toBe(95);
      MouseInput.getCanvasCoords(evt);
      MouseInput.getCanvasCoords(evt);
      expect(offsetLeft).toHaveBeenCalledTimes(1);

      window.dispatchEvent(new Event('resize'));
      MouseInput.getCanvasCoords(evt);
      expect(offsetLeft).toHaveBeenCalledTimes(2);
      delete (container as unknown as Record<string, unknown>).offsetLeft;
      MouseInput.invalidateContainerOffset();
    });
  });

  describe('getCanvasCoords scroll invalidation', () => {
    it('ignores scrolls inside unrelated elements but re-measures after a window or ancestor scroll', () => {
      const container = KeepTrack.getInstance().containerRoot;
      const offsetLeft = vi.fn(() => 5);
      const sideMenu = document.createElement('div');

      document.body.appendChild(sideMenu);
      Object.defineProperty(container, 'offsetLeft', { configurable: true, get: offsetLeft });
      MouseInput.invalidateContainerOffset();
      const evt = { clientX: 100, clientY: 50 } as MouseEvent;

      MouseInput.getCanvasCoords(evt);
      sideMenu.dispatchEvent(new Event('scroll'));
      MouseInput.getCanvasCoords(evt);
      expect(offsetLeft).toHaveBeenCalledTimes(1);

      document.dispatchEvent(new Event('scroll'));
      MouseInput.getCanvasCoords(evt);
      expect(offsetLeft).toHaveBeenCalledTimes(2);

      sideMenu.remove();
      delete (container as unknown as Record<string, unknown>).offsetLeft;
      MouseInput.invalidateContainerOffset();
    });
  });

  describe('canvasMouseMoveFire_', () => {
    it('updates the camera mouse position and flags drag movement', () => {
      camera.state.isDragging = true;
      camera.state.screenDragPoint = [0, 0];

      m().canvasMouseMoveFire_({ clientX: 50, clientY: 60 } as never);

      expect(camera.state.mouseX).toBe(50);
      expect(camera.state.mouseY).toBe(60);
      expect(m().dragHasMoved).toBe(true);
      expect(camera.state.camAngleSnappedOnSat).toBe(false);
    });
  });

  describe('rmbMenuActions_', () => {
    const fire = (id: string) => m().rmbMenuActions_({ target: { id, tagName: 'DIV' } } as never);

    it('does nothing when the UI is disabled', () => {
      settingsManager.disableUI = true;

      fire('clear-lines-rmb');

      expect(ServiceLocator.getSoundManager()!.play).not.toHaveBeenCalled();
    });

    it('always closes the menu (so hover works again) even when the action throws', () => {
      const input = ServiceLocator.getInputManager();

      input.isRmbMenuOpen = true;
      vi.spyOn(lineManagerInstance, 'clear').mockImplementation(() => {
        throw new Error('action failed');
      });

      expect(() => fire('clear-lines-rmb')).toThrow('action failed');
      expect(input.isRmbMenuOpen).toBe(false);
    });

    it('clears lines via the line manager', () => {
      const clearSpy = vi.spyOn(lineManagerInstance, 'clear').mockImplementation(() => undefined);

      fire('clear-lines-rmb');

      expect(clearSpy).toHaveBeenCalled();
    });

    it('toggles time', () => {
      fire('toggle-time-rmb');

      expect(timeManager.toggleTime).toHaveBeenCalled();
    });

    it('routes set-secondary to the plugin layer via the event bus', () => {
      const emit = vi.spyOn(EventBus.getInstance(), 'emit');

      m().clickedSat = 9;

      fire('set-sec-sat-rmb');

      // Handled by EditSat.onContextMenuAction, not by MouseInput directly
      expect(emit).toHaveBeenCalledWith(expect.anything(), 'set-sec-sat-rmb', 9);
    });

    it('clears the screen and deselects both primary and secondary', () => {
      const ui = ServiceLocator.getUiManager();

      fire('clear-screen-rmb');

      expect(ui.doSearch).toHaveBeenCalledWith('');
      expect(selectSat).toHaveBeenCalledWith(-1);
      expect(setSecondarySat).toHaveBeenCalledWith(-1);
    });

    it('emits a bus event for unknown menu items', () => {
      const emit = vi.spyOn(EventBus.getInstance(), 'emit');

      fire('some-plugin-rmb');

      expect(emit).toHaveBeenCalledWith(expect.anything(), 'some-plugin-rmb', expect.anything());
    });
  });
});
