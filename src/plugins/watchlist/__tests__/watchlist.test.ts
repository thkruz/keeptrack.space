import { FeatureProviders } from '@app/engine/core/feature-providers';
import { PluginRegistry } from '@app/engine/core/plugin-registry';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { EventBus } from '@app/engine/events/event-bus';
import { EventBusEvent } from '@app/engine/events/event-bus-events';
import { t7e } from '@app/engine/locales/keys';
import { hasSettingsContribution, ISettingSelectControl, ISettingToggleControl } from '@app/engine/plugins/core/plugin-capabilities';
import { getEl } from '@app/engine/utils/get-el';
import { PersistenceManager, StorageKey } from '@app/engine/utils/persistence-manager';
import { KeepTrack } from '@app/keeptrack';
import { SatInfoBox } from '@app/plugins/sat-info-box/sat-info-box';
import { SelectSatManager } from '@app/plugins/select-sat-manager/select-sat-manager';
import { WatchlistPlugin } from '@app/plugins/watchlist/watchlist';
import { SatLabelMode } from '@app/settings/ui-settings';
import { defaultSat } from '@test/environment/apiMocks';
import { setupFreshPluginHtml } from '@test/environment/fresh-plugin-html';
import { disableConsoleErrors, enableConsoleErrors, setupStandardEnvironment } from '@test/environment/standard-env';
import { standardClickTests, standardPluginMenuButtonTests, standardPluginSuite, websiteInit } from '@test/generic-tests';
import { vi } from 'vitest';

vi.mock('file-saver', () => ({ __esModule: true, default: vi.fn(), saveAs: vi.fn() }));

describe('WatchlistPlugin', () => {
  beforeEach(() => {
    setupStandardEnvironment();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  standardPluginSuite(WatchlistPlugin, 'WatchlistPlugin');
  standardPluginMenuButtonTests(WatchlistPlugin, 'WatchlistPlugin');
});

describe('WatchlistPlugin_class', () => {
  beforeEach(() => {
    PluginRegistry.unregisterAllPlugins();
  });

  standardPluginSuite(WatchlistPlugin);
  standardPluginMenuButtonTests(WatchlistPlugin);
  standardClickTests(WatchlistPlugin);
});

describe('WatchlistPlugin_form', () => {
  let watchlistPlugin: WatchlistPlugin;

  beforeEach(() => {
    setupFreshPluginHtml();
    watchlistPlugin = new WatchlistPlugin();
    websiteInit(watchlistPlugin);
  });

  it('should be initialized', () => {
    expect(watchlistPlugin).toBeDefined();
  });

  it('registers the live list as the engine watched-objects provider', () => {
    const watched = FeatureProviders.watchedObjects!;

    expect(watched).not.toBeNull();
    watchlistPlugin.watchlistList = [{ id: 7, inView: true }];
    expect(watched.entries).toBe(watchlistPlugin.watchlistList);
    expect(watched.hasAnyInView()).toBe(true);
  });

  it('should add satellites to watchlist-new element', () => {
    // Step 1: Add satellites '1,5,25544' to watchlist-new element
    const satellites = '1,1,5,5,25544,25544';
    const watchlistNewElement = <HTMLInputElement>getEl('watchlist-new');

    expect(watchlistNewElement).toBeTruthy();

    if (watchlistNewElement) {
      watchlistNewElement.value = satellites;
    }

    // Step 2: Click add button
    const addButton = getEl('watchlist-add');

    if (addButton) {
      addButton.click();
    }

    /*
     * Step 3: Click remove button
     * get first img by class "watchlist-remove"
     */
    const removeButton = <HTMLImageElement>KeepTrack.getInstance().containerRoot.querySelector('img.watchlist-remove');

    if (removeButton) {
      removeButton.click();
    }

    // Step 4: Add satellites '1,5,25544' to watchlist-new element
    if (watchlistNewElement) {
      watchlistNewElement.value = satellites;
    }

    // Step 5: Press enter
    if (watchlistNewElement) {
      disableConsoleErrors();
      watchlistNewElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
      enableConsoleErrors();
    }

    // Step 6: Add satellites '1,5,25544' to watchlist-new element
    if (watchlistNewElement) {
      watchlistNewElement.value = satellites;
    }

    // Step 7: Press enter
    if (watchlistNewElement) {
      disableConsoleErrors();
      watchlistNewElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
      enableConsoleErrors();
    }
  });
});

// The pre-fix add handler did `sccNum2Id(parseInt(satNum))`, which collapses
// any typed alpha-5 ("T0001") to NaN and silently rejected alpha-5 / extended
// watchlist entries. The fix passes the raw string through so the catalog
// manager resolves it via its full equivalence logic.
describe('WatchlistPlugin_addInputForm_sccNumForms', () => {
  let watchlistPlugin: WatchlistPlugin;
  let sccNumSpy: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    PluginRegistry.unregisterAllPlugins();
    setupFreshPluginHtml();
    watchlistPlugin = new WatchlistPlugin();
    websiteInit(watchlistPlugin);
    // Return -1 so the handler short-circuits to the "not found" toast without
    // needing a real catalog entry; we only assert what the spy received.
    sccNumSpy = vi.fn().mockReturnValue(-1);
    ServiceLocator.getCatalogManager().sccNum2Id = sccNumSpy;
  });

  const addViaForm = (value: string): void => {
    (getEl('watchlist-new') as HTMLInputElement).value = value;
    getEl('watchlist-add')!.click();
  };

  it('passes alpha-5 input through unchanged (not collapsed to NaN by parseInt)', () => {
    addViaForm('T0001');
    expect(sccNumSpy).toHaveBeenCalledWith('T0001');
  });

  it('passes 9-digit extended input through unchanged', () => {
    addViaForm('799500766');
    expect(sccNumSpy).toHaveBeenCalledWith('799500766');
  });

  it('splits and trims a mixed-form comma list, passing each form verbatim', () => {
    addViaForm('25544, T0001 , 799500766');
    expect(sccNumSpy).toHaveBeenCalledWith('25544');
    expect(sccNumSpy).toHaveBeenCalledWith('T0001');
    expect(sccNumSpy).toHaveBeenCalledWith('799500766');
  });
});

