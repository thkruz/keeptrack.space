import { vi } from 'vitest';
import { KtTabs } from '../kt-tabs';
import { initSideMenuTabs, selectSideMenuTab, updateSideMenuTabIndicator } from '../side-menu-tabs';

describe('updateSideMenuTabIndicator', () => {
  let tabsEl: HTMLElement;
  let width: number;
  let update: ReturnType<typeof vi.fn>;
  let frames: FrameRequestCallback[];

  const runFrames = () => {
    while (frames.length > 0) {
      frames.shift()!(0);
    }
  };

  beforeEach(() => {
    tabsEl = document.createElement('ul');
    tabsEl.id = 'tabs-under-test';
    document.body.appendChild(tabsEl);
    width = 300;
    vi.spyOn(tabsEl, 'getBoundingClientRect').mockImplementation(() => ({ width }) as DOMRect);
    update = vi.fn();
    vi.spyOn(KtTabs, 'getInstance').mockReturnValue({ updateTabIndicator: update } as never);
    frames = [];
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => frames.push(cb));
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    tabsEl.remove();
  });

  it('does not measure synchronously, and coalesces repeated calls into one update', () => {
    updateSideMenuTabIndicator('tabs-under-test');
    updateSideMenuTabIndicator('tabs-under-test');

    expect(update).not.toHaveBeenCalled();
    expect(tabsEl.getBoundingClientRect).not.toHaveBeenCalled();
    runFrames();
    expect(update).toHaveBeenCalledTimes(1);
  });

  it('skips when the width is unchanged, updates when it changes, and skips while hidden', () => {
    updateSideMenuTabIndicator('tabs-under-test');
    runFrames();
    updateSideMenuTabIndicator('tabs-under-test');
    runFrames();
    expect(update).toHaveBeenCalledTimes(1);

    width = 0;
    updateSideMenuTabIndicator('tabs-under-test');
    runFrames();
    expect(update).toHaveBeenCalledTimes(1);

    width = 300;
    updateSideMenuTabIndicator('tabs-under-test');
    runFrames();
    expect(update).toHaveBeenCalledTimes(2);
  });
});

describe('initSideMenuTabs', () => {
  let observed: Element[];
  let roCallback: ResizeObserverCallback | null;

  beforeEach(() => {
    vi.restoreAllMocks();
    observed = [];
    roCallback = null;
    document.body.innerHTML = '<div id="wrap"><ul class="tabs" id="init-tabs"><li class="tab"><a>One</a></li></ul><p id="gap">gap</p></div>';
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(cb: ResizeObserverCallback) {
          roCallback = cb;
        }

        observe(el: Element) {
          observed.push(el);
        }
      }
    );
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    document.body.innerHTML = '';
  });

  it('does nothing when the tab bar does not exist', () => {
    const init = vi.spyOn(KtTabs, 'init').mockReturnValue(undefined as never);

    initSideMenuTabs('missing-tabs');
    expect(init).not.toHaveBeenCalled();
    expect(observed).toHaveLength(0);
  });

  it('initialises KtTabs, observes the bar and refreshes the indicator on resize', () => {
    const tabsEl = document.getElementById('init-tabs') as HTMLElement;
    const init = vi.spyOn(KtTabs, 'init').mockReturnValue(undefined as never);
    const update = vi.fn();

    vi.spyOn(KtTabs, 'getInstance').mockReturnValue({ updateTabIndicator: update } as never);
    initSideMenuTabs('init-tabs');
    expect(init).toHaveBeenCalledWith(tabsEl);
    expect(observed).toEqual([tabsEl]);
    roCallback?.([{ contentRect: { width: 250 } } as ResizeObserverEntry], {} as ResizeObserver);
    expect(update).toHaveBeenCalledTimes(1);
  });

  it('falls back to the measured width when the entry list is empty', () => {
    const tabsEl = document.getElementById('init-tabs') as HTMLElement;
    const update = vi.fn();

    vi.spyOn(KtTabs, 'init').mockReturnValue(undefined as never);
    vi.spyOn(KtTabs, 'getInstance').mockReturnValue({ updateTabIndicator: update } as never);
    vi.spyOn(tabsEl, 'getBoundingClientRect').mockReturnValue({ width: 321 } as DOMRect);
    initSideMenuTabs('init-tabs');
    roCallback?.([], {} as ResizeObserver);
    expect(update).toHaveBeenCalledTimes(1);
  });

  it('works without ResizeObserver', () => {
    vi.stubGlobal('ResizeObserver', undefined);
    const init = vi.spyOn(KtTabs, 'init').mockReturnValue(undefined as never);

    init.mockClear();
    initSideMenuTabs('init-tabs');
    expect(init).toHaveBeenCalledTimes(1);
    expect(observed).toHaveLength(0);
  });
});

describe('selectSideMenuTab', () => {
  afterEach(() => {
    document.body.innerHTML = '';
  });

  it('switches the named bar to a panel and ignores a missing bar or one without an instance', () => {
    document.body.innerHTML =
      '<ul class="tabs" id="sel-tabs"><li class="tab"><a href="#sp1" class="active">1</a></li><li class="tab"><a href="#sp2">2</a></li></ul><div id="sp1"></div><div id="sp2"></div><ul id="bare"></ul>';
    const bar = document.getElementById('sel-tabs') as HTMLElement;

    KtTabs.init(bar);
    selectSideMenuTab('missing', 'sp2');
    selectSideMenuTab('bare', 'sp2');
    selectSideMenuTab('sel-tabs', 'sp2');
    expect(document.getElementById('sp2')?.style.display).toBe('block');
    KtTabs.getInstance(bar)?.destroy();
  });
});
