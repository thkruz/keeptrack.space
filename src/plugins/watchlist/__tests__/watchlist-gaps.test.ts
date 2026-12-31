import { SensorMath } from '@app/app/sensors/sensor-math';
import { ToastMsgType } from '@app/engine/core/interfaces';
import { PluginRegistry } from '@app/engine/core/plugin-registry';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { EventBus } from '@app/engine/events/event-bus';
import { EventBusEvent } from '@app/engine/events/event-bus-events';
import { lineManagerInstance } from '@app/engine/rendering/line-manager';
import { SensorToSatLine } from '@app/engine/rendering/line-manager/sensor-to-sat-line';
import { getEl } from '@app/engine/utils/get-el';
import { PersistenceManager } from '@app/engine/utils/persistence-manager';
import { SatInfoBox } from '@app/plugins/sat-info-box/sat-info-box';
import { SelectSatManager } from '@app/plugins/select-sat-manager/select-sat-manager';
import { TopMenu } from '@app/plugins/top-menu/top-menu';
import { WatchlistPlugin } from '@app/plugins/watchlist/watchlist';
import { WatchlistOverlay } from '@app/plugins/watchlist/watchlist-overlay';
import { defaultSat, defaultSensor } from '@test/environment/apiMocks';
import { mockSelection } from '@test/environment/selection-requests';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { websiteInit } from '@test/generic-tests';
import { vi } from 'vitest';

/* eslint-disable @typescript-eslint/no-explicit-any */