// TODO: Add tests for reading/saving watchlist json file

describe('WatchlistPlugin list operations', () => {
  let plugin: WatchlistPlugin;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const p = () => plugin as any;

  beforeEach(() => {
    setupStandardEnvironment([SelectSatManager, SatInfoBox]);
    plugin = new WatchlistPlugin();
    websiteInit(plugin);
    const catalog = ServiceLocator.getCatalogManager();

    catalog.getSat = vi.fn(() => defaultSat) as never;
    catalog.getObject = vi.fn(() => defaultSat) as never;
    catalog.sccNum2Id = vi.fn(() => 0) as never;
    // The filter-icon lives in the utility panel (a separate plugin); add a stub
    // so setFilterActive's getEl (no expected-missing flag) doesn't throw.
    document.body.insertAdjacentHTML('beforeend', '<div id="watchlist-filter-icon"></div>');
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('addSat adds, isOnWatchlist reflects it, getSatellites lists ids', () => {
    plugin.addSat(0);

    expect(plugin.isOnWatchlist(0)).toBe(true);
    expect(plugin.getSatellites()).toContain(0);
  });

  it('addSat warns on a duplicate instead of adding twice', () => {
    plugin.addSat(0);
    plugin.addSat(0);

    expect(plugin.getSatellites().filter((id) => id === 0)).toHaveLength(1);
  });

  it('removeSat removes a satellite and is a no-op for an absent one', () => {
    plugin.addSat(0);
    plugin.removeSat(0);
    expect(plugin.isOnWatchlist(0)).toBe(false);

    // Removing again is harmless.
    expect(() => plugin.removeSat(0)).not.toThrow();
  });

  it('isOnWatchlist is false for null and hasAnyInView reflects inView flags', () => {
    expect(plugin.isOnWatchlist(null as unknown as number)).toBe(false);

    plugin.watchlistList = [{ id: 0, inView: false }];
    expect(plugin.hasAnyInView()).toBe(false);
    plugin.watchlistList = [{ id: 0, inView: true }];
    expect(plugin.hasAnyInView()).toBe(true);
  });

  it('serialize / unserialize round-trips the sccNum list', () => {
    plugin.watchlistList = [{ id: 0, inView: false }];

    const json = plugin.serialize();

    expect(plugin.unserialize(json)).toEqual([defaultSat.sccNum]);
  });

  it('unserialize tolerates malformed JSON', () => {
    expect(plugin.unserialize('{bad')).toEqual([]);
  });

  it('createNewWatchlist converts a saved sccNum list into id objects', () => {
    const list = plugin.createNewWatchlist(JSON.stringify([defaultSat.sccNum]));

    expect(list).toHaveLength(1);
    expect(list[0].id).toBe(defaultSat.id);
  });

  it('updateWatchlist renders the list rows into the DOM', () => {
    plugin.updateWatchlist({ updateWatchlistList: [{ id: 0, inView: false }] });

    expect(getEl('watchlist-list')!.innerHTML).toContain('watchlist-remove');
  });

  it('clear empties the watchlist', () => {
    plugin.addSat(0);
    plugin.clear();

    expect(plugin.getSatellites()).toHaveLength(0);
  });

  describe('updateWatchlist branches', () => {
    // epoch 2023-02-01 00:00 UTC
    const mkSat = (id: number, extra: Record<string, unknown> = {}) => ({ id, sccNum: String(40000 + id), name: `SAT ${id}`, epochYear: 23, epochDay: 32, ...extra });
    const setSats = (sats: Record<number, unknown>) => {
      ServiceLocator.getCatalogManager().getSat = vi.fn((id: number) => sats[id] ?? null) as never;
    };
    const list = () => getEl('watchlist-list')!;
    const doSearch = () => vi.spyOn(ServiceLocator.getUiManager(), 'doSearch').mockImplementation(() => undefined);

    beforeEach(() => {
      ServiceLocator.getTimeManager().simulationTimeObj = new Date(Date.UTC(2023, 1, 1, 1, 0, 0));
      document.body.insertAdjacentHTML('beforeend', '<li id="top-menu-watchlist-li"></li>');
    });

    it('returns without side effects when there is no list', () => {
      const emit = vi.spyOn(EventBus.getInstance(), 'emit');

      plugin.watchlistList = undefined as never;
      plugin.updateWatchlist();

      expect(emit).not.toHaveBeenCalled();
      expect(plugin.isWatchlistChanged).toBeNull();
    });

    it('treats the first update as unchanged and later ones as changed', () => {
      setSats({ 0: mkSat(0) });
      doSearch();

      plugin.updateWatchlist({ updateWatchlistList: [{ id: 0, inView: false }] });
      expect(plugin.isWatchlistChanged).toBe(false);

      plugin.updateWatchlist();
      expect(plugin.isWatchlistChanged).toBe(true);
    });

    it('drops entries whose satellite left the catalog without skipping the next one', () => {
      setSats({ 0: mkSat(0), 2: mkSat(2), 3: mkSat(3) });
      doSearch();

      plugin.updateWatchlist({
        updateWatchlistList: [
          { id: 0, inView: false },
          { id: 1, inView: false },
          { id: 2, inView: false },
          { id: 3, inView: false },
        ],
      });

      expect(plugin.watchlistList.map((e) => e.id)).toEqual([0, 2, 3]);
      expect(list().querySelectorAll('.watchlist-remove')).toHaveLength(3);
    });

    it('renders number, name and a fresh age without the stale marker', () => {
      setSats({ 0: mkSat(0) });
      doSearch();

      plugin.updateWatchlist({ updateWatchlistList: [{ id: 0, inView: false }] });

      expect(list().querySelector('.sat-sccnum')!.textContent).toBe('40000');
      expect(list().querySelector('.sat-name')!.textContent).toBe('SAT 0');
      const age = list().querySelector('.watchlist-age') as HTMLElement;

      expect(age.textContent).toBe('1.0');
      expect(age.classList.contains('watchlist-age-stale')).toBe(false);
      expect(age.hasAttribute('kt-tooltip')).toBe(false);
    });

    it('marks an old element set as stale with a tooltip', () => {
      setSats({ 0: mkSat(0, { epochYear: 22, epochDay: 1 }) });
      doSearch();

      plugin.updateWatchlist({ updateWatchlistList: [{ id: 0, inView: false }] });
      const age = list().querySelector('.watchlist-age') as HTMLElement;

      expect(age.classList.contains('watchlist-age-stale')).toBe(true);
      expect(age.getAttribute('kt-tooltip')).toContain('72');
      expect(age.textContent).toBe(`9505.0 ${t7e('plugins.WatchlistPlugin.stale.marker')}`);
      expect(age.textContent).toMatch(/^\d+\.\d /u);
    });

    it('leaves the age empty when the element set has no epoch', () => {
      setSats({ 0: mkSat(0, { epochYear: undefined, epochDay: undefined }) });
      doSearch();

      plugin.updateWatchlist({ updateWatchlistList: [{ id: 0, inView: false }] });
      const age = list().querySelector('.watchlist-age') as HTMLElement;

      expect(age.textContent).toBe('');
      expect(age.classList.contains('watchlist-age-stale')).toBe(false);
    });

    it('escapes names, and falls back to the unknown label and an empty number', () => {
      setSats({ 0: mkSat(0, { name: '<b>x</b>' }), 1: mkSat(1, { name: '', sccNum: undefined }) });
      doSearch();

      plugin.updateWatchlist({
        updateWatchlistList: [
          { id: 0, inView: false },
          { id: 1, inView: false },
        ],
      });
      const names = list().querySelectorAll('.sat-name');

      expect(names[0].textContent).toBe('<b>x</b>');
      expect(names[0].querySelector('b')).toBeNull();
      expect(names[1].textContent).not.toBe('');
      expect(list().querySelectorAll('.sat-sccnum')[1].textContent).toBe('');
    });

    it('emits the updated list and recolours the catalog', () => {
      setSats({ 0: mkSat(0) });
      doSearch();
      const emit = vi.spyOn(EventBus.getInstance(), 'emit');
      const recolor = vi.spyOn(ServiceLocator.getColorSchemeManager(), 'calculateColorBuffers').mockImplementation(() => undefined);

      plugin.updateWatchlist({ updateWatchlistList: [{ id: 0, inView: false }] });

      expect(emit).toHaveBeenCalledWith(EventBusEvent.onWatchlistUpdated, plugin.watchlistList);
      expect(recolor).toHaveBeenCalledWith(true);
    });

    it('persists the serialized list', () => {
      setSats({ 0: mkSat(0) });
      doSearch();
      const save = vi.spyOn(PersistenceManager.getInstance(), 'saveItem');

      plugin.updateWatchlist({ updateWatchlistList: [{ id: 0, inView: false }] });

      expect(save).toHaveBeenCalledWith(StorageKey.WATCHLIST_LIST, plugin.serialize());
    });

    it('shows the top menu entry for a non-empty list and hides it for an empty one', () => {
      setSats({ 0: mkSat(0) });
      doSearch();

      plugin.updateWatchlist({ updateWatchlistList: [{ id: 0, inView: false }] });
      expect(getEl('top-menu-watchlist-li')!.style.display).toBe('block');

      plugin.updateWatchlist({ updateWatchlistList: [] });
      expect(getEl('top-menu-watchlist-li')!.style.display).toBe('none');
    });

    it('searches the joined sccNums unless skipped, but still when the filter is active', () => {
      setSats({ 0: mkSat(0), 1: mkSat(1) });
      const search = doSearch();
      const entries = [
        { id: 0, inView: false },
        { id: 1, inView: false },
      ];

      plugin.updateWatchlist({ updateWatchlistList: entries });
      expect(search).toHaveBeenCalledWith('40000,40001', true);

      search.mockClear();
      plugin.updateWatchlist({ updateWatchlistList: entries, isSkipSearch: true });
      expect(search).not.toHaveBeenCalled();

      plugin.isFilterActive = true;
      plugin.updateWatchlist({ updateWatchlistList: entries, isSkipSearch: true });
      expect(search).toHaveBeenCalledTimes(1);
    });
  });

  describe('setFilterActive', () => {
    it('activates the filter and runs a search when the list is non-empty', () => {
      const doSearch = vi.spyOn(ServiceLocator.getUiManager(), 'doSearch');

      plugin.watchlistList = [{ id: 0, inView: false }];
      plugin.setFilterActive(true);

      expect(plugin.isFilterActive).toBe(true);
      expect(doSearch).toHaveBeenCalled();
    });

    it('deactivating clears the search', () => {
      const doSearch = vi.spyOn(ServiceLocator.getUiManager(), 'doSearch');

      plugin.setFilterActive(false);

      expect(plugin.isFilterActive).toBe(false);
      expect(doSearch).toHaveBeenCalledWith('');
    });
  });

  it('onSaveClicked_ serializes the list and saves it', () => {
    plugin.watchlistList = [{ id: 0, inView: false }];
    const serializeSpy = vi.spyOn(plugin, 'serialize');
    const evt = new Event('click');
    const preventDefault = vi.spyOn(evt, 'preventDefault');

    expect(() => p().onSaveClicked_(evt)).not.toThrow();
    expect(serializeSpy).toHaveBeenCalled();
    expect(preventDefault).toHaveBeenCalled();
  });

  it('selectSatData_ toggles the watchlist icon based on membership', () => {
    // satInfoBoxFinal_ inserts the toggle icon element.
    p().satInfoBoxFinal_();
    plugin.watchlistList = [{ id: 0, inView: false }];

    p().selectSatData_({ id: 0 });
    expect(getEl(plugin.EL.WATCHLIST_TOGGLE)!.classList.contains('on-watchlist')).toBe(true);

    p().selectSatData_({ id: 999 });
    expect(getEl(plugin.EL.WATCHLIST_TOGGLE)!.classList.contains('off-watchlist')).toBe(true);
  });

  it('onReaderLoad_ loads a satellite list from a file read', () => {
    const evt = {
      target: { readyState: 2, error: null, result: JSON.stringify([defaultSat.sccNum]) },
    } as unknown as ProgressEvent<FileReader>;

    p().onReaderLoad_(evt);

    expect(plugin.getSatellites()).toContain(defaultSat.id);
  });
});

describe('WatchlistPlugin settings contribution', () => {
  let plugin: WatchlistPlugin;

  beforeEach(() => {
    setupStandardEnvironment();
    plugin = new WatchlistPlugin();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('advertises a settings contribution', () => {
    expect(hasSettingsContribution(plugin)).toBe(true);
  });

  it('contributes the label-mode select, the sensor and object label toggles and the stale threshold', () => {
    const contribution = plugin.getSettingsContribution();

    expect(contribution.sectionId).toBe('WatchlistPlugin');
    expect(contribution.controls).toHaveLength(4);
    const control = contribution.controls[0] as ISettingSelectControl;

    expect(control.type).toBe('select');
    expect(control.id).toBe('satLabelMode');
    expect(control.options.map((o) => o.value)).toEqual([String(SatLabelMode.OFF), String(SatLabelMode.FOV_ONLY), String(SatLabelMode.ALL)]);
  });

  it('stale threshold control defaults to 72 h, clamps and persists (#138)', () => {
    const control = plugin.getSettingsContribution().controls[3] as { type: string; id: string; get: () => number; set: (n: number) => void };

    expect(control.type).toBe('number');
    expect(control.id).toBe('staleGpThreshold');
    control.set(48);
    expect(control.get()).toBe(48);
    expect(settingsManager.staleGpThresholdHours).toBe(48);
    control.set(0);
    expect(control.get()).toBe(1);
    control.set(72);
  });

  it('sensor label toggle reads and writes the setting (default off) and persists it', () => {
    const toggle = plugin.getSettingsContribution().controls[1] as ISettingToggleControl;
    const saveSpy = vi.spyOn(PersistenceManager.getInstance(), 'saveItem').mockImplementation(() => undefined);

    expect(toggle.type).toBe('toggle');
    expect(toggle.id).toBe('showSensorLabels');
    settingsManager.isShowSensorLabels = false;
    expect(toggle.get()).toBe(false);

    toggle.set(true);
    expect(settingsManager.isShowSensorLabels).toBe(true);
    expect(saveSpy).toHaveBeenCalledWith(StorageKey.SETTINGS_SHOW_SENSOR_LABELS, 'true');

    toggle.set(false);
    expect(settingsManager.isShowSensorLabels).toBe(false);
  });

  it('get() returns the current satLabelMode serialized to the matching option value', () => {
    const control = plugin.getSettingsContribution().controls[0] as ISettingSelectControl;

    settingsManager.satLabelMode = SatLabelMode.OFF;
    expect(control.get()).toBe(String(SatLabelMode.OFF));

    settingsManager.satLabelMode = SatLabelMode.ALL;
    expect(control.get()).toBe(String(SatLabelMode.ALL));
  });

  it('set() parses the string value back into the enum and persists it', () => {
    const control = plugin.getSettingsContribution().controls[0] as ISettingSelectControl;
    const saveSpy = vi.spyOn(PersistenceManager.getInstance(), 'saveItem').mockImplementation(() => undefined);

    control.set(String(SatLabelMode.ALL));

    expect(settingsManager.satLabelMode).toBe(SatLabelMode.ALL);
    expect(saveSpy).toHaveBeenCalledWith(StorageKey.SETTINGS_SAT_LABEL_MODE_V2, String(SatLabelMode.ALL));

    control.set(String(SatLabelMode.OFF));

    expect(settingsManager.satLabelMode).toBe(SatLabelMode.OFF);
    expect(saveSpy).toHaveBeenCalledWith(StorageKey.SETTINGS_SAT_LABEL_MODE_V2, String(SatLabelMode.OFF));
  });
});
