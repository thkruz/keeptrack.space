import { SatSelection } from '@app/app/ui/sat-selection';
import { PluginRegistry } from '@app/engine/core/plugin-registry';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { EventBus } from '@app/engine/events/event-bus';
import { EventBusEvent } from '@app/engine/events/event-bus-events';
import { t7e } from '@app/engine/locales/keys';
import { EpochAge } from '@app/plugins/epoch-age/epoch-age';
import { SelectSatManager } from '@app/plugins/select-sat-manager/select-sat-manager';
import { Satellite, TleLine1, TleLine2 } from '@ootk/src/main';
import { mockSelection } from '@test/environment/selection-requests';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { standardPluginSuite } from '@test/generic-tests';
import { vi } from 'vitest';

// Canonical Vallado SGP4 ISS test TLE. Epoch 08264.51782528 = 2008 day 264.51782528, i.e.
// 263.51782528 days after 2008-01-01T00:00Z (closed form, independent of ootk).
const TLE1 = '1 25544U 98067A   08264.51782528 -.00002182  00000-0 -11606-4 0  2927' as TleLine1;
const TLE2 = '2 25544  51.6416 247.4627 0006703 130.5360 325.0288 15.72125391563537' as TleLine2;
const EPOCH_MS = Date.UTC(2008, 0, 1) + 263.51782528 * 86400e3;
const DAY = 86400e3;

describe('EpochAge', () => {
  beforeEach(() => {
    setupStandardEnvironment([SelectSatManager]);
  });

  standardPluginSuite(EpochAge, 'EpochAge');
});

