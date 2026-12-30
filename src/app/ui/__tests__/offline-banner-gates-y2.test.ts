import { OfflineBanner } from '@app/app/ui/offline-banner';
import '@app/settings/settings';
import { settingsManager } from '@app/engine/core/engine-settings';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@app/engine/locales/keys', () => ({
  t7e: (key: string) => key,
}));

const box = (width: number, height: number) => ({ width, height, top: 0, left: 0, right: width, bottom: height, x: 0, y: 0, toJSON: () => ({}) });

describe('OfflineBanner menu yielding (gates y2)', () => {
  let b: OfflineBanner;
  let rafCallbacks: FrameRequestCallback[];
  let observe: (mutations: unknown[]) => void;

  const flushFrame = () => {
    const cbs = rafCallbacks;

    rafCallbacks = [];
    cbs.forEach((cb) => cb(0));
  };
  const addMenu = (rectSize: ReturnType<typeof box>, style = '') => {
    const menu = document.createElement('div');

    menu.className = 'side-menu-parent';
    menu.setAttribute('style', style);
    document.body.appendChild(menu);
    vi.spyOn(menu, 'getBoundingClientRect').mockReturnValue(rectSize);

    return menu;
  };

  beforeEach(() => {
    document.body.innerHTML = '';
    rafCallbacks = [];
    vi.stubGlobal('Element', window.Element);
    vi.stubGlobal(
      'MutationObserver',
      class {
        constructor(cb: (mutations: unknown[]) => void) {
          observe = cb;
        }
        observe() {}
        disconnect() {}
      }
    );
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    vi.spyOn(globalThis, 'requestAnimationFrame').mockImplementation((cb: FrameRequestCallback) => rafCallbacks.push(cb));
    b = new OfflineBanner();
    b.init();
  });

  afterEach(() => {
    b.destroy();
    vi.restoreAllMocks();
  });

  const banner = () => document.getElementById('kt-offline-banner')!;

  it("shows the app's own text, or no banner for an empty one", () => {
    const show = (text: string | null) => {
      settingsManager.offlineBannerText = text;
      window.dispatchEvent(new Event('offline'));

      return banner().hidden ? null : banner().querySelector('.kt-offline-banner-message')!.textContent;
    };

    try {
      expect(show('You are offline.')).toBe('You are offline.');
      expect(show('')).toBeNull();
      vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true);
      expect(show('You are offline.')).toBeNull();
      vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    } finally {
      expect(show(null)).toBe('offlineBanner.message');
    }
  });

  it('steps aside on a phone-width viewport while a side menu is open', () => {
    vi.spyOn(window, 'innerWidth', 'get').mockReturnValue(400);
    addMenu(box(300, 500));

    window.dispatchEvent(new Event('resize'));
    flushFrame();

    expect(banner().classList.contains('kt-offline-banner--behind-menu')).toBe(true);
  });

  it('stays in place when the only menu is display:none, visibility:hidden or empty', () => {
    vi.spyOn(window, 'innerWidth', 'get').mockReturnValue(400);
    addMenu(box(300, 500), 'display:none');
    addMenu(box(300, 500), 'visibility:hidden');
    addMenu(box(0, 0));

    window.dispatchEvent(new Event('resize'));
    flushFrame();

    expect(banner().classList.contains('kt-offline-banner--behind-menu')).toBe(false);
  });

  it('does not yield on a wide viewport even with an open menu', () => {
    vi.spyOn(window, 'innerWidth', 'get').mockReturnValue(1400);
    addMenu(box(300, 500));

    window.dispatchEvent(new Event('resize'));
    flushFrame();

    expect(banner().classList.contains('kt-offline-banner--behind-menu')).toBe(false);
  });

  it('coalesces repeated resizes into one animation frame', () => {
    window.dispatchEvent(new Event('resize'));
    window.dispatchEvent(new Event('resize'));

    expect(rafCallbacks).toHaveLength(1);
  });

  it('re-syncs when a side menu attribute changes', () => {
    vi.spyOn(window, 'innerWidth', 'get').mockReturnValue(400);
    const menu = addMenu(box(300, 500));

    observe([{ target: menu }]);

    expect(rafCallbacks).toHaveLength(1);
    flushFrame();
    expect(banner().classList.contains('kt-offline-banner--behind-menu')).toBe(true);
  });

  it('ignores attribute changes on unrelated elements', () => {
    observe([{ target: document.createElement('div') }, { target: document.createTextNode('t') }]);

    expect(rafCallbacks).toHaveLength(0);
  });
});
