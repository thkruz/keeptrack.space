/* biome-ignore-all lint/complexity/useLiteralKeys: Tests drive private drawer helpers directly. */
import { PluginDrawer } from '@app/app/ui/plugin-drawer';
import { PluginRegistry } from '@app/engine/core/plugin-registry';
import { EventBus } from '@app/engine/events/event-bus';
import { EventBusEvent } from '@app/engine/events/event-bus-events';
import { getEl } from '@app/engine/utils/get-el';
import { settingsManager } from '@app/settings/settings';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { vi } from 'vitest';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;

describe('PluginDrawer wiring helpers (j2)', () => {
  let drawer: PluginDrawer;
  const p = () => drawer as Any;
  const C = PluginDrawer as Any;

  let savedLoginGate: boolean;
  let savedSize: { width: number; height: number };

  beforeEach(() => {
    setupStandardEnvironment();
    savedLoginGate = settingsManager.isDisableLoginGate;
    savedSize = { width: window.innerWidth, height: window.innerHeight };
    document.body.innerHTML = '';
    for (const id of ['keeptrack-root', 'nav-wrapper', 'ui-wrapper']) {
      document.body.insertAdjacentHTML('beforeend', `<div id="${id}"></div>`);
    }
    drawer = new PluginDrawer();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    settingsManager.isDisableLoginGate = savedLoginGate;
    document.body.classList.remove('user-logged-in');
    Object.defineProperty(window, 'innerWidth', { value: savedSize.width, configurable: true, writable: true });
    Object.defineProperty(window, 'innerHeight', { value: savedSize.height, configurable: true, writable: true });
  });

  const key = (k: string) => new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true });

  it('drawer content: mousedown records the pressed item and keydown activates items', () => {
    document.body.insertAdjacentHTML(
      'beforeend',
      '<div id="drawer-content"><div class="drawer-item" id="di"></div><div class="drawer-item disabled" id="dd"></div><div id="plain"></div></div>'
    );
    const cancel = vi.spyOn(p(), 'cancelRailHoverTimer_').mockImplementation(() => undefined);
    const clickSpy = vi.spyOn(p(), 'onDrawerContentClick_').mockImplementation(() => undefined);

    p().wireDrawerContentListeners_();
    const item = getEl('di')!;
    const clicked = vi.fn();

    item.addEventListener('click', clicked);
    item.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    expect(cancel).toHaveBeenCalled();
    expect(p().pressedItem_).toBe(item);

    const enter = key('Enter');

    item.dispatchEvent(enter);
    expect(enter.defaultPrevented).toBe(true);
    expect(clicked).toHaveBeenCalledTimes(1);
    expect(clickSpy).toHaveBeenCalled();

    item.dispatchEvent(key('a'));
    expect(clicked).toHaveBeenCalledTimes(1);
    getEl('dd')!.dispatchEvent(key(' '));
    getEl('plain')!.dispatchEvent(key('Enter'));
    expect(clicked).toHaveBeenCalledTimes(1);
  });

  it('drawer content wiring is a no-op without the container', () => {
    expect(getEl('drawer-content', true)).toBeNull();
    const add = vi.spyOn(EventTarget.prototype, 'addEventListener');

    p().wireDrawerContentListeners_();
    expect(add).not.toHaveBeenCalled();
    expect(p().pressedItem_ ?? null).toBeNull();
  });

  it('activateDrawerItem_ closes the drawer and emits after a delay for plugins', () => {
    vi.useFakeTimers();
    const emit = vi.spyOn(EventBus.getInstance(), 'emit').mockImplementation(() => undefined);
    const close = vi.spyOn(drawer, 'close').mockImplementation(() => undefined);
    const track = vi.spyOn(p(), 'trackRecentPlugin_').mockImplementation(() => undefined);

    p().activateDrawerItem_('PluginX', undefined);
    expect(track).toHaveBeenCalledWith('PluginX');
    expect(close).toHaveBeenCalledTimes(1);
    expect(emit).not.toHaveBeenCalled();
    vi.advanceTimersByTime(100);
    expect(emit).toHaveBeenCalledWith(EventBusEvent.bottomMenuClick, 'PluginX');
  });

  it('activateDrawerItem_ clicks the top menu button, ignores empty ids', () => {
    document.body.insertAdjacentHTML('beforeend', '<button id="tm-btn"></button>');
    const clicked = vi.fn();

    getEl('tm-btn')!.addEventListener('click', clicked);
    const close = vi.spyOn(drawer, 'close').mockImplementation(() => undefined);

    p().activateDrawerItem_(undefined, 'tm');
    expect(clicked).toHaveBeenCalledTimes(1);
    expect(close).toHaveBeenCalledTimes(1);
    p().activateDrawerItem_(undefined, undefined);
    expect(close).toHaveBeenCalledTimes(1);
  });

  it('utility footer wiring: click delegates and mobile collapses on outside taps', () => {
    document.body.insertAdjacentHTML('beforeend', '<div id="drawer-utility-footer" class="expanded"><span id="inside"></span></div><div id="outside"></div>');
    const onClick = vi.spyOn(p(), 'onUtilityFooterClick_').mockImplementation(() => undefined);

    p().isMobileMode_ = true;
    p().wireUtilityFooterListeners_();
    getEl('inside')!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(onClick).toHaveBeenCalledTimes(1);
    expect(getEl('drawer-utility-footer')!.classList.contains('expanded')).toBe(true);
    getEl('outside')!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(getEl('drawer-utility-footer')!.classList.contains('expanded')).toBe(false);
  });

  it('utility footer wiring on desktop leaves outside taps alone and tolerates a missing footer', () => {
    expect(() => p().wireUtilityFooterListeners_()).not.toThrow();
    document.body.insertAdjacentHTML('beforeend', '<div id="drawer-utility-footer" class="expanded"></div>');
    p().isMobileMode_ = false;
    p().wireUtilityFooterListeners_();
    document.body.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(getEl('drawer-utility-footer')!.classList.contains('expanded')).toBe(true);
  });

  describe('onUtilityFooterClick_', () => {
    const footer = () => getEl('drawer-utility-footer')!;
    const clickOn = (el: Element) => ({ target: el }) as unknown as Event;

    beforeEach(() => {
      document.body.insertAdjacentHTML(
        'beforeend',
        `<div id="drawer-utility-footer">
          <div class="drawer-utility-icon" id="i-plugin" data-plugin-id="PluginY"></div>
          <div class="drawer-utility-icon" id="i-top" data-top-menu-id="sound-btn"></div>
          <div class="drawer-utility-icon disabled" id="i-off"></div>
          <div class="drawer-utility-icon bmenu-item-disabled" id="i-soft" data-plugin-id="PluginZ"></div>
          <div class="drawer-utility-icon" id="i-gated" data-plugin-id="PluginG" data-pro-gated>
            <img alt="Gated Feature">
          </div>
          <div class="drawer-utility-icon" id="i-none"></div>
          <div id="bare"></div>
        </div><button id="sound-btn"></button>`
      );
    });

    it('first mobile tap only expands the footer', () => {
      p().isMobileMode_ = true;
      const emit = vi.spyOn(EventBus.getInstance(), 'emit').mockImplementation(() => undefined);

      p().onUtilityFooterClick_(clickOn(getEl('i-plugin')!), footer());
      expect(footer().classList.contains('expanded')).toBe(true);
      expect(emit).not.toHaveBeenCalled();
    });

    it('emits for plugin icons and clicks the nav button for top menu icons', () => {
      p().isMobileMode_ = false;
      const emit = vi.spyOn(EventBus.getInstance(), 'emit').mockImplementation(() => undefined);
      const sync = vi.spyOn(p(), 'syncUtilityFooterState_').mockImplementation(() => undefined);
      const clicked = vi.fn();

      getEl('sound-btn')!.addEventListener('click', clicked);
      p().onUtilityFooterClick_(clickOn(getEl('i-plugin')!), footer());
      expect(emit).toHaveBeenCalledWith(EventBusEvent.bottomMenuClick, 'PluginY');
      p().onUtilityFooterClick_(clickOn(getEl('i-top')!), footer());
      expect(clicked).toHaveBeenCalledTimes(1);
      expect(sync).toHaveBeenCalledTimes(1);
      p().onUtilityFooterClick_(clickOn(getEl('i-none')!), footer());
      expect(emit).toHaveBeenCalledTimes(1);
    });

    it('ignores clicks off an icon and on disabled icons', () => {
      p().isMobileMode_ = false;
      const emit = vi.spyOn(EventBus.getInstance(), 'emit').mockImplementation(() => undefined);

      p().onUtilityFooterClick_(clickOn(getEl('bare')!), footer());
      p().onUtilityFooterClick_(clickOn(getEl('i-off')!), footer());
      expect(emit).not.toHaveBeenCalled();
    });

    it('shows the sign-in prompt for a signed-out gated row and does not run its action', () => {
      p().isMobileMode_ = false;
      settingsManager.isDisableLoginGate = false;
      document.body.classList.remove('user-logged-in');
      const emit = vi.spyOn(EventBus.getInstance(), 'emit').mockImplementation(() => undefined);
      const close = vi.spyOn(drawer, 'close').mockImplementation(() => undefined);

      expect(p().isUtilityIconBlocked_(getEl('i-gated')!)).toBe(true);
      expect(close).toHaveBeenCalledTimes(1);
      const prompt = getEl('drawer-sign-in-prompt', true);

      expect(prompt).not.toBeNull();
      expect(prompt!.textContent).toContain('Gated Feature');
      prompt!.remove();
      p().onUtilityFooterClick_(clickOn(getEl('i-gated')!), footer());
      expect(getEl('drawer-sign-in-prompt', true)).not.toBeNull();
      expect(emit).not.toHaveBeenCalled();
    });

    it('lets a gated row through once the user is signed in', () => {
      p().isMobileMode_ = false;
      settingsManager.isDisableLoginGate = false;
      document.body.classList.add('user-logged-in');
      const emit = vi.spyOn(EventBus.getInstance(), 'emit').mockImplementation(() => undefined);

      expect(p().isUtilityIconBlocked_(getEl('i-gated')!)).toBe(false);
      p().onUtilityFooterClick_(clickOn(getEl('i-gated')!), footer());
      expect(getEl('drawer-sign-in-prompt', true)).toBeNull();
      expect(emit).toHaveBeenCalledWith(EventBusEvent.bottomMenuClick, 'PluginG');
    });

    it('explains a disabled icon through its plugin instead of running the action', () => {
      p().isMobileMode_ = false;
      const explain = vi.fn().mockReturnValue(true);
      const fakePlugin = { bottomIconElementName: 'PluginZ', explainDisabledIcon: explain };
      const emit = vi.spyOn(EventBus.getInstance(), 'emit').mockImplementation(() => undefined);

      vi.spyOn(PluginRegistry, 'plugins', 'get').mockReturnValue([fakePlugin] as Any);
      expect(p().isUtilityIconBlocked_(getEl('i-soft')!)).toBe(true);
      expect(explain).toHaveBeenCalledTimes(1);
      expect(getEl('i-soft')!.classList.contains('shake')).toBe(true);
      expect(p().isUtilityIconBlocked_(getEl('i-plugin')!)).toBe(false);
      p().onUtilityFooterClick_(clickOn(getEl('i-soft')!), footer());
      expect(explain).toHaveBeenCalledTimes(2);
      expect(emit).not.toHaveBeenCalled();
    });
  });

  it('uses the catalog for phone Search and reserves Tools for the command palette', () => {
    p().isMobileMode_ = true;
    expect(p().phoneSearchHtml_(false)).not.toContain('drawer-command-trigger');
    document.body.insertAdjacentHTML('beforeend', `<input id="search" value="ISS">${p().phoneSearchHtml_(true)}`);
    const open = vi.spyOn(C, 'openCommandPalette_').mockImplementation(() => undefined);
    const close = vi.spyOn(drawer, 'close');

    p().wireSearchTrigger_();
    getEl('drawer-search-trigger')!.click();
    expect(close).toHaveBeenCalledOnce();
    expect(document.activeElement?.id).toBe('search');
    expect(open).not.toHaveBeenCalled();
    getEl('drawer-command-trigger')!.click();
    expect(open).toHaveBeenCalledOnce();
  });

  it('search trigger opens the palette on click and on Enter or Space only', () => {
    document.body.insertAdjacentHTML('beforeend', '<div id="drawer-search-trigger"></div>');
    const open = vi.spyOn(C, 'openCommandPalette_').mockImplementation(() => undefined);

    p().wireSearchTrigger_();
    const el = getEl('drawer-search-trigger')!;

    el.dispatchEvent(new MouseEvent('click'));
    el.dispatchEvent(key('Enter'));
    el.dispatchEvent(key(' '));
    el.dispatchEvent(key('x'));
    expect(open).toHaveBeenCalledTimes(3);
    expect(() => new PluginDrawer()['wireSearchTrigger_' as Any]()).not.toThrow();
  });

  it('app launcher opens the grid on click and keys', () => {
    document.body.insertAdjacentHTML('beforeend', '<div id="drawer-app-launcher"></div>');
    const open = vi.spyOn(C, 'openAppLauncher_').mockImplementation(() => undefined);

    p().wireAppLauncher_();
    const el = getEl('drawer-app-launcher')!;

    el.dispatchEvent(new MouseEvent('click'));
    el.dispatchEvent(key('Enter'));
    el.dispatchEvent(key('x'));
    expect(open).toHaveBeenCalledTimes(2);
    expect(() => new PluginDrawer()['wireAppLauncher_' as Any]()).not.toThrow();
  });

  it('phone link opens the companion menu unless disabled', () => {
    vi.useFakeTimers();
    document.body.insertAdjacentHTML('beforeend', '<div id="drawer-phone-link"></div>');
    const emit = vi.spyOn(EventBus.getInstance(), 'emit').mockImplementation(() => undefined);
    const close = vi.spyOn(drawer, 'close').mockImplementation(() => undefined);

    p().wirePhoneLink_();
    const el = getEl('drawer-phone-link')!;

    el.dispatchEvent(new MouseEvent('click'));
    vi.advanceTimersByTime(100);
    expect(close).toHaveBeenCalledTimes(1);
    expect(emit).toHaveBeenCalledWith(EventBusEvent.bottomMenuClick, 'menu-companion-link');
    el.dispatchEvent(key('Enter'));
    el.dispatchEvent(key('x'));
    expect(close).toHaveBeenCalledTimes(2);
    el.classList.add('drawer-phone-link--disabled');
    el.dispatchEvent(new MouseEvent('click'));
    expect(close).toHaveBeenCalledTimes(2);
    expect(() => new PluginDrawer()['wirePhoneLink_' as Any]()).not.toThrow();
  });

  describe('footerRectsFromEntries_', () => {
    const entry = (target: Element | null, rect: Partial<DOMRect>) => ({ target, boundingClientRect: { left: 0, top: 0, right: 0, width: 10, height: 10, ...rect } }) as Any;

    it('takes the right-most visible menu edge and the info box rect on wide screens', () => {
      const info = document.createElement('div');
      const menu = document.createElement('div');
      const menu2 = document.createElement('div');

      Object.defineProperty(window, 'innerWidth', { value: 1200, configurable: true, writable: true });
      const result = C.footerRectsFromEntries_(
        [entry(menu, { right: 300 }), entry(menu2, { right: 500 }), entry(info, { left: 1, top: 2, right: 3 }), entry(menu2, { width: 0, right: 900 })],
        info
      );

      expect(result).toEqual({ menuRight: 500, infoBox: { left: 1, top: 2, right: 3 } });
    });

    it('ignores the info box on narrow screens', () => {
      const info = document.createElement('div');

      Object.defineProperty(window, 'innerWidth', { value: 400, configurable: true, writable: true });
      expect(C.footerRectsFromEntries_([entry(info, { right: 3 })], info)).toEqual({ menuRight: 0, infoBox: null });
    });
  });

  describe('observeSideMenuClearance_', () => {
    beforeEach(() => {
      document.body.insertAdjacentHTML('beforeend', '<div id="drawer-utility-footer"></div>');
      vi.useFakeTimers();
      vi.stubGlobal('requestAnimationFrame', (cb: () => void) => {
        cb();

        return 1;
      });
    });

    afterEach(() => {
      vi.unstubAllGlobals();
    });

    it('does nothing without a footer', () => {
      getEl('drawer-utility-footer')!.remove();
      const observer = vi.fn();
      const add = vi.spyOn(window, 'addEventListener');

      vi.stubGlobal('IntersectionObserver', observer);
      p().observeSideMenuClearance_();
      vi.advanceTimersByTime(1);
      expect(observer).not.toHaveBeenCalled();
      expect(add).not.toHaveBeenCalledWith('resize', expect.anything());
    });

    it('applies the placement from observer entries and reuses unchanged values', () => {
      let callback: (entries: Any[]) => void = () => undefined;
      const disconnect = vi.fn();

      vi.stubGlobal(
        'IntersectionObserver',
        class {
          constructor(cb: (entries: Any[]) => void) {
            callback = cb;
          }
          observe = vi.fn();
          disconnect = disconnect;
        }
      );
      vi.spyOn(C, 'observeFooterTargets_').mockReturnValue(1);
      const footer = getEl('drawer-utility-footer')!;
      const setProperty = vi.spyOn(footer.style, 'setProperty');

      p().observeSideMenuClearance_();
      vi.advanceTimersByTime(1);
      callback([]);
      const left = footer.style.getPropertyValue('--drawer-footer-left');
      const bottom = footer.style.getPropertyValue('--drawer-footer-bottom');

      expect(left).toMatch(/^-?\d+(\.\d+)?px$/u);
      expect(bottom).toMatch(/^-?\d+(\.\d+)?px$/u);
      expect(disconnect).toHaveBeenCalled();
      expect(setProperty).toHaveBeenCalledTimes(2);

      // Same viewport and no menus: the measurement repeats and nothing is written again.
      window.dispatchEvent(new Event('resize'));
      vi.advanceTimersByTime(1);
      callback([]);
      expect(setProperty).toHaveBeenCalledTimes(2);
      expect(footer.style.getPropertyValue('--drawer-footer-left')).toBe(left);

      // A changed viewport changes the placement, so it is written again.
      Object.defineProperty(window, 'innerWidth', { value: window.innerWidth + 200, configurable: true, writable: true });
      window.dispatchEvent(new Event('resize'));
      vi.advanceTimersByTime(1);
      callback([]);
      expect(setProperty.mock.calls.length).toBeGreaterThan(2);
    });

    it('applies the empty placement when there is nothing to observe', () => {
      vi.stubGlobal(
        'IntersectionObserver',
        vi.fn(function fake() {
          return { observe: vi.fn(), disconnect: vi.fn() };
        })
      );
      vi.spyOn(C, 'observeFooterTargets_').mockReturnValue(0);
      p().observeSideMenuClearance_();
      vi.advanceTimersByTime(1);
      expect(getEl('drawer-utility-footer')!.style.getPropertyValue('--drawer-footer-left')).not.toBe('');
    });

    it('reads the rects directly when IntersectionObserver is missing', () => {
      vi.stubGlobal('IntersectionObserver', undefined);
      const menu = vi.spyOn(C, 'readMenuRightDirect_').mockReturnValue(0);
      const info = vi.spyOn(C, 'readInfoBoxDirect_').mockReturnValue(null);

      p().observeSideMenuClearance_();
      vi.advanceTimersByTime(1);
      expect(menu).toHaveBeenCalled();
      expect(info).toHaveBeenCalled();
    });
  });
});