describe('EpochAge behavior', () => {
  let plugin: EpochAge;
  let selected: Satellite | null;
  let toastSpy: ReturnType<typeof vi.spyOn>;

  const setSimTime = (ms: number): void => {
    ServiceLocator.getTimeManager().simulationTimeObj = new Date(ms);
    EventBus.getInstance().emit(EventBusEvent.staticOffsetChange, 0);
  };
  const badge = (): HTMLElement => document.getElementById(EpochAge.BADGE_ID) as HTMLElement;

  beforeEach(() => {
    setupStandardEnvironment([SelectSatManager]);
    // An earlier test's unstubAllGlobals removes the setup-provided rAF
    if (typeof requestAnimationFrame === 'undefined') {
      vi.stubGlobal(
        'requestAnimationFrame',
        vi.fn(() => 1)
      );
    }
    settingsManager.isShowEpochAge = true;
    selected = new Satellite({ id: 0, tle1: TLE1, tle2: TLE2 });
    mockSelection({ primarySatObj: selected });
    toastSpy = vi.spyOn(ServiceLocator.getUiManager(), 'toast').mockImplementation(() => undefined);

    plugin = new EpochAge();
    plugin.init();
    EventBus.getInstance().emit(EventBusEvent.uiManagerInit);
  });

  afterEach(() => {
    document.getElementById(EpochAge.BADGE_ID)?.remove();
    vi.restoreAllMocks();
  });

  it('shows the low badge 10 days after the epoch and hides it at the epoch', () => {
    ServiceLocator.getTimeManager().simulationTimeObj = new Date(EPOCH_MS + 10 * DAY);
    EventBus.getInstance().emit(EventBusEvent.selectSatData, selected as Satellite, 0);

    expect(badge().style.display).toBe('');
    expect(badge().dataset.level).toBe('low');
    expect(badge().textContent).toBe(t7e('plugins.EpochAge.badge.low').replace('{days}', '+10.0 d'));

    setSimTime(EPOCH_MS);

    expect(badge().style.display).toBe('none');
    expect(badge().dataset.level).toBeUndefined();
  });

  it('does not read layout when placing the badge with no side menu open', () => {
    ServiceLocator.getTimeManager().simulationTimeObj = new Date(EPOCH_MS + 10 * DAY);
    EventBus.getInstance().emit(EventBusEvent.selectSatData, selected as Satellite, 0);
    const rectSpy = vi.spyOn(Element.prototype, 'getBoundingClientRect');

    (plugin as unknown as { placeBadge_(): void }).placeBadge_();
    setSimTime(EPOCH_MS + 11 * DAY);

    expect(rectSpy).not.toHaveBeenCalled();
  });

  it('defers placement out of the selection path, and skips it when the badge is unchanged', () => {
    const menu = document.createElement('div');

    menu.className = 'side-menu-parent';
    menu.style.display = 'block';
    document.body.appendChild(menu);
    const rectSpy = vi.spyOn(Element.prototype, 'getBoundingClientRect');
    const rafSpy = vi.fn(() => 1);

    vi.stubGlobal('requestAnimationFrame', rafSpy);

    // A placement queued by init (real rAF never ran under test) must not mask the one asserted here.
    (plugin as unknown as { isPlaceQueued_: boolean }).isPlaceQueued_ = false;

    ServiceLocator.getTimeManager().simulationTimeObj = new Date(EPOCH_MS + 10 * DAY);
    EventBus.getInstance().emit(EventBusEvent.selectSatData, selected as Satellite, 0);

    expect(rectSpy).not.toHaveBeenCalled();
    expect(rafSpy).toHaveBeenCalledTimes(1);

    // Same text and level again: no write, no new placement request.
    EventBus.getInstance().emit(EventBusEvent.selectSatData, selected as Satellite, 0);
    expect(rafSpy).toHaveBeenCalledTimes(1);
    menu.remove();
    vi.unstubAllGlobals();
  });

  it('mounts the badge inside #ui-wrapper so side menus (same stacking context) cover it', () => {
    document.getElementById(EpochAge.BADGE_ID)?.remove();
    let wrapper = document.getElementById('ui-wrapper');

    if (!wrapper) {
      wrapper = document.createElement('div');
      wrapper.id = 'ui-wrapper';
      document.body.appendChild(wrapper);
    }
    // Recreate the badge: createBadge_ ran at beforeEach with no #ui-wrapper in the document
    (plugin as unknown as { badge_: HTMLElement | null }).badge_ = null;
    (plugin as unknown as { createBadge_: () => void }).createBadge_();

    expect(badge().parentElement).toBe(wrapper);
  });

  it('toasts once per satellite when the age crosses 14 days', () => {
    EventBus.getInstance().emit(EventBusEvent.selectSatData, selected as Satellite, 0);
    setSimTime(EPOCH_MS + 10 * DAY);
    expect(toastSpy).not.toHaveBeenCalled();

    setSimTime(EPOCH_MS + 15 * DAY);
    expect(toastSpy).toHaveBeenCalledTimes(1);
    expect(toastSpy).toHaveBeenCalledWith(t7e('plugins.EpochAge.toast.poor'), expect.anything(), true);
    expect(badge().dataset.level).toBe('poor');

    // Back under, then over again: no second toast for the same sccNum.
    setSimTime(EPOCH_MS + 10 * DAY);
    setSimTime(EPOCH_MS + 15 * DAY);
    expect(toastSpy).toHaveBeenCalledTimes(1);
  });

  it('treats time before the epoch symmetrically', () => {
    EventBus.getInstance().emit(EventBusEvent.selectSatData, selected as Satellite, 0);
    setSimTime(EPOCH_MS - 5 * DAY);

    expect(badge().dataset.level).toBe('caution');
    expect(badge().textContent).toContain('-5.0 d');
  });

  it('hides the badge when nothing is selected or the setting is off', () => {
    setSimTime(EPOCH_MS + 10 * DAY);
    expect(badge().dataset.level).toBe('low');

    settingsManager.isShowEpochAge = false;
    plugin.refresh();
    expect(badge().style.display).toBe('none');

    settingsManager.isShowEpochAge = true;
    selected = null;
    SatSelection.getInstance().primarySatObj = null as never;
    plugin.refresh();
    expect(badge().style.display).toBe('none');
  });

  describe('ticker', () => {
    const tick = (): unknown => (plugin as unknown as { tickTimer_: unknown }).tickTimer_;
    const update = (rate: number): void => (plugin as unknown as { updateTicker_(r: number): void }).updateTicker_(rate);

    afterEach(() => {
      update(0);
      vi.useRealTimers();
    });

    it('starts a once-per-second refresh while time moves and stops it at rate zero', () => {
      vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
      const refresh = vi.spyOn(plugin, 'refresh');

      update(1);
      expect(tick()).not.toBeNull();
      vi.advanceTimersByTime(EpochAge.TICK_MS * 3);
      expect(refresh).toHaveBeenCalledTimes(3);
      update(0);
      expect(tick()).toBeNull();
      vi.advanceTimersByTime(EpochAge.TICK_MS * 3);
      expect(refresh).toHaveBeenCalledTimes(3);
    });

    it('does not start a second timer, and ignores a stop with none running', () => {
      vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
      update(0);
      expect(tick()).toBeNull();
      update(2);
      const first = tick();

      update(-1);
      expect(tick()).toBe(first);
    });

    it('is driven by propRateChanged', () => {
      vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
      EventBus.getInstance().emit(EventBusEvent.propRateChanged, 5);
      expect(tick()).not.toBeNull();
      EventBus.getInstance().emit(EventBusEvent.propRateChanged, 0);
      expect(tick()).toBeNull();
    });
  });

  describe('placeBadge_', () => {
    const place = (): void => (plugin as unknown as { placeBadge_(): void }).placeBadge_();
    let menu: HTMLElement;
    const origWidth = window.innerWidth;
    const setWidth = (w: number): void => {
      Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value: w });
    };

    const openMenu = (left: number, right: number): void => {
      menu = document.createElement('div');
      menu.className = 'side-menu-parent';
      menu.style.display = 'block';
      document.body.appendChild(menu);
      vi.spyOn(menu, 'getBoundingClientRect').mockReturnValue({ left, right, width: right - left } as DOMRect);
    };

    beforeEach(() => {
      setSimTime(EPOCH_MS + 10 * DAY);
      Object.defineProperty(badge(), 'offsetWidth', { configurable: true, value: 200 });
      setWidth(1200);
    });
    afterEach(() => {
      menu?.remove();
      setWidth(origWidth);
    });

    it('does nothing for a hidden badge', () => {
      badge().style.display = 'none';
      badge().style.left = '50px';
      openMenu(0, 900);
      place();
      expect(badge().style.left).toBe('50px');
    });

    it('resets an offset when no menu is open or the viewport is narrow', () => {
      badge().style.left = '300px';
      place();
      expect(badge().style.left).toBe('');
      openMenu(0, 900);
      setWidth(600);
      badge().style.left = '300px';
      place();
      expect(badge().style.left).toBe('');
    });

    it('moves the badge into the free strip right of a wide open menu', () => {
      openMenu(0, 700);
      place();
      // menusRight 700 + 12 + half the 200 px badge
      expect(badge().style.left).toBe('812px');
    });

    it('keeps the centred spot when the menu does not reach the badge', () => {
      openMenu(0, 300);
      badge().style.left = '10px';
      place();
      expect(badge().style.left).toBe('');
    });

    it('ignores menus that are zero-width or start right of the centre', () => {
      openMenu(700, 1100);
      place();
      expect(badge().style.left).toBe('');
      menu.remove();
      openMenu(0, 0);
      place();
      expect(badge().style.left).toBe('');
    });
  });
});
