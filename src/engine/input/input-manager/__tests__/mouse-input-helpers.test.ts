/* eslint-disable dot-notation */
import { PluginRegistry } from '@app/engine/core/plugin-registry';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { EventBus } from '@app/engine/events/event-bus';
import { EventBusEvent } from '@app/engine/events/event-bus-events';
import { MouseInput } from '@app/engine/input/input-manager/mouse-input';
import { lineManagerInstance } from '@app/engine/rendering/line-manager';
import { SelectSatManager } from '@app/plugins/select-sat-manager/select-sat-manager';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { vi } from 'vitest';

/* Direct tests for the bind and click helpers split out of MouseInput.init, canvasMouseUp_ and rmbMenuActions_. */
describe('MouseInput extracted helpers', () => {
  let mouse: MouseInput;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const m = () => mouse as any;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let cameraState: any;
  let keyboard: { getKey: ReturnType<typeof vi.fn> };
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let inputManager: any;

  beforeEach(() => {
    setupStandardEnvironment([SelectSatManager]);
    keyboard = { getKey: vi.fn(() => false) };
    mouse = new MouseInput(keyboard as never);
    cameraState = { panCurrent: { x: 1 }, localRotateCurrent: { yaw: 2 } };
    const camera = { state: cameraState, resetRotation: vi.fn() };

    vi.spyOn(ServiceLocator, 'getMainCamera').mockReturnValue(camera as never);
    vi.spyOn(ServiceLocator, 'getViewportManager').mockReturnValue({ getInputCamera: () => camera } as never);
    inputManager = { rmbMenuItems: [], clearRMBSubMenu: vi.fn(), hidePopUps: vi.fn() };
    vi.spyOn(ServiceLocator, 'getInputManager').mockReturnValue(inputManager as never);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    document.getElementById('j3-mouse')?.remove();
  });

  /** Capture the window listener a bind helper registers, so each test fires only its own. */
  const captureWindowListener = (type: string, bind: () => void) => {
    let handler: ((e: MouseEvent) => void) | undefined;
    const spy = vi.spyOn(window, 'addEventListener').mockImplementation(((t: string, h: (e: MouseEvent) => void) => {
      if (t === type) {
        handler = h;
      }
    }) as never);

    bind();
    spy.mockRestore();

    return handler!;
  };

  describe('init', () => {
    const helpers = [
      'bindWheelZoomBlockers_',
      'bindCanvasPointerPresence_',
      'bindUiEvents_',
      'bindCameraMouseDown_',
      'bindCameraMouseUp_',
      'bindHoverBoxHideOnWheel_',
      'bindPopUpDismissClicks_',
    ];

    const stubAll = () => Object.fromEntries(helpers.map((h) => [h, vi.spyOn(m(), h).mockImplementation(() => undefined)]));

    afterEach(() => {
      settingsManager.disableUI = false;
      settingsManager.disableCameraControls = false;
    });

    it('binds everything in the default configuration', () => {
      settingsManager.disableUI = false;
      settingsManager.disableCameraControls = false;
      const spies = stubAll();

      mouse.init(document.createElement('canvas'));

      for (const h of helpers.filter((x) => x !== 'bindHoverBoxHideOnWheel_')) {
        expect(spies[h]).toHaveBeenCalledTimes(1);
      }
      expect(spies.bindHoverBoxHideOnWheel_).not.toHaveBeenCalled();
      expect(m().mouseMoveTimeout).toBe(-1);
    });

    it('skips the UI and camera bindings when disabled and hides the hover box on wheel', () => {
      settingsManager.disableUI = true;
      settingsManager.disableCameraControls = true;
      const spies = stubAll();

      mouse.init(document.createElement('canvas'));

      expect(spies.bindUiEvents_).not.toHaveBeenCalled();
      expect(spies.bindCameraMouseDown_).not.toHaveBeenCalled();
      expect(spies.bindCameraMouseUp_).not.toHaveBeenCalled();
      expect(spies.bindHoverBoxHideOnWheel_).toHaveBeenCalledTimes(1);
      expect(spies.bindPopUpDismissClicks_).toHaveBeenCalledTimes(1);
    });
  });

  describe('bindHoverBoxHideOnWheel_', () => {
    it('hides the hover box on wheel and tolerates a missing one', () => {
      const canvas = document.createElement('canvas');
      const box = document.createElement('div');

      box.style.display = 'block';
      m().bindHoverBoxHideOnWheel_(canvas, box);
      canvas.dispatchEvent(new Event('wheel'));
      expect(box.style.display).toBe('none');

      const canvas2 = document.createElement('canvas');

      m().bindHoverBoxHideOnWheel_(canvas2, null);
      expect(() => canvas2.dispatchEvent(new Event('wheel'))).not.toThrow();
    });
  });

  describe('bindPopUpDismissClicks_', () => {
    it('hides pop-ups when any of the three wrappers is clicked', () => {
      document.body.insertAdjacentHTML('beforeend', '<div id=j3-mouse><div id=nav-wrapper></div><div id=nav-footer></div><div id=ui-wrapper></div></div>');
      m().bindPopUpDismissClicks_();

      for (const id of ['nav-wrapper', 'nav-footer', 'ui-wrapper']) {
        inputManager.hidePopUps.mockClear();
        document.getElementById(id)!.click();
        expect(inputManager.hidePopUps).toHaveBeenCalled();
      }
    });
  });

  describe('bindCameraMouseDown_', () => {
    const down = () => captureWindowListener('mousedown', () => m().bindCameraMouseDown_());

    it('middle button starts a yaw rotate and prevents default', () => {
      const evt = { button: 1, preventDefault: vi.fn() } as unknown as MouseEvent;

      down()(evt);

      expect(cameraState.localRotateStartPosition).toBe(cameraState.localRotateCurrent);
      expect(cameraState.isLocalRotateYaw).toBe(true);
      expect(cameraState.isLocalRotateRoll).toBe(false);
      expect(evt.preventDefault).toHaveBeenCalled();
    });

    it('middle button with Shift starts a roll rotate', () => {
      keyboard.getKey.mockImplementation((k: string) => k === 'Shift');

      down()({ button: 1, preventDefault: vi.fn() } as unknown as MouseEvent);

      expect(cameraState.isLocalRotateRoll).toBe(true);
      expect(cameraState.isLocalRotateYaw).toBe(false);
    });

    it('right button with Shift starts a world pan, with Control a screen pan, bare does nothing', () => {
      const handler = down();

      handler({ button: 2 } as MouseEvent);
      expect(cameraState.isScreenPan).toBeUndefined();

      keyboard.getKey.mockImplementation((k: string) => k === 'Shift');
      handler({ button: 2 } as MouseEvent);
      expect(cameraState.panStartPosition).toBe(cameraState.panCurrent);
      expect(cameraState.isWorldPan).toBe(true);
      expect(cameraState.isScreenPan).toBe(false);

      keyboard.getKey.mockImplementation((k: string) => k === 'Control');
      handler({ button: 2 } as MouseEvent);
      expect(cameraState.isWorldPan).toBe(false);
      expect(cameraState.isScreenPan).toBe(true);
    });
  });

  describe('bindCameraMouseUp_', () => {
    it('releases the rotate flags on the middle button and the pan flags on the right button', () => {
      const up = captureWindowListener('mouseup', () => m().bindCameraMouseUp_());

      Object.assign(cameraState, { isLocalRotateRoll: true, isLocalRotateYaw: true, isScreenPan: true, isWorldPan: true });

      up({ button: 0 } as MouseEvent);
      expect(cameraState.isScreenPan).toBe(true);
      expect(cameraState.isLocalRotateYaw).toBe(true);

      up({ button: 1 } as MouseEvent);
      expect(cameraState.isLocalRotateRoll).toBe(false);
      expect(cameraState.isLocalRotateYaw).toBe(false);
      expect(cameraState.isScreenPan).toBe(true);

      up({ button: 2 } as MouseEvent);
      expect(cameraState.isScreenPan).toBe(false);
      expect(cameraState.isWorldPan).toBe(false);
    });
  });

  describe('bindRmbClickTargets_', () => {
    it('listens once per element, ignores hidden elements and routes visible clicks to rmbMenuActions_', () => {
      document.body.insertAdjacentHTML('beforeend', '<div id="j3-mouse"><li id="l1-a"></li><li id="l2-b"></li><li id="grp"></li></div>');
      inputManager.rmbMenuItems = [{ elementIdL1: 'l1-a' }, { elementIdL1: 'l1-b', elementIdL2: 'l2-b' }, { elementIdL1: 'l1-a' }, { elementIdL1: 'grp', isGroup: true }];
      const actions = vi.spyOn(m(), 'rmbMenuActions_').mockImplementation(() => undefined);
      const a = document.getElementById('l1-a')!;
      const b = document.getElementById('l2-b')!;

      m().bindRmbClickTargets_([null]);

      a.click();
      expect(actions).toHaveBeenCalledTimes(1);

      b.style.display = 'none';
      b.click();
      expect(actions).toHaveBeenCalledTimes(1);

      b.style.display = 'block';
      b.click();
      expect(actions).toHaveBeenCalledTimes(2);

      document.getElementById('grp')!.click();
      expect(actions).toHaveBeenCalledTimes(2);
    });
  });

  describe('bindRmbMenuHover_', () => {
    it('warns about missing elements, clears the submenu on enter and hides the L2 on leave', () => {
      document.body.insertAdjacentHTML('beforeend', '<div id="j3-mouse"><li id="h1"></li><li id="h2"></li></div>');
      inputManager.rmbMenuItems = [
        { elementIdL1: 'h1', elementIdL2: 'h2' },
        { elementIdL1: 'nope1' },
        { elementIdL1: 'h1', elementIdL2: 'nope2' },
        { elementIdL1: 'h1', group: 'g', isGroup: false },
      ];
      const canvas = document.createElement('canvas');
      const menu = document.createElement('div');
      const el1 = document.getElementById('h1')!;
      const el2 = document.getElementById('h2')!;

      m().bindRmbMenuHover_(canvas, menu);

      el1.dispatchEvent(new Event('mouseenter'));
      expect(inputManager.clearRMBSubMenu).toHaveBeenCalled();

      el2.style.display = 'block';
      el2.dispatchEvent(new Event('mouseleave'));
      expect(el2.style.display).toBe('none');
    });
  });

  describe('click selection helpers', () => {
    const catalog = (isStatic: boolean) => ({ getObject: () => ({ isStatic: () => isStatic }) }) as never;

    it('selects the clicked object in first person unless it is static or nothing was clicked', () => {
      const selectSat = vi.fn();
      const sel = { selectSat } as never;

      m().clickedSat = 4;
      m().selectClickedSatInFirstPerson_(catalog(false), sel);
      expect(selectSat).toHaveBeenCalledWith(4);

      selectSat.mockClear();
      m().selectClickedSatInFirstPerson_(catalog(true), sel);
      m().clickedSat = -1;
      m().selectClickedSatInFirstPerson_(catalog(false), sel);
      m().selectClickedSatInFirstPerson_(catalog(false), undefined);
      expect(selectSat).not.toHaveBeenCalled();
    });
  });

  describe('runRmbMenuAction_', () => {
    const run = (id: string) => m().runRmbMenuAction_(id, { toggleTime: vi.fn() }, {}, {});

    it('resets rotation when a satellite is selected and the camera state otherwise', () => {
      const reset = vi.fn();
      const resetRotation = vi.fn();

      vi.spyOn(ServiceLocator, 'getMainCamera').mockReturnValue({ state: { reset }, resetRotation } as never);
      const getPlugin = vi.spyOn(PluginRegistry, 'getPlugin');

      getPlugin.mockReturnValue({ selectedSat: 3 } as never);
      run('reset-camera-rmb');
      expect(resetRotation).toHaveBeenCalled();

      getPlugin.mockReturnValue({ selectedSat: -1 } as never);
      run('reset-camera-rmb');
      expect(reset).toHaveBeenCalled();
    });

    it('clears lines, toggles time and forwards unknown ids on the event bus', () => {
      const clear = vi.spyOn(lineManagerInstance, 'clear').mockImplementation(() => undefined);
      const toggleTime = vi.fn();
      const emit = vi.spyOn(EventBus.getInstance(), 'emit');

      m().clickedSat = 6;
      m().runRmbMenuAction_('clear-lines-rmb', { toggleTime }, {}, {});
      expect(clear).toHaveBeenCalled();

      m().runRmbMenuAction_('toggle-time-rmb', { toggleTime }, {}, {});
      expect(toggleTime).toHaveBeenCalled();

      m().runRmbMenuAction_('custom-rmb', { toggleTime }, {}, {});
      expect(emit).toHaveBeenCalledWith(EventBusEvent.rmbMenuActions, 'custom-rmb', 6);
    });

    it('delegates clear-screen-rmb to clearScreen_', () => {
      const clearScreen = vi.spyOn(m(), 'clearScreen_').mockImplementation(() => undefined);
      const ui = {};
      const colors = {};

      m().runRmbMenuAction_('clear-screen-rmb', {}, ui, colors);

      expect(clearScreen).toHaveBeenCalledWith(ui, colors);
    });
  });
});
