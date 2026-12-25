import { EventBus } from '@app/engine/events/event-bus';
import { EventBusEvent } from '@app/engine/events/event-bus-events';
import { STATUS_BAR_BODY_CLASS, StatusBar } from '@app/plugins/status-bar/status-bar';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { standardPluginSuite } from '@test/generic-tests';
import { vi } from 'vitest';

describe('StatusBar', () => {
  beforeEach(() => {
    setupStandardEnvironment();
    StatusBar.resetForTests();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  standardPluginSuite(StatusBar, 'StatusBar');
});

describe('StatusBar behaviour', () => {
  let plugin: StatusBar;

  beforeEach(() => {
    setupStandardEnvironment();
    StatusBar.resetForTests();
    localStorage.clear();
    document.getElementById('status-bar')?.remove();
    plugin = new StatusBar();
    plugin.init();
    EventBus.getInstance().emit(EventBusEvent.uiManagerInit);
    EventBus.getInstance().emit(EventBusEvent.uiManagerFinal);
    EventBus.getInstance().emit(EventBusEvent.splashScreenHidden);
  });

  afterEach(() => {
    plugin.setVisible(true);
    vi.restoreAllMocks();
  });

  it('builds the bar and marks the body while shown', () => {
    expect(document.getElementById('status-bar')).not.toBeNull();
    expect(document.body.classList.contains(STATUS_BAR_BODY_CLASS)).toBe(true);
  });

  it('stays hidden over the loading screen until the user starts the app', () => {
    expect(document.getElementById('loading-screen')).not.toBeNull();
    document.getElementById('status-bar')?.remove();
    StatusBar.resetForTests();
    plugin = new StatusBar();
    (plugin as unknown as { build_: () => void }).build_();
    const bar = document.getElementById('status-bar') as HTMLElement;

    expect(bar.hidden).toBe(true);
    expect(document.body.classList.contains(STATUS_BAR_BODY_CLASS)).toBe(false);
    EventBus.getInstance().emit(EventBusEvent.splashScreenHidden);
    expect(bar.hidden).toBe(false);
    expect(document.body.classList.contains(STATUS_BAR_BODY_CLASS)).toBe(true);
  });

  it('orders items by priority, higher further left', () => {
    StatusBar.addItem({ id: 'T.low', name: 'low', text: 'low', priority: -10 });
    StatusBar.addItem({ id: 'T.high', name: 'high', text: 'high', priority: 1000 });
    const ids = Array.from(document.querySelectorAll('.kt-status-bar-right .kt-status-bar-item')).map((el) => (el as HTMLElement).dataset.itemId);

    expect(ids[0]).toBe('T.high');
    expect(ids[ids.length - 1]).toBe('T.low');
  });

  it('hides an item with empty text and shows it once text is set', () => {
    const handle = StatusBar.addItem({ id: 'T.empty', name: 'empty' });
    const el = document.querySelector('[data-item-id="T.empty"]') as HTMLElement;

    expect(el.hidden).toBe(true);
    handle.setText('now');
    expect(el.hidden).toBe(false);
    expect(el.textContent).toBe('now');
  });

  it('hides and shows the whole bar through palette commands and saves it', () => {
    const [hide, show] = plugin.getCommandPaletteCommands();

    expect(hide.isAvailable?.()).toBe(true);
    expect(show.isAvailable?.()).toBe(false);
    hide.callback();
    expect((document.getElementById('status-bar') as HTMLElement).hidden).toBe(true);
    expect(document.body.classList.contains(STATUS_BAR_BODY_CLASS)).toBe(false);
    expect(show.isAvailable?.()).toBe(true);
    show.callback();
    expect((document.getElementById('status-bar') as HTMLElement).hidden).toBe(false);
  });

  it('lets the user hide one item from the right-click menu', () => {
    StatusBar.addItem({ id: 'T.item', name: 'Item', text: 'x' });
    document.getElementById('status-bar')!.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: 10, clientY: 500 }));
    const row = Array.from(document.querySelectorAll('.kt-status-bar-menu-row')).find((r) => r.textContent === 'Item') as HTMLButtonElement;

    expect(row.getAttribute('aria-checked')).toBe('true');
    row.click();
    expect((document.querySelector('[data-item-id="T.item"]') as HTMLElement).hidden).toBe(true);
    expect(document.querySelector('.kt-status-bar-menu')).toBeNull();
  });

  it('formats latitude and longitude with hemispheres and wraps longitude', () => {
    expect(StatusBar.formatLatLon(38.2149, -71.031)).toBe('38.21°N 71.03°W');
    expect(StatusBar.formatLatLon(-10, 190)).toBe('10.00°S 170.00°W');
  });

  it('does not start the 1 s update timer on phones and starts it when the viewport grows', () => {
    const listeners: Array<() => void> = [];
    const query = { matches: true, addEventListener: (_: string, fn: () => void) => listeners.push(fn) };

    vi.stubGlobal(
      'matchMedia',
      vi.fn(() => query)
    );
    window.matchMedia = globalThis.matchMedia;
    const spy = vi.spyOn(globalThis, 'setInterval');
    const phone = plugin;

    // The standard environment may already have cached its own media query.
    Object.assign(phone, { phoneQuery_: undefined, isPhoneWatched_: false });

    phone.setVisible(false);
    phone.setVisible(true);
    expect(spy.mock.calls.filter(([, ms]) => ms === 1000)).toHaveLength(0);
    expect(listeners.length).toBeGreaterThan(0);

    query.matches = false;
    listeners.forEach((fn) => fn());
    expect(spy.mock.calls.filter(([, ms]) => ms === 1000)).toHaveLength(1);

    query.matches = true;
    listeners.forEach((fn) => fn());
    phone.setVisible(false);
    vi.unstubAllGlobals();
  });

  it('removes outside-click listeners of a menu closed before its timeout fired', () => {
    vi.useFakeTimers();
    const add = vi.spyOn(document, 'addEventListener');
    const bar = document.getElementById('status-bar')!;

    bar.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: 10, clientY: 500 }));
    bar.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: 20, clientY: 500 }));
    vi.runAllTimers();
    const pointerDownListeners = add.mock.calls.filter(([type]) => type === 'pointerdown');

    expect(pointerDownListeners).toHaveLength(1);
    vi.useRealTimers();
  });
});