describe('WatchlistPlugin gaps', () => {
  let plugin: any;
  let toast: ReturnType<typeof vi.fn>;
  let doSearch: ReturnType<typeof vi.fn>;
  let calcColors: ReturnType<typeof vi.fn>;
  let removeInView: ReturnType<typeof vi.fn>;
  let lineManager: { lines: any[] };

  beforeEach(() => {
    setupStandardEnvironment([SelectSatManager, SatInfoBox]);
    plugin = new WatchlistPlugin();
    websiteInit(plugin);
    toast = vi.fn();
    doSearch = vi.fn();
    calcColors = vi.fn();
    removeInView = vi.fn();
    lineManager = { lines: [] };
    vi.spyOn(ServiceLocator, 'getUiManager').mockReturnValue({ toast, doSearch, searchManager: {} } as never);
    vi.spyOn(ServiceLocator, 'getColorSchemeManager').mockReturnValue({ calculateColorBuffers: calcColors } as never);
    vi.spyOn(ServiceLocator, 'getOrbitManager').mockReturnValue({ removeInViewOrbit: removeInView, addInViewOrbit: vi.fn() } as never);
    vi.spyOn(ServiceLocator, 'getLineManager').mockReturnValue(lineManager as never);
    const catalog = ServiceLocator.getCatalogManager();

    catalog.getSat = vi.fn(() => defaultSat) as never;
    catalog.getObject = vi.fn(() => defaultSat) as never;
    catalog.sccNum2Id = vi.fn(() => 5) as never;
    plugin.watchlistList = [];
    vi.spyOn(plugin, 'updateWatchlist').mockImplementation(() => undefined);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe('context menu', () => {
    it('relabels the entry depending on membership and ignores non-satellite targets', () => {
      document.body.insertAdjacentHTML('beforeend', '<li id="watchlist-rmb"><a href="#">initial</a></li>');
      const a = getEl('watchlist-rmb')!.querySelector('a')!;
      const sat = Object.create((defaultSat as any).constructor.prototype);

      vi.spyOn(plugin, 'isOnWatchlist').mockReturnValue(false);
      plugin.onContextMenuOpen({ target: sat, targetId: 1 });
      const addLabel = a.textContent;

      expect(addLabel).not.toBe('initial');
      (plugin.isOnWatchlist as any).mockReturnValue(true);
      plugin.onContextMenuOpen({ target: sat, targetId: 1 });
      expect(a.textContent).not.toBe(addLabel);
      a.textContent = 'initial';
      plugin.onContextMenuOpen({ target: {}, targetId: 1 });
      expect(a.textContent).toBe('initial');
    });

    it('adds or removes the clicked satellite and ignores other targets and bad ids', () => {
      const add = vi.spyOn(plugin, 'addSat').mockImplementation(() => undefined);
      const remove = vi.spyOn(plugin, 'removeSat').mockImplementation(() => undefined);
      const onList = vi.spyOn(plugin, 'isOnWatchlist').mockReturnValue(false);

      plugin.onContextMenuAction('other', 3);
      plugin.onContextMenuAction('watchlist-rmb', undefined);
      plugin.onContextMenuAction('watchlist-rmb', -1);
      expect(add).not.toHaveBeenCalled();
      plugin.onContextMenuAction('watchlist-rmb', 3);
      expect(add).toHaveBeenCalledWith(3);
      onList.mockReturnValue(true);
      plugin.onContextMenuAction('watchlist-rmb', 4);
      expect(remove).toHaveBeenCalledWith(4);
    });
  });

  describe('addHtml top menu notification', () => {
    it('inserts the top-menu button and toggles the menu from it', () => {
      settingsManager.isWatchlistTopMenuNotification = true;
      document.body.insertAdjacentHTML('beforeend', `<ul id="${TopMenu.TOP_RIGHT_ID}"></ul>`);
      const open = vi.spyOn(plugin, 'openSideMenu').mockImplementation(() => undefined);
      const close = vi.spyOn(plugin, 'closeSideMenu').mockImplementation(() => undefined);
      const cb = vi.spyOn(plugin, 'bottomIconCallback').mockImplementation(() => undefined);

      EventBus.getInstance().emit(EventBusEvent.uiManagerInit);
      expect(getEl('top-menu-watchlist-btn', true)).not.toBeNull();
      EventBus.getInstance().emit(EventBusEvent.uiManagerFinal);

      plugin.isMenuButtonActive = false;
      getEl('top-menu-watchlist-btn')!.click();
      expect(open).toHaveBeenCalledTimes(1);
      expect(cb).toHaveBeenCalledTimes(1);
      plugin.isMenuButtonActive = true;
      getEl('top-menu-watchlist-btn')!.click();
      expect(close).toHaveBeenCalledTimes(1);
      expect(open).toHaveBeenCalledTimes(1);
      settingsManager.isWatchlistTopMenuNotification = false;
    });

    it('adds nothing when the notification setting is off', () => {
      settingsManager.isWatchlistTopMenuNotification = false;
      document.body.insertAdjacentHTML('beforeend', `<ul id="${TopMenu.TOP_RIGHT_ID}"></ul>`);
      EventBus.getInstance().emit(EventBusEvent.uiManagerInit);
      expect(getEl('top-menu-watchlist-btn', true)).toBeNull();
    });
  });

  describe('onCruncherReady_', () => {
    it('loads the persisted list', async () => {
      vi.spyOn(PersistenceManager.getInstance(), 'getItem').mockReturnValue('["25544"]');
      const create = vi.spyOn(plugin, 'createNewWatchlist').mockReturnValue([{ id: 1, inView: false }]);

      await plugin.onCruncherReady_();
      expect(create).toHaveBeenCalledWith('["25544"]');
      expect(plugin.updateWatchlist).toHaveBeenCalledWith({ updateWatchlistList: [{ id: 1, inView: false }], isSkipSearch: true });
    });

    it('does nothing for an empty or missing list online', async () => {
      const get = vi.spyOn(PersistenceManager.getInstance(), 'getItem');

      settingsManager.offlineMode = false;
      get.mockReturnValue('[]');
      await plugin.onCruncherReady_();
      get.mockReturnValue(null);
      await plugin.onCruncherReady_();
      expect(plugin.updateWatchlist).not.toHaveBeenCalled();
    });

    it('bootstraps the default list from disk offline and tolerates a failed fetch', async () => {
      vi.spyOn(PersistenceManager.getInstance(), 'getItem').mockReturnValue(null);
      settingsManager.offlineMode = true;
      const create = vi.spyOn(plugin, 'createNewWatchlist').mockReturnValue([]);
      const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue({ text: () => Promise.resolve('["1"]') } as never);

      await plugin.onCruncherReady_();
      expect(fetchSpy.mock.calls[0][0]).toContain('tle/watchlist.json');
      expect(create).toHaveBeenCalledWith('["1"]');

      fetchSpy.mockRejectedValue(new Error('offline'));
      create.mockClear();
      await plugin.onCruncherReady_();
      expect(create).not.toHaveBeenCalled();
      settingsManager.offlineMode = false;
    });
  });

  describe('createNewWatchlist', () => {
    it('resolves saved numbers to catalogue ids and toasts the count', () => {
      vi.spyOn(plugin, 'unserialize').mockReturnValue(['25544', '5']);
      const result = plugin.createNewWatchlist('x');

      expect(result).toEqual([
        { id: defaultSat.id, inView: false },
        { id: defaultSat.id, inView: false },
      ]);
      expect(toast).toHaveBeenCalledTimes(1);
      expect(toast.mock.calls[0][0]).toContain('2');
    });

    it('returns an empty list without a toast for an empty save', () => {
      vi.spyOn(plugin, 'unserialize').mockReturnValue([]);
      expect(plugin.createNewWatchlist('[]')).toEqual([]);
      expect(toast).not.toHaveBeenCalled();
    });

    it('rejects the whole list when one object is missing', () => {
      vi.spyOn(plugin, 'unserialize').mockReturnValue(['1', '2']);
      (ServiceLocator.getCatalogManager().getObject as any) = vi.fn().mockReturnValueOnce(defaultSat).mockReturnValueOnce(null);
      expect(plugin.createNewWatchlist('x')).toEqual([]);
      expect(toast.mock.calls.some((c: any) => c[1] === ToastMsgType.normal)).toBe(false);
    });
  });

  describe('onFileChanged_', () => {
    it('throws for a null event', () => {
      expect(() => plugin.onFileChanged_(null)).toThrow('evt is null');
    });

    it('reads the first file as text and prevents the default', () => {
      const readAsText = vi.fn();
      vi.stubGlobal('FileReader', function (this: any) {
        this.readAsText = readAsText;
      });
      const file = new File(['["1"]'], 'w.json');
      const preventDefault = vi.fn();

      plugin.onFileChanged_({ target: { files: [file] }, preventDefault });
      expect(readAsText).toHaveBeenCalledWith(file);
      expect(preventDefault).toHaveBeenCalledTimes(1);
      readAsText.mockClear();
      plugin.onFileChanged_({ target: { files: [] }, preventDefault });
      expect(readAsText).not.toHaveBeenCalled();
      vi.unstubAllGlobals();
    });

    it('does nothing when FileReader is unavailable', () => {
      const original = window.FileReader;
      const preventDefault = vi.fn();

      (window as any).FileReader = undefined;
      plugin.onFileChanged_({ target: { files: [] }, preventDefault });
      window.FileReader = original;
      expect(preventDefault).not.toHaveBeenCalled();
    });
  });

  describe('removeSat', () => {
    const line = (id: number): any => Object.assign(Object.create(SensorToSatLine.prototype), { sat: { id }, isGarbage: false });

    it('ignores ids that are not on the list', () => {
      plugin.watchlistList = [{ id: 1, inView: false }];
      plugin.removeSat(9);
      expect(plugin.watchlistList).toHaveLength(1);
      expect(removeInView).not.toHaveBeenCalled();
    });

    it('removes the entry, garbage-marks only its sensor line, emits, and resets the search when empty', () => {
      const other = line(2);
      const mine = line(1);
      const emit = vi.spyOn(EventBus.getInstance(), 'emit');

      plugin.watchlistList = [{ id: 1, inView: false }];
      lineManager.lines = [mine, other, {}];
      plugin.isFilterActive = false;
      plugin.removeSat(1);
      expect(plugin.watchlistList).toEqual([]);
      expect(removeInView).toHaveBeenCalledWith(1);
      expect(mine.isGarbage).toBe(true);
      expect(other.isGarbage).toBe(false);
      expect(emit).toHaveBeenCalledWith(EventBusEvent.onWatchlistRemove, []);
      expect(doSearch).toHaveBeenCalledWith('');
      expect(calcColors).toHaveBeenCalledWith(true);
    });

    it('turns the filter off instead of searching when it was active', () => {
      const setFilter = vi.spyOn(plugin, 'setFilterActive').mockImplementation(() => undefined);

      plugin.watchlistList = [{ id: 1, inView: false }];
      plugin.isFilterActive = true;
      plugin.removeSat(1);
      expect(setFilter).toHaveBeenCalledWith(false);
      expect(doSearch).not.toHaveBeenCalled();
    });

    it('leaves the search alone while entries remain', () => {
      plugin.watchlistList = [
        { id: 1, inView: false },
        { id: 2, inView: false },
      ];
      plugin.removeSat(1);
      expect(plugin.watchlistList).toEqual([{ id: 2, inView: false }]);
      expect(doSearch).not.toHaveBeenCalled();
    });
  });

  describe('onAddEvent_', () => {
    beforeEach(() => {
      document.body.insertAdjacentHTML('beforeend', '<input id="watchlist-new" />');
    });

    it('splits the input, skips unknown numbers, sorts by sccNum and clears the box', () => {
      const addSat = vi.spyOn(plugin, 'addSat').mockImplementation((id: number) => {
        plugin.watchlistList.push({ id, inView: false });
      });
      const ids: Record<string, number> = { 30: 30, 4: 4 };

      (ServiceLocator.getCatalogManager().sccNum2Id as any) = vi.fn((s: string) => ids[s] ?? null);
      (ServiceLocator.getCatalogManager().getSat as any) = vi.fn((id: number) => ({ sccNum: String(id) }));
      vi.spyOn(console, 'warn').mockImplementation(() => undefined);
      (getEl('watchlist-new') as HTMLInputElement).value = ' 30, 4 ,, 999 ';
      plugin.onAddEvent_();
      expect(addSat.mock.calls.map((c: any) => c[0])).toEqual([30, 4]);
      expect(plugin.watchlistList.map((e: any) => e.id)).toEqual([4, 30]);
      expect(plugin.updateWatchlist).toHaveBeenCalledTimes(1);
      expect((getEl('watchlist-new') as HTMLInputElement).value).toBe('');
    });

    it('keeps order when a catalogue lookup fails during sorting', () => {
      plugin.watchlistList = [
        { id: 7, inView: false },
        { id: 3, inView: false },
      ];
      (ServiceLocator.getCatalogManager().getSat as any) = vi.fn(() => null);
      (getEl('watchlist-new') as HTMLInputElement).value = '';
      plugin.onAddEvent_();
      expect(plugin.watchlistList.map((e: any) => e.id)).toEqual([7, 3]);
    });
  });

  describe('clear', () => {
    it('garbage-marks sensor lines, removes in-view orbits and empties the list', () => {
      const mine = Object.assign(Object.create(SensorToSatLine.prototype), { isGarbage: false });
      const setFilter = vi.spyOn(plugin, 'setFilterActive').mockImplementation(() => undefined);

      plugin.watchlistList = [
        { id: 1, inView: true },
        { id: 2, inView: false },
      ];
      lineManager.lines = [mine, {}];
      plugin.isFilterActive = true;
      plugin.clear();
      expect(setFilter).toHaveBeenCalledWith(false);
      expect(removeInView.mock.calls.map((c: any) => c[0])).toEqual([1, 2]);
      expect(mine.isGarbage).toBe(true);
      expect(plugin.updateWatchlist).toHaveBeenCalledWith({ updateWatchlistList: [], isSkipSearch: true });
    });

    it('does not touch the filter when it was off', () => {
      const setFilter = vi.spyOn(plugin, 'setFilterActive').mockImplementation(() => undefined);

      plugin.isFilterActive = false;
      plugin.clear();
      expect(setFilter).not.toHaveBeenCalled();
    });
  });
});

describe('WatchlistOverlay gaps', () => {
  let overlay: any;
  let watchlist: any;
  let toast: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    setupStandardEnvironment([WatchlistPlugin, SelectSatManager]);
    overlay = new WatchlistOverlay();
    websiteInit(overlay);
    watchlist = PluginRegistry.getPlugin(WatchlistPlugin);
    toast = vi.fn();
    vi.spyOn(ServiceLocator, 'getUiManager').mockReturnValue({ toast } as never);
    vi.spyOn(ServiceLocator, 'getSoundManager').mockReturnValue({ play: vi.fn(), stop: vi.fn() } as never);
    ServiceLocator.getSensorManager().currentSensors = [defaultSensor] as never;
    ServiceLocator.getDotsManager().inViewData = new Int8Array(100) as never;
    if (!getEl('info-overlay-menu', true)) {
      document.body.insertAdjacentHTML('beforeend', '<div id="info-overlay-menu" class="start-hidden"><div id="info-overlay-content"></div></div>');
    }
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe('onBottomIconClick', () => {
    it('opens the overlay and starts the timer when there are entries', () => {
      overlay.isMenuButtonActive = true;
      vi.spyOn(overlay, 'verifySensorSelected').mockReturnValue(true);
      watchlist.watchlistList = [{ id: 1, inView: false }];
      const open = vi.spyOn(overlay, 'openOverlayMenu_').mockImplementation(() => undefined);
      const start = vi.spyOn(overlay, 'startRecalcTimer_').mockImplementation(() => undefined);

      overlay.onBottomIconClick();
      expect(open).toHaveBeenCalledTimes(1);
      expect(start).toHaveBeenCalledTimes(1);
      expect(getEl('info-overlay-menu')!.classList.contains('start-hidden')).toBe(false);
    });

    it('stops without a sensor and warns on an empty watchlist', () => {
      overlay.isMenuButtonActive = true;
      const verify = vi.spyOn(overlay, 'verifySensorSelected').mockReturnValue(false);
      const open = vi.spyOn(overlay, 'openOverlayMenu_').mockImplementation(() => undefined);

      overlay.onBottomIconClick();
      expect(toast).not.toHaveBeenCalled();
      verify.mockReturnValue(true);
      watchlist.watchlistList = [];
      overlay.onBottomIconClick();
      expect(toast).toHaveBeenCalledTimes(1);
      expect(open).not.toHaveBeenCalled();
    });

    it('hides the overlay and stops the timer when deselected', () => {
      overlay.isMenuButtonActive = false;
      getEl('info-overlay-menu')!.classList.remove('start-hidden');
      const stop = vi.spyOn(overlay, 'stopRecalcTimer_');

      overlay.onBottomIconClick();
      expect(getEl('info-overlay-menu')!.classList.contains('start-hidden')).toBe(true);
      expect(stop).toHaveBeenCalledTimes(1);
    });
  });

  it('uiManagerFinal selects the satellite of a clicked entry only', () => {
    const select = vi.fn();

    mockSelection({ selectSat: select });
    WatchlistOverlay.uiManagerFinal();
    const content = getEl('info-overlay-content')!;

    content.innerHTML = '<div class="wl-entry" data-sat-id="12"><span id="child">x</span></div><div class="wl-entry" id="bad"></div><p id="plain">p</p>';
    getEl('plain')!.click();
    getEl('bad')!.click();
    expect(select).not.toHaveBeenCalled();
    getEl('child')!.click();
    expect(select).toHaveBeenCalledWith(12);
  });

  it('F2 with shift toggles overlay visibility and other keys do not', () => {
    const menu = getEl('info-overlay-menu')!;

    menu.classList.remove('ui-hidden');
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'F2', shiftKey: true }));
    expect(menu.classList.contains('ui-hidden')).toBe(true);
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'F2', shiftKey: false }));
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', shiftKey: true }));
    expect(menu.classList.contains('ui-hidden')).toBe(true);
  });

  describe('field-of-view tracking', () => {
    const sat = { id: 5, sccNum: '00005' } as any;
    let addInView: ReturnType<typeof vi.fn>;
    let removeInView: ReturnType<typeof vi.fn>;

    beforeEach(() => {
      addInView = vi.fn();
      removeInView = vi.fn();
      vi.spyOn(ServiceLocator, 'getOrbitManager').mockReturnValue({ addInViewOrbit: addInView, removeInViewOrbit: removeInView } as never);
      watchlist.watchlistList = [{ id: 5, inView: false }];
      Object.defineProperty(overlay, 'watchlistPlugin_', { value: watchlist, configurable: true });
    });

    it('announces a satellite entering view once and draws its line', () => {
      const spy = vi.spyOn(lineManagerInstance, 'createSensorToSatFovOnly').mockImplementation(() => undefined as never);

      (ServiceLocator.getDotsManager().inViewData as any)[5] = 1;
      overlay.updateFovLinesSingle_(sat);
      overlay.updateFovLinesSingle_(sat);
      expect(watchlist.watchlistList[0].inView).toBe(true);
      expect(toast).toHaveBeenCalledTimes(1);
      expect(toast.mock.calls[0][0]).toContain('00005');
      expect(spy).toHaveBeenCalledTimes(1);
      expect(addInView).toHaveBeenCalledWith(5);
    });

    it('announces a satellite leaving view', () => {
      watchlist.watchlistList[0].inView = true;
      (ServiceLocator.getDotsManager().inViewData as any)[5] = 0;
      overlay.updateFovLinesSingle_(sat);
      expect(watchlist.watchlistList[0].inView).toBe(false);
      expect(removeInView).toHaveBeenCalledWith(5);
      expect(toast.mock.calls[0][0]).toContain('00005');
    });

    it('dispatches per satellite to the single or multi sensor handler and skips unknown objects', () => {
      const single = vi.spyOn(overlay, 'updateFovLinesSingle_').mockImplementation(() => undefined);
      const multi = vi.spyOn(overlay, 'updateFovLinesMulti_').mockImplementation(() => undefined);
      const getSat = vi.spyOn(ServiceLocator.getCatalogManager(), 'getSat').mockReturnValue(null);

      overlay.updateFovLines_();
      expect(single).not.toHaveBeenCalled();
      getSat.mockReturnValue(sat);
      overlay.updateFovLines_();
      expect(single).toHaveBeenCalledWith(sat);
      ServiceLocator.getSensorManager().currentSensors = [defaultSensor, defaultSensor] as never;
      overlay.updateFovLines_();
      expect(multi).toHaveBeenCalledWith(sat);
    });
  });

  describe('openOverlayMenu_', () => {
    beforeEach(() => {
      Object.defineProperty(overlay, 'watchlistPlugin_', { value: watchlist, configurable: true });
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    it('only refreshes the display when the cached passes are still valid', () => {
      const update = vi.spyOn(overlay, 'updateNextPassOverlay_').mockImplementation(() => undefined);
      const calc = vi.spyOn(SensorMath, 'nextpassList');
      const time = ServiceLocator.getTimeManager().simulationTimeObj.getTime();

      overlay.nextPassArray_ = [{}];
      overlay.lastSimTimeWhenCalc_ = time;
      overlay.lastSensorKey_ = SensorMath.selectionKey(ServiceLocator.getSensorManager().currentSensors);
      watchlist.isWatchlistChanged = false;
      overlay.openOverlayMenu_();
      expect(update).toHaveBeenCalledWith();
      expect(calc).not.toHaveBeenCalled();
    });

    it('recalculates, sorts the passes by time and clears the changed flag', () => {
      const update = vi.spyOn(overlay, 'updateNextPassOverlay_').mockImplementation(() => undefined);
      const later = { sat: defaultSat, time: new Date(2000) };
      const earlier = { sat: defaultSat, time: new Date(1000) };
      const calc = vi.spyOn(SensorMath, 'nextpassList').mockReturnValue([later, earlier] as never);

      vi.spyOn(ServiceLocator.getCatalogManager(), 'getSat').mockReturnValue(defaultSat as never);
      watchlist.watchlistList = [{ id: defaultSat.id, inView: false }];
      watchlist.isWatchlistChanged = true;
      overlay.nextPassArray_ = [];
      vi.useFakeTimers();
      overlay.openOverlayMenu_();
      vi.advanceTimersByTime(500);
      expect(calc).toHaveBeenCalledTimes(1);
      expect(overlay.nextPassArray_).toEqual([earlier, later]);
      expect(overlay.lastSensorKey_).toBe(SensorMath.selectionKey(ServiceLocator.getSensorManager().currentSensors));
      expect(update).toHaveBeenCalledWith(true);
      expect(watchlist.isWatchlistChanged).toBe(false);
    });

    it('skips catalogue objects that no longer exist', () => {
      vi.spyOn(overlay, 'updateNextPassOverlay_').mockImplementation(() => undefined);
      const calc = vi.spyOn(SensorMath, 'nextpassList').mockReturnValue([] as never);

      vi.spyOn(ServiceLocator.getCatalogManager(), 'getSat').mockReturnValue(null);
      watchlist.watchlistList = [{ id: 1, inView: false }];
      overlay.nextPassArray_ = [];
      vi.useFakeTimers();
      overlay.openOverlayMenu_();
      vi.advanceTimersByTime(500);
      expect(calc.mock.calls[0][0]).toEqual([]);
    });
  });
});
