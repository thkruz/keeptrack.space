import { SoundNames } from '@app/engine/audio/sounds';
import { ToastMsgType } from '@app/engine/core/interfaces';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { EventBus } from '@app/engine/events/event-bus';
import { EventBusEvent } from '@app/engine/events/event-bus-events';
import { KeyboardComponent } from '@app/engine/plugins/components/keyboard/keyboard-component';
import { adviceManagerInstance } from '@app/engine/utils/adviceManager';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { vi } from 'vitest';
import { LayersManager } from '../layers-manager';
import { PluginDrawer } from '../plugin-drawer';
import { SearchManager } from '../search-manager';
import { UiManager } from '../ui-manager';
import { UiValidation } from '../ui-validation';

describe('UiManager behaviour', () => {
  let ui: UiManager;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const p = () => ui as any;

  beforeEach(() => {
    setupStandardEnvironment();
    EventBus.getInstance().unregisterAllEvents();
    document.body.innerHTML = '<div id="colorbox-div" style="display:none;"></div>';
    ui = new UiManager();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
    document.body.innerHTML = '';
    document.documentElement.removeAttribute('style');
  });

  describe('postStart', () => {
    it('initialises validation, resizes the canvas and restores delayed image sources on the next tick', () => {
      vi.useFakeTimers();
      const validation = vi.spyOn(UiValidation, 'initUiValidation').mockImplementation(() => undefined);
      const resize = vi.fn();

      vi.spyOn(ServiceLocator, 'getRenderer').mockReturnValue({ resizeCanvas: resize } as never);
      document.body.innerHTML =
        '<img id="lazy" delayedsrc="https://example.test/a.webp">' +
        '<img id="svg" src="https://example.test/b.svg" delayedsrc="https://example.test/no.webp">' +
        '<img id="none">';
      // The test DOM exposes the attribute map the production code reads.
      const lazy = document.getElementById('lazy') as HTMLImageElement & { attributes: Record<string, { value: string }> };

      Object.defineProperty(lazy, 'attributes', { value: { delayedsrc: { value: 'https://example.test/a.webp' } } });
      lazy.setAttribute('src', 'placeholder');

      UiManager.postStart();

      expect(validation).toHaveBeenCalledTimes(1);
      expect(resize).toHaveBeenCalledWith(true);

      vi.runOnlyPendingTimers();

      expect(lazy.src).toBe('https://example.test/a.webp');
      expect((document.getElementById('svg') as HTMLImageElement).src).toBe('https://example.test/b.svg');
    });
  });

  describe('init', () => {
    const CHROME = '<div id="bottom-icons"></div><div id="utility-camera-icons"></div><div id="utility-layer-icons"></div><div id="bottom-icons-container"></div>';
    const stubParts = () => {
      document.body.innerHTML += CHROME;
      const search = vi.spyOn(SearchManager.prototype, 'init').mockImplementation(() => undefined);
      const layers = vi.spyOn(LayersManager.prototype, 'init').mockImplementation(() => undefined);
      const drawer = vi.spyOn(PluginDrawer.prototype, 'init').mockImplementation(() => undefined);
      const keyboard = vi.spyOn(KeyboardComponent.prototype, 'init').mockImplementation(() => undefined as never);
      const advice = vi.spyOn(adviceManagerInstance, 'init').mockImplementation(() => undefined);

      return { search, layers, drawer, keyboard, advice };
    };

    it('builds the sub-managers, emits uiManagerInit, sorts icons and marks itself initialised', () => {
      const parts = stubParts();
      const emitted: string[] = [];

      EventBus.getInstance().on(EventBusEvent.uiManagerInit, () => emitted.push('init'));
      document.getElementById('bottom-icons')!.innerHTML = '<div id="b" data-order="2"></div><div id="a" data-order="1"></div>';
      document.body.innerHTML += '<div id="logo-primary" class="start-hidden"></div><div id="logo-secondary" class="start-hidden"></div>';
      settingsManager.isShowPrimaryLogo = true;
      settingsManager.isShowSecondaryLogo = false;
      settingsManager.isShowFloatingLogos = true;

      ui.init();

      expect(parts.search).toHaveBeenCalledTimes(1);
      expect(parts.layers).toHaveBeenCalledTimes(1);
      expect(parts.drawer).toHaveBeenCalledTimes(1);
      expect(parts.keyboard).toHaveBeenCalledTimes(1);
      // The app starts the help panel; plugins only call showAdvice.
      expect(parts.advice).toHaveBeenCalledTimes(1);
      expect(emitted).toEqual(['init']);
      expect(ui.searchManager).toBeInstanceOf(SearchManager);
      expect(ui.layersManager).toBeInstanceOf(LayersManager);
      expect(ui.pluginDrawer).toBeInstanceOf(PluginDrawer);
      expect(Array.from(document.getElementById('bottom-icons')!.children).map((c) => c.id)).toEqual(['a', 'b']);
      expect(document.getElementById('logo-primary')!.classList.contains('start-hidden')).toBe(false);
      expect(document.getElementById('logo-secondary')!.classList.contains('start-hidden')).toBe(true);
      expect(p().isInitialized_).toBe(true);
    });

    it('keeps the logos hidden when floating logos are off', () => {
      stubParts();
      document.body.innerHTML += '<div id="logo-primary" class="start-hidden"></div>';
      settingsManager.isShowPrimaryLogo = true;
      settingsManager.isShowFloatingLogos = false;

      ui.init();

      expect(document.getElementById('logo-primary')!.classList.contains('start-hidden')).toBe(true);
    });

    it('refuses a second initialisation', () => {
      stubParts();
      ui.init();

      expect(() => ui.init()).toThrow('UiManager already initialized');
    });
  });

  describe('icon sorting', () => {
    it('sortBottomIcons orders by data-order and puts unordered icons last', () => {
      document.body.innerHTML =
        '<div id="bottom-icons"><div id="none"></div><div id="c" data-order="30"></div><div id="a" data-order="5"></div><div id="b" data-order="10"></div></div>';

      p().sortBottomIcons();

      expect(Array.from(document.getElementById('bottom-icons')!.children).map((c) => c.id)).toEqual(['a', 'b', 'c', 'none']);
    });

    it('sortUtilityIcons_ sorts each utility container separately and defaults unordered icons to 100', () => {
      document.body.innerHTML =
        '<div id="utility-camera-icons"><div id="c2" data-order="200"></div><div id="c0"></div><div id="c1" data-order="5"></div></div>' +
        '<div id="utility-layer-icons"><div id="l2" data-order="9"></div><div id="l1" data-order="1"></div></div>';

      p().sortUtilityIcons_();

      expect(Array.from(document.getElementById('utility-camera-icons')!.children).map((c) => c.id)).toEqual(['c1', 'c0', 'c2']);
      expect(Array.from(document.getElementById('utility-layer-icons')!.children).map((c) => c.id)).toEqual(['l1', 'l2']);
    });
  });

  describe('toggleBottomMenu', () => {
    const mountFooter = (bottom: string) => {
      document.body.innerHTML = `<div id="nav-footer" style="bottom:${bottom}"></div><div id="bottom-icons-container"></div>`;
    };

    it('plays the open sound and sets the menu offset after the footer finishes opening', () => {
      vi.useFakeTimers();
      const play = vi.fn();

      vi.spyOn(ServiceLocator, 'getSoundManager').mockReturnValue({ play } as never);
      vi.spyOn(ui, 'footerToggle').mockImplementation(() => undefined);
      mountFooter('-100px');
      Object.defineProperty(document.getElementById('bottom-icons-container'), 'offsetHeight', { value: 77, configurable: true });

      ui.toggleBottomMenu();

      expect(play).toHaveBeenCalledWith(SoundNames.TOGGLE_ON);
      expect(document.documentElement.style.getPropertyValue('--bottom-menu-top')).toBe('');

      vi.advanceTimersByTime(1000);

      expect(document.documentElement.style.getPropertyValue('--bottom-menu-top')).toBe('77px');
    });

    it('zeroes the offset immediately and plays the close sound when the footer is already open', () => {
      const play = vi.fn();

      vi.spyOn(ServiceLocator, 'getSoundManager').mockReturnValue({ play } as never);
      vi.spyOn(ui, 'footerToggle').mockImplementation(() => undefined);
      mountFooter('0px');

      ui.toggleBottomMenu();

      expect(play).toHaveBeenCalledWith(SoundNames.TOGGLE_OFF);
      expect(document.documentElement.style.getPropertyValue('--bottom-menu-top')).toBe('0px');
    });
  });

  describe('onReady', () => {
    it('switches to a faster poll interval offline and announces uiManagerOnReady', () => {
      const ready = vi.fn();

      EventBus.getInstance().on(EventBusEvent.uiManagerOnReady, ready);
      settingsManager.offlineMode = true;

      ui.onReady();
      settingsManager.offlineMode = false;

      expect(ui.updateInterval).toBe(250);
      expect(ready).toHaveBeenCalledTimes(1);
    });

    it('keeps the default interval online', () => {
      settingsManager.offlineMode = false;
      ui.onReady();

      expect(ui.updateInterval).toBe(1000);
    });

    describe('bottom icon click delegation', () => {
      let press: ReturnType<typeof vi.fn>;

      beforeEach(() => {
        document.body.innerHTML = '<div id="bottom-icons"><div id="icon-a"><span id="inner"><b id="deep"></b></span></div></div><div id="outside"></div>';
        press = vi.fn();
        ui.bottomIconPress = press as never;
        ui.onReady();
        EventBus.getInstance().emit(EventBusEvent.uiManagerFinal);
      });

      it('presses the direct child that contains the clicked descendant', () => {
        document.getElementById('deep')!.dispatchEvent(new MouseEvent('click', { bubbles: true }));

        expect(press).toHaveBeenCalledTimes(1);
        expect(press.mock.calls[0][0]).toBe(document.getElementById('icon-a'));
      });

      it('ignores a click on the container itself', () => {
        document.getElementById('bottom-icons')!.dispatchEvent(new MouseEvent('click', { bubbles: true }));

        expect(press).not.toHaveBeenCalled();
      });
    });
  });

  describe('toast', () => {
    const setNodeFlag = (name: string) => {
      const original = process.release.name;

      Object.defineProperty(process.release, 'name', { value: name, configurable: true });

      return () => Object.defineProperty(process.release, 'name', { value: original, configurable: true });
    };

    it('only records the text in the test environment', () => {
      const make = vi.spyOn(p(), 'makeToast_');

      ui.toast('hello', ToastMsgType.normal);

      expect(ui.lastToast).toBe('hello');
      expect(make).not.toHaveBeenCalled();
    });

    describe('outside node', () => {
      let restore: () => void;

      beforeEach(() => {
        restore = setNodeFlag('');
      });
      afterEach(() => restore());

      it('creates and tracks the toast', () => {
        const fake = { dismiss: vi.fn() };
        const make = vi.spyOn(p(), 'makeToast_').mockReturnValue(fake);

        ui.toast('one', ToastMsgType.normal, true);

        expect(make).toHaveBeenCalledWith('one', ToastMsgType.normal, true, undefined);
        expect(p().activeToastList_).toEqual([fake]);
      });

      it('suppresses the same text raised twice within the dedupe window but not once it has passed', () => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date('2026-01-01T00:00:00Z'));
        const make = vi.spyOn(p(), 'makeToast_').mockReturnValue({ dismiss: vi.fn() });

        ui.toast('dup', ToastMsgType.normal);
        ui.toast('dup', ToastMsgType.normal);
        expect(make).toHaveBeenCalledTimes(1);

        vi.setSystemTime(new Date('2026-01-01T00:00:03Z'));
        ui.toast('dup', ToastMsgType.normal);
        expect(make).toHaveBeenCalledTimes(2);
      });

      it('never dedupes a toast that carries an action', () => {
        const make = vi.spyOn(p(), 'makeToast_').mockReturnValue({ dismiss: vi.fn() });
        const action = { label: 'Undo', callback: vi.fn() };

        ui.toast('act', ToastMsgType.normal, false, action as never);
        ui.toast('act', ToastMsgType.normal, false, action as never);

        expect(make).toHaveBeenCalledTimes(2);
      });

      it('drops new toasts once more than 20 are active', () => {
        const make = vi.spyOn(p(), 'makeToast_').mockReturnValue({ dismiss: vi.fn() });

        p().activeToastList_ = Array.from({ length: 21 }, () => ({}));
        ui.toast('late', ToastMsgType.normal);

        expect(make).not.toHaveBeenCalled();
      });

      it('clears the dedupe memory after it grows past 50 entries', () => {
        vi.spyOn(p(), 'makeToast_').mockReturnValue(null);

        for (let i = 0; i < 51; i++) {
          ui.toast(`t${i}`, ToastMsgType.normal);
        }

        expect(p().recentToastAt_.size).toBe(0);
      });

      it('does not track a toast when toasts are disabled and makeToast_ returns null', () => {
        vi.spyOn(p(), 'makeToast_').mockReturnValue(null);

        ui.toast('off', ToastMsgType.normal);

        expect(p().activeToastList_).toHaveLength(0);
      });

      it('swallows an error from toast creation', () => {
        vi.spyOn(p(), 'makeToast_').mockImplementation(() => {
          throw new Error('boom');
        });

        ui.toast('bad', ToastMsgType.normal);

        expect(ui.lastToast).toBe('bad');
        expect(p().activeToastList_).toHaveLength(0);
      });
    });
  });

  describe('updateSelectBox', () => {
    const obj = (over: Record<string, unknown> = {}) => ({ id: 5, isStatic: () => false, ...over }) as never;

    it('emits updateSelectBox and stamps the time once the interval has passed', () => {
      const timeManager = { lastBoxUpdateTime: 0 };
      const listener = vi.fn();

      vi.spyOn(ServiceLocator, 'getTimeManager').mockReturnValue(timeManager as never);
      EventBus.getInstance().on(EventBusEvent.updateSelectBox, listener);
      const target = obj();

      ui.updateSelectBox(5000 as never, 1000 as never, target);

      expect(listener).toHaveBeenCalledWith(target);
      expect(timeManager.lastBoxUpdateTime).toBe(5000);
    });

    it('waits until the interval has strictly elapsed', () => {
      const timeManager = { lastBoxUpdateTime: 0 };
      const listener = vi.fn();

      vi.spyOn(ServiceLocator, 'getTimeManager').mockReturnValue(timeManager as never);
      EventBus.getInstance().on(EventBusEvent.updateSelectBox, listener);

      ui.updateSelectBox(2000 as never, 1000 as never, obj());

      expect(listener).not.toHaveBeenCalled();
      expect(timeManager.lastBoxUpdateTime).toBe(0);
    });

    it.each([
      ['null', null],
      ['the empty id', { id: -1, isStatic: () => false }],
      ['a static object', { id: 3, isStatic: () => true }],
    ])('ignores %s', (_label, target) => {
      const listener = vi.fn();

      EventBus.getInstance().on(EventBusEvent.updateSelectBox, listener);

      ui.updateSelectBox(99999 as never, 0 as never, target as never);

      expect(listener).not.toHaveBeenCalled();
    });
  });

  describe('initBottomMenuResizing_', () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const C = UiManager as any;

    const mount = () => {
      document.body.innerHTML = '<div id="bottom-icons"></div><div id="bottom-icons-container"></div><div id="nav-footer"></div>';
      Object.defineProperty(document.getElementById('bottom-icons-container'), 'offsetHeight', { value: 64, configurable: true });
    };

    it('adds a drag handle to the bottom menu container', () => {
      mount();
      const before = document.getElementById('bottom-icons-container')!.children.length;

      C.initBottomMenuResizing_();

      expect(document.getElementById('bottom-icons-container')!.children.length).toBe(before + 1);
    });

    it('publishes the menu height and a zero top offset when the footer is not at the bottom edge', () => {
      mount();
      vi.spyOn(window, 'getComputedStyle').mockReturnValue({ bottom: '-40px' } as never);
      C.initBottomMenuResizing_();
      const handle = document.getElementById('bottom-icons-container')!.lastElementChild as HTMLElement;

      handle.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, clientY: 10 }));
      document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));

      expect(document.documentElement.style.getPropertyValue('--bottom-menu-height')).toBe('64px');
      expect(document.documentElement.style.getPropertyValue('--bottom-menu-top')).toBe('0px');
    });

    it('uses the container height as the top offset when the footer sits at the bottom edge', () => {
      mount();
      vi.spyOn(window, 'getComputedStyle').mockReturnValue({ bottom: '0px' } as never);
      C.initBottomMenuResizing_();
      const handle = document.getElementById('bottom-icons-container')!.lastElementChild as HTMLElement;

      handle.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, clientY: 10 }));
      document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));

      expect(document.documentElement.style.getPropertyValue('--bottom-menu-top')).toBe('64px');
    });
  });
});
