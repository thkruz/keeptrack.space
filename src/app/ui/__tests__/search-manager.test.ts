import { CatalogManager } from '@app/app/data/catalog-manager';
import { LaunchSite } from '@app/app/data/catalog-manager/LaunchFacility';
import { GroupsManager } from '@app/app/data/groups-manager';
import { SatSelection } from '@app/app/ui/sat-selection';
import { SearchManager, SearchResultType, searchTypeBadgeLabel } from '@app/app/ui/search-manager';
import { attachTopMenuNavHost, getTopMenuNavItems } from '@app/app/ui/top-menu-nav';
import { PluginRegistry } from '@app/engine/core/plugin-registry';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { setDockedVehicles } from '@app/engine/data/docked-vehicles';
import { EventBus } from '@app/engine/events/event-bus';
import { EventBusEvent } from '@app/engine/events/event-bus-events';
import { t7e } from '@app/engine/locales/keys';
import { MissileObject } from '@app/engine/objects/MissileObject';
import { ColorSchemeManager } from '@app/engine/rendering/color-scheme-manager';
import { DotsManager } from '@app/engine/rendering/dots-manager';
import { SelectSatManager } from '@app/plugins/select-sat-manager/select-sat-manager';
import { TopMenu } from '@app/plugins/top-menu/top-menu';
import { settingsManager } from '@app/settings/settings';
import { BaseObject, Degrees, Radians, Satellite, SpaceObjectType, Star } from '@ootk/src/main';
import { defaultMisl, defaultSat, defaultSensor } from '@test/environment/apiMocks';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { vi } from 'vitest';
import { runNumOnlySearch, runRegularSearch } from '../search-query';

describe('SearchManager', () => {
  let searchManager: SearchManager;

  beforeEach(() => {
    document.body.innerHTML = `
      <div id="ui-wrapper">
        <div id="search-holder"></div>
        <input id="search" />
        <div id="search-results"></div>
        <div id="search-icon"></div>
      </div>
    `;

    searchManager = new SearchManager();
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  it('goes to a planet picked from the results, unlike a click on its dot', () => {
    const fly = vi.spyOn(SatSelection, 'flyToBody').mockImplementation(() => undefined);
    const select = vi.spyOn(SatSelection.getInstance(), 'select').mockImplementation(() => undefined as never);

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (SearchManager as any).lookAtSearchResult_(new BaseObject({ name: 'Mars', type: SpaceObjectType.TERRESTRIAL_PLANET } as never), 7);
    expect(fly).toHaveBeenCalledWith('Mars');
    expect(select).not.toHaveBeenCalled();
    fly.mockRestore();
    select.mockRestore();
  });

  it('should toggle search open and close', () => {
    searchManager.toggleSearch();
    expect(searchManager.isSearchOpen).toBe(true);
    expect(document.getElementById('search-holder')?.classList.contains('search-slide-down')).toBe(true);

    searchManager.toggleSearch();
    expect(searchManager.isSearchOpen).toBe(false);
    expect(document.getElementById('search-holder')?.classList.contains('search-slide-up')).toBe(true);
  });

  it('should open search and perform search if input exists', () => {
    const searchInput = document.getElementById('search') as HTMLInputElement;

    searchInput.value = 'test';

    vi.spyOn(searchManager, 'doSearch');

    searchManager.openSearch();
    expect(searchManager.isSearchOpen).toBe(true);
    expect(searchManager.doSearch).toHaveBeenCalledWith('test');
  });

  it('should close search and hide results', () => {
    vi.spyOn(searchManager, 'hideResults');

    searchManager.openSearch();
    expect(searchManager.isSearchOpen).toBe(true);
    searchManager.closeSearch();
    expect(searchManager.isSearchOpen).toBe(false);
    expect(searchManager.hideResults).toHaveBeenCalled();
  });

  it('should hide results and clear search state', () => {
    const mockCatalogManager = {
      objectCache: [],
    } as unknown as CatalogManager;
    const mockDotsManager = {
      updateSizeBuffer: vi.fn(),
    } as unknown as DotsManager;
    const mockGroupManager = {
      clearSelect: vi.fn(),
    } as unknown as GroupsManager;
    const mockColorSchemeManager = {
      calculateColorBuffers: vi.fn(),
    } as unknown as ColorSchemeManager;

    vi.spyOn(ServiceLocator, 'getCatalogManager').mockReturnValue(mockCatalogManager);
    vi.spyOn(ServiceLocator, 'getDotsManager').mockReturnValue(mockDotsManager);
    vi.spyOn(ServiceLocator, 'getGroupsManager').mockReturnValue(mockGroupManager);
    vi.spyOn(ServiceLocator, 'getColorSchemeManager').mockReturnValue(mockColorSchemeManager);

    searchManager.hideResults();

    expect(mockGroupManager.clearSelect).toHaveBeenCalled();
    expect(mockDotsManager.updateSizeBuffer).toHaveBeenCalledWith(mockCatalogManager.objectCache.length);
    expect(mockColorSchemeManager.calculateColorBuffers).toHaveBeenCalledWith(true);
  });

  it('should perform a search and populate results', () => {
    const mockCatalogManager = {
      objectCache: [new Satellite({ ...defaultSat, id: 0, name: 'Satellite A' }), new Satellite({ ...defaultSat, id: 1, name: 'Satellite B' })],
      getObject: vi.fn().mockReturnValue(new Satellite({ ...defaultSat, id: 0, name: 'Satellite A' })),
    } as unknown as CatalogManager;
    const mockDotsManager = {
      updateSizeBuffer: vi.fn(),
    } as unknown as DotsManager;
    const mockGroupManager = {
      createGroup: vi.fn().mockReturnValue({}),
      selectGroup: vi.fn(),
    } as unknown as GroupsManager;

    vi.spyOn(ServiceLocator, 'getCatalogManager').mockReturnValue(mockCatalogManager);
    vi.spyOn(ServiceLocator, 'getDotsManager').mockReturnValue(mockDotsManager);
    vi.spyOn(ServiceLocator, 'getGroupsManager').mockReturnValue(mockGroupManager);

    searchManager.doSearch('Satellite');

    expect(mockDotsManager.updateSizeBuffer).toHaveBeenCalledWith(mockCatalogManager.objectCache.length);
    expect(mockGroupManager.createGroup).toHaveBeenCalled();
    expect(mockGroupManager.selectGroup).toHaveBeenCalled();
  });

  it('should handle empty search input gracefully', () => {
    vi.spyOn(searchManager, 'hideResults');

    const input = document.getElementById('search') as HTMLInputElement;

    input.value = '25544,Breakup Piece';
    searchManager.doSearch('');
    expect(input.value).toBe('');
    expect(searchManager.hideResults).toHaveBeenCalled();
  });

  // Numeric-only search drives the dropdown when users paste a list of NORAD
  // IDs. The fix on commit 5adefb87 made sccNum6 the matchKey so 6-digit IDs
  // (alpha-5 6-digit form, supplemental CelesTrak ranges) match too — but
  // we also need to confirm 9-digit extended IDs and the alpha-5 6-digit
  // equivalent both find the right sat.
  describe('numeric-only search across all sccNum forms', () => {
    let sats: Satellite[];

    const buildCatalog = (testSats: Satellite[]) =>
      ({
        objectCache: testSats,
        numSatellites: testSats.length,
        getObject: (id: number) => testSats[id],
      }) as unknown as CatalogManager;

    const wireUpServiceLocator = (catalog: CatalogManager) => {
      vi.spyOn(ServiceLocator, 'getCatalogManager').mockReturnValue(catalog);
      vi.spyOn(ServiceLocator, 'getDotsManager').mockReturnValue({
        updateSizeBuffer: vi.fn(),
        inViewData: new Int8Array(sats.length),
      } as unknown as DotsManager);
      vi.spyOn(ServiceLocator, 'getGroupsManager').mockReturnValue({
        createGroup: vi.fn().mockReturnValue({}),
        selectGroup: vi.fn(),
      } as unknown as GroupsManager);
    };

    beforeEach(() => {
      settingsManager.minimumSearchCharacters = 0;
      settingsManager.searchLimit = 100;
      settingsManager.lastSearch = [];
      settingsManager.lastSearchResults = [];
      settingsManager.searchableFields = { name: true, altName: true, bus: true, noradId: true, intlDes: true, launchVehicle: true };
    });

    it('finds a 5-digit sat by its sccNum', () => {
      sats = [new Satellite({ ...defaultSat, id: 0, sccNum: '25544' })];
      wireUpServiceLocator(buildCatalog(sats));

      searchManager.doSearch('25544');
      expect(settingsManager.lastSearchResults).toEqual([0]);
    });

    it('Enter on a numeric NORAD query with one result selects that row, not another id (#176)', () => {
      sats = [
        new Satellite({ ...defaultSat, id: 0, sccNum: '05785', name: 'THOR ABLESTAR DEB' }),
        new Satellite({ ...defaultSat, id: 1, sccNum: '33757', name: 'COSMOS 2251 DEB' }),
      ];
      wireUpServiceLocator(buildCatalog(sats));
      const selectSat = vi.spyOn(SearchManager as any, 'lookAtSearchResult_').mockImplementation(() => undefined);

      (searchManager as any).addListeners_();
      searchManager.doSearch('33757');
      expect(document.querySelectorAll('.search-result')).toHaveLength(1);

      document.getElementById('search')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));

      expect(selectSat).toHaveBeenCalledTimes(1);
      expect(selectSat.mock.calls[0][1]).toBe(1);
    });

    it('finds an alpha-5 sat via its 6-digit numeric form (sccNum6)', () => {
      // For an alpha-5 sat constructed via fromOmm-style with sccNum='T0001',
      // sccNum5='T0001' and sccNum6='270001'. The numeric-only search box
      // accepts digit-only input only, so the user types "270001" to find it.
      sats = [new Satellite({ ...defaultSat, id: 0, sccNum: 'T0001' })];
      wireUpServiceLocator(buildCatalog(sats));

      searchManager.doSearch('270001');
      expect(settingsManager.lastSearchResults).toEqual([0]);
    });

    it('finds a 9-digit extended sat via its full canonical sccNum', () => {
      // sccNum6 is null for extended; the matchKey fallback chain (sccNum6
      // ?? sccNum) lands on sccNum so the lookup still succeeds.
      sats = [new Satellite({ ...defaultSat, id: 0, sccNum: '799500766' })];
      wireUpServiceLocator(buildCatalog(sats));

      searchManager.doSearch('799500766');
      expect(settingsManager.lastSearchResults).toEqual([0]);
    });

    it('finds an extended sat by a partial substring of its sccNum', () => {
      sats = [new Satellite({ ...defaultSat, id: 0, sccNum: '799500766' })];
      wireUpServiceLocator(buildCatalog(sats));

      // Substring of the canonical sccNum should hit via indexOf.
      searchManager.doSearch('500766');
      expect(settingsManager.lastSearchResults).toEqual([0]);
    });

    it('handles a comma-separated mix of all three forms in one search', () => {
      sats = [
        new Satellite({ ...defaultSat, id: 0, sccNum: '25544' }),
        new Satellite({ ...defaultSat, id: 1, sccNum: 'T0001' }),
        new Satellite({ ...defaultSat, id: 2, sccNum: '799500766' }),
      ];
      wireUpServiceLocator(buildCatalog(sats));

      // For T0001 the numeric matcher only matches via sccNum6 ("270001"),
      // so the user supplies digit-only forms for each.
      searchManager.doSearch('25544,270001,799500766');
      expect(settingsManager.lastSearchResults.sort((a, b) => a - b)).toEqual([0, 1, 2]);
    });

    // Regression: a shared scan cursor let a higher-numbered substring hit for
    // the first term (125544 contains "25544") skip past the second term, so
    // "25544,43013" only ever showed 25544.
    it('finds every term of a comma list despite substring decoys', () => {
      sats = [
        new Satellite({ ...defaultSat, id: 0, sccNum: '25544' }),
        new Satellite({ ...defaultSat, id: 1, sccNum: '43013' }),
        new Satellite({ ...defaultSat, id: 2, sccNum: '125544' }),
        new Satellite({ ...defaultSat, id: 3, sccNum: '143013' }),
      ];
      wireUpServiceLocator(buildCatalog(sats));

      searchManager.doSearch('25544,43013');
      expect(settingsManager.lastSearchResults.sort((a, b) => a - b)).toEqual([0, 1]);
    });

    it('treats each term of a comma list as an exact catalog number', () => {
      sats = [
        new Satellite({ ...defaultSat, id: 0, sccNum: '70000' }),
        new Satellite({ ...defaultSat, id: 1, sccNum: '270000' }),
        new Satellite({ ...defaultSat, id: 2, sccNum: '25544' }),
      ];
      wireUpServiceLocator(buildCatalog(sats));

      searchManager.doSearch('70000,25544');
      expect(settingsManager.lastSearchResults.sort((a, b) => a - b)).toEqual([0, 2]);
    });

    // 6+ digit catalog IDs made a plain "70000" query ambiguous: it substring-
    // matched 270000 too. Typing a leading zero ("070000") pins the width so
    // only the true 70000 matches.
    it('disambiguates a leading-zero query to the exact-width object', () => {
      sats = [new Satellite({ ...defaultSat, id: 0, sccNum: '70000' }), new Satellite({ ...defaultSat, id: 1, sccNum: '270000' })];
      wireUpServiceLocator(buildCatalog(sats));

      searchManager.doSearch('070000');
      expect(settingsManager.lastSearchResults).toEqual([0]);
    });

    it('still substring-matches both objects without the leading zero', () => {
      sats = [new Satellite({ ...defaultSat, id: 0, sccNum: '70000' }), new Satellite({ ...defaultSat, id: 1, sccNum: '270000' })];
      wireUpServiceLocator(buildCatalog(sats));

      searchManager.doSearch('70000');
      expect(settingsManager.lastSearchResults.sort((a, b) => a - b)).toEqual([0, 1]);
    });

    it('flags only the substring NORAD hit as a partial match', () => {
      sats = [new Satellite({ ...defaultSat, id: 0, sccNum: '70000' }), new Satellite({ ...defaultSat, id: 1, sccNum: '270000' })];
      wireUpServiceLocator(buildCatalog(sats));

      for (const run of [runNumOnlySearch, runRegularSearch]) {
        const { results } = run('70000');
        const partialById = Object.fromEntries(results.map((r) => [r.id, Boolean(r.partial)]));

        expect(partialById).toEqual({ 0: false, 1: true });
      }
    });

    it('disambiguates a leading-zero query for a shorter catalog number', () => {
      sats = [new Satellite({ ...defaultSat, id: 0, sccNum: '5544' }), new Satellite({ ...defaultSat, id: 1, sccNum: '25544' })];
      wireUpServiceLocator(buildCatalog(sats));

      // "005544" pins the 6-digit width, so only 5544 matches (not 25544).
      searchManager.doSearch('005544');
      expect(settingsManager.lastSearchResults).toEqual([0]);
    });

    it('respects the NORAD ID field toggle for numeric searches', () => {
      sats = [new Satellite({ ...defaultSat, id: 0, sccNum: '25544' })];
      wireUpServiceLocator(buildCatalog(sats));

      // With NORAD ID matching disabled, a pure-number search must not hit the
      // sccNum (it falls through to the regular search, which checks other fields).
      settingsManager.searchableFields = { ...settingsManager.searchableFields, noradId: false };
      searchManager.doSearch('25544');
      expect(settingsManager.lastSearchResults).toEqual([]);

      // Re-enabling finds it again.
      settingsManager.searchableFields = { ...settingsManager.searchableFields, noradId: true };
      searchManager.doSearch('25544');
      expect(settingsManager.lastSearchResults).toEqual([0]);
    });

    it('does not crash when a satellite has an undefined sccNum (defensive coverage)', () => {
      // Some catalog paths can leave sccNum empty for a brief window after
      // catalog reload. Pre-fix, the sort compare called localeCompare on
      // undefined and crashed; the null-safe fallback now handles it.
      const bareSat = new Satellite({ ...defaultSat, id: 0, sccNum: '25544' });

      // Simulate the post-reload state by clearing sccNum on the live object.
      (bareSat as unknown as { sccNum: string | undefined }).sccNum = undefined;
      (bareSat as unknown as { sccNum6: string | null }).sccNum6 = null;
      sats = [bareSat, new Satellite({ ...defaultSat, id: 1, sccNum: '99999' })];
      wireUpServiceLocator(buildCatalog(sats));

      expect(() => searchManager.doSearch('99999')).not.toThrow();
    });
  });

  // Alpha-5 designations ("A0000" = 100000, "T0001" = 270001) are matched via
  // sccNum5 on the regular search path: sccNum is always the numeric form, and
  // a letter-bearing query never enters the numeric-only path.
  describe('alpha-5 designation search', () => {
    let sats: Satellite[];

    const buildCatalog = (testSats: Satellite[]) =>
      ({
        objectCache: testSats,
        numSatellites: testSats.length,
        getObject: (id: number) => testSats[id],
      }) as unknown as CatalogManager;

    const wireUpServiceLocator = (catalog: CatalogManager) => {
      vi.spyOn(ServiceLocator, 'getCatalogManager').mockReturnValue(catalog);
      vi.spyOn(ServiceLocator, 'getDotsManager').mockReturnValue({
        updateSizeBuffer: vi.fn(),
        getCurrentPosition: vi.fn().mockReturnValue({ x: 1, y: 1, z: 1 }),
        positionData: new Float32Array((catalog.objectCache.length + 1) * 3),
      } as unknown as DotsManager);
      vi.spyOn(ServiceLocator, 'getGroupsManager').mockReturnValue({
        createGroup: vi.fn().mockReturnValue({}),
        selectGroup: vi.fn(),
        clearSelect: vi.fn(),
      } as unknown as GroupsManager);
      vi.spyOn(ServiceLocator, 'getUiManager').mockReturnValue({ toast: vi.fn() } as never);
    };

    beforeEach(() => {
      settingsManager.minimumSearchCharacters = 0;
      settingsManager.searchLimit = 100;
      settingsManager.isShowDecayedInSearch = true;
      settingsManager.isShowVimpelInSearch = false;
      settingsManager.lastSearch = [];
      settingsManager.lastSearchResults = [];
      settingsManager.searchableFields = { name: true, altName: true, bus: true, noradId: true, intlDes: true, launchVehicle: true };
      settingsManager.searchableTypes = { satellite: true, missile: true, star: false, sensor: false, launchSite: false, planet: false };
    });

    it('finds a 6-digit sat by its alpha-5 designation', () => {
      sats = [new Satellite({ ...defaultSat, id: 0, name: 'Unknown', sccNum: 'A0000' })];
      wireUpServiceLocator(buildCatalog(sats));

      searchManager.doSearch('A0000');
      expect(settingsManager.lastSearchResults).toEqual([0]);
    });

    it('finds T-series analyst objects by a partial designation without touching numeric sats', () => {
      sats = [
        new Satellite({ ...defaultSat, id: 0, name: 'UNKNOWN', sccNum: 'T0001' }),
        new Satellite({ ...defaultSat, id: 1, name: 'UNKNOWN', sccNum: 'T0002' }),
        new Satellite({ ...defaultSat, id: 2, sccNum: '25544' }),
      ];
      wireUpServiceLocator(buildCatalog(sats));

      searchManager.doSearch('T000');
      expect(settingsManager.lastSearchResults.sort((a, b) => a - b)).toEqual([0, 1]);
    });

    it('flags partial alpha-5 hits but not the exact one', () => {
      sats = [new Satellite({ ...defaultSat, id: 0, name: 'UNKNOWN', sccNum: 'A1234' }), new Satellite({ ...defaultSat, id: 1, name: 'UNKNOWN', sccNum: 'A1299' })];
      wireUpServiceLocator(buildCatalog(sats));

      const partial = (q: string) => Object.fromEntries(runRegularSearch(q).results.map((r) => [r.id, Boolean(r.partial)]));

      expect(partial('A12')).toEqual({ 0: true, 1: true });
      expect(partial('A1234')).toEqual({ 0: false });
    });

    it('respects the NORAD ID field toggle for alpha-5 searches', () => {
      sats = [new Satellite({ ...defaultSat, id: 0, name: 'Unknown', sccNum: 'A0000' })];
      wireUpServiceLocator(buildCatalog(sats));

      settingsManager.searchableFields = { ...settingsManager.searchableFields, noradId: false };
      searchManager.doSearch('A0000');
      expect(settingsManager.lastSearchResults).toEqual([]);
    });
  });

  // #855: stars, sensors, launch sites, and planets are searchable by name,
  // gated by the per-type searchableTypes toggles (off by default).
  describe('searchable object types (#855)', () => {
    let objects: BaseObject[];

    const buildCatalog = (objs: BaseObject[]) =>
      ({
        objectCache: objs,
        numSatellites: objs.length,
        getObject: (id: number) => objs[id],
      }) as unknown as CatalogManager;

    const wireUpServiceLocator = (catalog: CatalogManager) => {
      vi.spyOn(ServiceLocator, 'getCatalogManager').mockReturnValue(catalog);
      vi.spyOn(ServiceLocator, 'getDotsManager').mockReturnValue({
        updateSizeBuffer: vi.fn(),
        getCurrentPosition: vi.fn().mockReturnValue({ x: 1, y: 1, z: 1 }),
        positionData: new Float32Array((catalog.objectCache.length + 1) * 3),
      } as unknown as DotsManager);
      vi.spyOn(ServiceLocator, 'getGroupsManager').mockReturnValue({
        createGroup: vi.fn().mockReturnValue({}),
        selectGroup: vi.fn(),
        clearSelect: vi.fn(),
      } as unknown as GroupsManager);
      vi.spyOn(ServiceLocator, 'getUiManager').mockReturnValue({ toast: vi.fn() } as never);
    };

    beforeEach(() => {
      settingsManager.minimumSearchCharacters = 0;
      settingsManager.searchLimit = 100;
      settingsManager.isShowDecayedInSearch = true;
      settingsManager.isShowVimpelInSearch = false;
      settingsManager.searchableFields = { name: true, altName: true, bus: true, noradId: true, intlDes: true, launchVehicle: true };
      settingsManager.searchableTypes = { satellite: true, missile: true, star: false, sensor: false, launchSite: false, planet: false };

      objects = [
        new Satellite({ ...defaultSat, id: 0, name: 'ISS (ZARYA)', sccNum: '25544' }),
        new Star({ id: 1, name: 'POLARIS', ra: 0 as Radians, dec: 0 as Radians }),
        new LaunchSite({ id: 2, name: 'BAIKONUR', lat: 45.9 as Degrees, lon: 63.3 as Degrees, alt: 0 }),
        defaultSensor, // id 3, name 'Cape Cod SFS, Massachusetts'
      ];
      wireUpServiceLocator(buildCatalog(objects));
    });

    it('still finds satellites by name with the default toggles', () => {
      searchManager.doSearch('ZARYA');
      expect(settingsManager.lastSearchResults).toEqual([0]);
    });

    it('does not return a star, sensor, or launch site when those types are disabled', () => {
      searchManager.doSearch('POLARIS');
      expect(settingsManager.lastSearchResults).toEqual([]);
      searchManager.doSearch('CAPE');
      expect(settingsManager.lastSearchResults).toEqual([]);
      searchManager.doSearch('BAIKONUR');
      expect(settingsManager.lastSearchResults).toEqual([]);
    });

    it('returns a star only when the star type is enabled', () => {
      settingsManager.searchableTypes = { ...settingsManager.searchableTypes, star: true };
      searchManager.doSearch('POLARIS');
      expect(settingsManager.lastSearchResults).toEqual([1]);
    });

    it('returns a launch site only when the launch-site type is enabled', () => {
      settingsManager.searchableTypes = { ...settingsManager.searchableTypes, launchSite: true };
      searchManager.doSearch('BAIKONUR');
      expect(settingsManager.lastSearchResults).toEqual([2]);
    });

    it('returns a sensor only when the sensor type is enabled', () => {
      settingsManager.searchableTypes = { ...settingsManager.searchableTypes, sensor: true };
      searchManager.doSearch('CAPE');
      expect(settingsManager.lastSearchResults).toEqual([3]);
    });

    it('lists a sensor once when comma terms both match it (#497)', () => {
      settingsManager.searchableTypes = { ...settingsManager.searchableTypes, sensor: true };
      searchManager.doSearch('CAPE COD, MASSACHUSETTS');
      expect(settingsManager.lastSearchResults).toEqual([3]);
    });

    // The no-results toast waits for typing to pause; start each case from a clean miss state.
    const flushMissToast = (): void => {
      vi.advanceTimersByTime(SearchManager.NO_RESULTS_TOAST_DELAY_MS);
    };

    describe('no-results toast', () => {
      beforeEach(() => {
        vi.useFakeTimers();
        searchManager.doSearch('');
      });
      afterEach(() => {
        vi.useRealTimers();
      });

      it('shows a persistent phone miss above the keyboard and clears it on a hit or a short query', () => {
        const wasMobile = settingsManager.isMobileModeEnabled;
        const minimum = settingsManager.minimumSearchCharacters;
        const input = document.getElementById('search') as HTMLInputElement;
        const toast = vi.spyOn(ServiceLocator.getUiManager(), 'toast');

        try {
          settingsManager.isMobileModeEnabled = true;
          settingsManager.minimumSearchCharacters = 2;
          document.getElementById('search-results')?.remove();
          searchManager.init();
          input.focus();
          searchManager.doSearch('QZNOHIT555');
          const status = document.querySelector('#search-status[role="status"]')!;

          flushMissToast();
          expect(toast).not.toHaveBeenCalled();
          expect(status.textContent).toContain('No Results Found');
          searchManager.doSearch('25544');
          expect(status.textContent).toBe('');
          expect(document.querySelector('.search-result')?.textContent).toContain('25544');
          searchManager.doSearch('QZNOHIT555');
          searchManager.doSearch('Q');
          expect(status.textContent).toBe('');
          expect(document.querySelector('.search-result')).toBeNull();
        } finally {
          settingsManager.isMobileModeEnabled = wasMobile;
          settingsManager.minimumSearchCharacters = minimum;
        }
      });

      it('typing a miss raises one toast after the pause, not one per keystroke', () => {
        const toast = vi.spyOn(ServiceLocator.getUiManager(), 'toast').mockImplementation(() => undefined);

        searchManager.doSearch('QQQ');
        searchManager.doSearch('QQQX');
        searchManager.doSearch('QQQXZ');
        expect(toast).not.toHaveBeenCalled();
        flushMissToast();
        expect(toast).toHaveBeenCalledTimes(1);
      });

      it('typing more after a reported miss does not report it again', () => {
        const toast = vi.spyOn(ServiceLocator.getUiManager(), 'toast').mockImplementation(() => undefined);

        searchManager.doSearch('QQQ');
        flushMissToast();
        searchManager.doSearch('QQQX');
        flushMissToast();
        expect(toast).toHaveBeenCalledTimes(1);
      });

      it('closing the search before the pause cancels the pending toast', () => {
        const toast = vi.spyOn(ServiceLocator.getUiManager(), 'toast').mockImplementation(() => undefined);

        const ui = ServiceLocator.getUiManager() as unknown as { hideSideMenus?: () => void };

        ui.hideSideMenus ??= () => undefined;
        searchManager.doSearch('QQQ');
        searchManager.closeSearch(true);
        flushMissToast();
        expect(toast).not.toHaveBeenCalled();
      });

      it('a hit before the pause cancels the pending toast', () => {
        const toast = vi.spyOn(ServiceLocator.getUiManager(), 'toast').mockImplementation(() => undefined);

        searchManager.doSearch('QQQ');
        searchManager.doSearch('ZARYA');
        flushMissToast();
        expect(toast).not.toHaveBeenCalled();
      });

      it('a hidden sensor match shows the sensors-hidden hint instead of a bare miss (#497)', () => {
        const toast = vi.spyOn(ServiceLocator.getUiManager(), 'toast').mockImplementation(() => undefined);

        settingsManager.searchableTypes = { ...settingsManager.searchableTypes, sensor: false };
        searchManager.doSearch('CAPE');
        flushMissToast();
        expect(toast).toHaveBeenCalledWith(expect.stringContaining('Ground sensors are hidden'), expect.anything(), false);
      });

      it('Filter menu sensors-off (which also sets isDisableSensors) shows the Filter hint, not the phone wording (#497)', () => {
        const toast = vi.spyOn(ServiceLocator.getUiManager(), 'toast').mockImplementation(() => undefined);
        const savedFilter = settingsManager.filter;
        const savedDisable = settingsManager.isDisableSensors;

        settingsManager.filter = { ...settingsManager.filter, groundSensors: false } as typeof settingsManager.filter;
        settingsManager.isDisableSensors = true;
        try {
          searchManager.doSearch('CAPE');
          flushMissToast();
          expect(toast).toHaveBeenCalledWith(expect.stringContaining('Ground sensors are hidden'), expect.anything(), false);
          expect(toast).not.toHaveBeenCalledWith(expect.stringContaining('not searchable in this view'), expect.anything(), false);
        } finally {
          settingsManager.filter = savedFilter;
          settingsManager.isDisableSensors = savedDisable;
        }
      });

      it('phone mode (no sensors loaded, isDisableSensors) keeps the phone wording (#497)', () => {
        const toast = vi.spyOn(ServiceLocator.getUiManager(), 'toast').mockImplementation(() => undefined);
        const savedDisable = settingsManager.isDisableSensors;

        settingsManager.isDisableSensors = true;
        try {
          searchManager.doSearch('NOSUCHSENSORNAME');
          flushMissToast();
          expect(toast).toHaveBeenCalledWith(expect.stringContaining('not searchable in this view'), expect.anything(), false);
        } finally {
          settingsManager.isDisableSensors = savedDisable;
        }
      });
    });

    it('disabling the satellite type removes satellites from results', () => {
      settingsManager.searchableTypes = { ...settingsManager.searchableTypes, satellite: false };
      searchManager.doSearch('ZARYA');
      expect(settingsManager.lastSearchResults).toEqual([]);
    });

    describe('Filter Menu hides objects from search', () => {
      const savedFilter = settingsManager.filter;
      const ambient = (globalThis as unknown as { settingsManager?: typeof settingsManager }).settingsManager;
      const savedAmbientFilter = ambient?.filter;
      // search-query reads the imported settingsManager, color-scheme-manager the ambient global: set both.
      const setFilter = (filter: typeof settingsManager.filter) => {
        settingsManager.filter = filter;
        if (ambient) {
          ambient.filter = filter;
        }
      };
      let colorSchemeSpy: ReturnType<typeof vi.spyOn>;

      beforeEach(() => {
        // The real "is...Off" checks; they read only settingsManager.filter.
        const colorSchemeManager = Object.assign(Object.create(ColorSchemeManager.prototype) as ColorSchemeManager, { calculateColorBuffers: vi.fn() });

        colorSchemeSpy = vi.spyOn(ServiceLocator, 'getColorSchemeManager').mockReturnValue(colorSchemeManager);
        objects.push(new Satellite({ ...defaultSat, id: 4, name: 'FENGYUN 1C DEB', sccNum: '29228', type: SpaceObjectType.DEBRIS }));
        wireUpServiceLocator(buildCatalog(objects));
      });

      afterEach(() => {
        settingsManager.filter = savedFilter;
        if (ambient) {
          ambient.filter = savedAmbientFilter ?? {};
        }
        colorSchemeSpy.mockRestore();
      });

      it('does not return a satellite a filter hides, by name or by NORAD number', () => {
        setFilter({ debris: false });
        searchManager.doSearch('FENGYUN');
        expect(settingsManager.lastSearchResults).toEqual([]);
        searchManager.doSearch('29228');
        expect(settingsManager.lastSearchResults).toEqual([]);
        // Unfiltered objects still match.
        searchManager.doSearch('25544');
        expect(settingsManager.lastSearchResults).toEqual([0]);

        setFilter({ debris: true });
        searchManager.doSearch('29228');
        expect(settingsManager.lastSearchResults).toEqual([4]);
      });

      it('hides ground sensors and launch sites with their filters', () => {
        settingsManager.searchableTypes = { ...settingsManager.searchableTypes, sensor: true, launchSite: true };
        setFilter({ groundSensors: false, launchFacilities: false });
        searchManager.doSearch('CAPE');
        expect(settingsManager.lastSearchResults).toEqual([]);
        searchManager.doSearch('BAIKONUR');
        expect(settingsManager.lastSearchResults).toEqual([]);
      });

      it('re-runs the open search when a filter changes', () => {
        searchManager.init();
        searchManager.isResultsOpen = true;
        (document.getElementById('search') as HTMLInputElement).value = 'FENGYUN';
        const doSearch = vi.spyOn(searchManager, 'doSearch');

        EventBus.getInstance().emit(EventBusEvent.filterChanged);
        expect(doSearch).toHaveBeenCalledWith('FENGYUN');
      });
    });

    it('drops blank tokens that groups without catalog numbers wrote into #search', () => {
      searchManager.doSearch('25544,,, ,');
      expect((document.getElementById('search') as HTMLInputElement).value).toBe('25544');
      expect(settingsManager.lastSearchResults).toEqual([0]);

      // A list of only blank tokens is an empty search.
      (document.getElementById('search') as HTMLInputElement).value = ',,,';
      searchManager.doSearch(',,,');
      expect((document.getElementById('search') as HTMLInputElement).value).toBe('');
    });

    it('hides stale rows when the query drops below the minimum length', () => {
      settingsManager.minimumSearchCharacters = 3;
      searchManager.doSearch('ZARYA');
      searchManager.isResultsOpen = true;
      const hide = vi.spyOn(searchManager, 'hideResults');

      searchManager.doSearch('ZA');
      expect(hide).toHaveBeenCalled();
    });

    it('"Minimum Characters Before Searching" is inclusive: N typed characters search', () => {
      settingsManager.minimumSearchCharacters = 3;
      searchManager.doSearch('ISS');
      expect(settingsManager.lastSearchResults).toEqual([0]);

      settingsManager.lastSearchResults = [];
      searchManager.doSearch('IS');
      expect(settingsManager.lastSearchResults).toEqual([]);
    });

    it('a comma-list term at exactly the minimum length still resolves', () => {
      settingsManager.minimumSearchCharacters = 5;
      searchManager.doSearch('25544,43013');
      expect(settingsManager.lastSearchResults).toContain(0);
    });

    it('hides a MIRV child until it separates, then includes it', () => {
      const rv = new MissileObject({
        id: 4,
        name: 'RV_4',
        active: true,
        desc: 'Test (TST)',
        latList: [0, 0],
        lonList: [0, 0],
        altList: [100, 200],
        timeList: [0, 1000],
        startTime: 0,
        maxAlt: 200,
        country: 'USA',
        launchVehicle: 'TST',
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
      } as any);

      objects.push(rv);
      wireUpServiceLocator(buildCatalog(objects));

      // Before separation the child is hidden, so the RV_ search must not list it.
      const visibleSpy = vi.spyOn(rv, 'isVisibleNow').mockReturnValue(false);

      searchManager.doSearch('RV_');
      expect(settingsManager.lastSearchResults).toEqual([]);

      // Once it separates it appears (the plugin re-runs this search at that moment).
      visibleSpy.mockReturnValue(true);
      searchManager.doSearch('RV_');
      expect(settingsManager.lastSearchResults).toEqual([4]);
    });
  });
});

describe('SearchManager interactions', () => {
  let mgr: SearchManager;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const p = () => mgr as any;

  beforeEach(() => {
    setupStandardEnvironment([SelectSatManager, TopMenu]);
    // Provide the search DOM the interactive paths read, as queryable body nodes.
    for (const id of ['ui-wrapper', 'search-holder', 'search', 'search-results', 'search-icon']) {
      document.getElementById(id)?.remove();
    }
    document.body.insertAdjacentHTML(
      'beforeend',
      '<div id="ui-wrapper"></div><div id="search-holder"></div><input id="search" /><div id="search-results"></div><div id="search-icon"></div>'
    );
    // jsdom does not implement scrollIntoView.
    Element.prototype.scrollIntoView = vi.fn();
    mgr = new SearchManager();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('cancels the chord letter inserted right after Shift+F focuses search (#163)', () => {
    const searchEl = document.getElementById('search') as HTMLInputElement;

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (SearchManager as any).swallowChordCharacter_();
    const chord = new InputEvent('beforeinput', { data: 'F', cancelable: true });

    searchEl.dispatchEvent(chord);
    expect(chord.defaultPrevented).toBe(true);

    // One-shot: the next letter is typed normally.
    const next = new InputEvent('beforeinput', { data: 'i', cancelable: true });

    searchEl.dispatchEvent(next);
    expect(next.defaultPrevented).toBe(false);
  });

  it('init wires the top-menu button and keyboard shortcut without throwing', () => {
    expect(() => mgr.init()).not.toThrow();

    const handle = attachTopMenuNavHost(() => []);
    const ids = getTopMenuNavItems().map((n) => n.id);

    handle.dispose();
    expect(ids).toContain('search-btn');
  });

  it('dropBlankTokens removes empty tokens and keeps one trailing comma only while typing', () => {
    expect(SearchManager.dropBlankTokens('1,,2,')).toBe('1,2');
    expect(SearchManager.dropBlankTokens(',,')).toBe('');
    expect(SearchManager.dropBlankTokens('ISS (ZARYA)')).toBe('ISS (ZARYA)');
    expect(SearchManager.dropBlankTokens('25544,', true)).toBe('25544,');
    expect(SearchManager.dropBlankTokens('25544,,', true)).toBe('25544,');
  });

  it('the placeholder names the real search chord (Shift+F) exactly once', () => {
    expect(SearchManager.placeholderWithHint('Search...')).toBe('Search... (Shift+F)');
    expect(SearchManager.placeholderWithHint('Search... (Shift+F)')).toBe('Search... (Shift+F)');
  });

  it('hideResults removes the old result rows', () => {
    const results = document.getElementById('search-results') as HTMLElement;

    results.innerHTML = '<div class="search-result" data-obj-id="0">ISS</div>';
    mgr.hideResults();
    expect(results.querySelectorAll('.search-result')).toHaveLength(0);
  });

  it('doArraySearch builds a comma-separated list of sccNums', () => {
    const catalog = {
      objectCache: [new Satellite({ ...defaultSat, id: 0, sccNum: '00005' }), new Satellite({ ...defaultSat, id: 1, sccNum: '25544' })],
    } as unknown as CatalogManager;

    // The Satellite constructor normalizes leading zeros: '00005' -> '5'.
    expect(SearchManager.doArraySearch(catalog, [0, 1])).toBe('5,25544');
  });

  it('getCurrentSearch reflects the input only when results are open', () => {
    (document.getElementById('search') as HTMLInputElement).value = 'ISS';

    mgr.isResultsOpen = false;
    expect(mgr.getCurrentSearch()).toBe('');

    mgr.isResultsOpen = true;
    expect(mgr.getCurrentSearch()).toBe('ISS');
  });

  it('getCurrentSearch keeps the query after a phone collapse and drops it on hideResults', () => {
    (document.getElementById('search') as HTMLInputElement).value = 'ISS';
    mgr.isResultsOpen = true;
    (mgr as unknown as { collapseResults_: () => void }).collapseResults_();

    expect(mgr.isResultsOpen).toBe(false);
    expect(mgr.getCurrentSearch()).toBe('ISS');

    mgr.hideResults();
    (document.getElementById('search') as HTMLInputElement).value = 'ISS';
    expect(mgr.getCurrentSearch()).toBe('');
  });

  it('mirrors the open results list onto the body so toasts can move off it', () => {
    // Toast cards covered the first result rows and swallowed their clicks (zoom QA 2026-10-24)
    mgr.isResultsOpen = true;
    expect(document.body.classList.contains(SearchManager.RESULTS_OPEN_BODY_CLASS)).toBe(true);

    mgr.isResultsOpen = false;
    expect(document.body.classList.contains(SearchManager.RESULTS_OPEN_BODY_CLASS)).toBe(false);
  });

  it('getLastResultGroup returns the cached group', () => {
    const group = { foo: 'bar' };

    p().lastResultGroup_ = group;
    expect(mgr.getLastResultGroup()).toBe(group);
  });

  it('fillResultBox renders a highlighted row for each search-result type', () => {
    const sat = new Satellite({ ...defaultSat, id: 0, sccNum: '25544', intlDes: '1998-067A', launchVehicle: 'Proton-K' });

    Object.assign(sat, { altName: 'ZARYA', bus: 'BoeingBus' });
    ServiceLocator.getCatalogManager().objectCache = [sat, defaultMisl] as never;
    ServiceLocator.getDotsManager().positionData = null as never;

    const results = [
      { id: 0, searchType: SearchResultType.OBJECT_NAME, strIndex: 0, patlen: 3 },
      { id: 0, searchType: SearchResultType.NORAD_ID, strIndex: 0, patlen: 5 },
      { id: 0, searchType: SearchResultType.NORAD_ID_A5, strIndex: 0, patlen: 5 },
      { id: 0, searchType: SearchResultType.INTLDES, strIndex: 0, patlen: 4 },
      { id: 0, searchType: SearchResultType.ALT_NAME, strIndex: 0, patlen: 2 },
      { id: 0, searchType: SearchResultType.LAUNCH_VEHICLE, strIndex: 0, patlen: 6 },
      { id: 0, searchType: SearchResultType.BUS, strIndex: 0, patlen: 6 },
      { id: 1, searchType: SearchResultType.MISSILE, strIndex: 0, patlen: 5 },
      { id: 0, searchType: SearchResultType.STAR, strIndex: 0, patlen: 4 },
    ];

    expect(() => mgr.fillResultBox(results, ServiceLocator.getCatalogManager(), 50)).not.toThrow();

    const rows = document.getElementById('search-results')!.querySelectorAll('.search-result');

    expect(rows.length).toBe(results.length);
    // totalFound (50) > results.length renders the "showing N of M" banner.
    expect(document.getElementById('search-results')!.querySelector('.search-result-limit')).not.toBeNull();
    expect(document.getElementById('search-results')!.querySelector('.search-result-count')!.textContent).toContain('50');
  });

  it('fillResultBox escapes catalog strings instead of rendering them as markup', () => {
    // Names from an external ?tle= catalog reach the result box verbatim.
    const payload = '<img src=x onerror="window.__ktXss=1">';
    const sat = new Satellite({ ...defaultSat, id: 0, name: `EVIL ${payload}`, sccNum: '25544', intlDes: '1998-067A', launchVehicle: `LV ${payload}` });

    Object.assign(sat, { altName: `ALT ${payload}`, bus: `BUS ${payload}` });
    ServiceLocator.getCatalogManager().objectCache = [sat] as never;
    ServiceLocator.getDotsManager().positionData = null as never;
    const results = [
      { id: 0, searchType: SearchResultType.OBJECT_NAME, strIndex: 0, patlen: 7 },
      { id: 0, searchType: SearchResultType.ALT_NAME, strIndex: 0, patlen: 6 },
      { id: 0, searchType: SearchResultType.BUS, strIndex: 0, patlen: 6 },
      { id: 0, searchType: SearchResultType.LAUNCH_VEHICLE, strIndex: 0, patlen: 6 },
      { id: 0, searchType: SearchResultType.MODULE, strIndex: 0, patlen: 5, moduleName: payload, moduleScc: '26400' },
    ];

    mgr.fillResultBox(results, ServiceLocator.getCatalogManager(), results.length);
    const box = document.getElementById('search-results')!;
    const rows = box.querySelectorAll('.search-result');

    expect(box.querySelector('img')).toBeNull();
    // The matched slice is still highlighted, and the full name reads back as plain text.
    expect(rows[0].querySelector('.search-hilight')!.textContent).toBe('EVIL <i');
    expect(rows[0].querySelector('.truncate-search')!.textContent).toBe(`EVIL ${payload}`);
    expect(rows[1].querySelector('.truncate-search')!.textContent).toBe(`ALT ${payload}`);
    expect(rows[2].querySelector('.search-result-scc')!.textContent).toBe(`BUS ${payload}`);
    expect(rows[3].querySelector('.search-result-scc')!.textContent).toBe(`LV ${payload}`);
    expect(rows[4].querySelector('.search-module-note')!.textContent).toContain(payload);
  });

  it('fillResultBox renders a module row whose note wraps instead of truncating (#461)', () => {
    const sat = new Satellite({ ...defaultSat, id: 0, name: 'ISS (ZARYA)', sccNum: '25544' });

    ServiceLocator.getCatalogManager().objectCache = [sat] as never;
    ServiceLocator.getDotsManager().positionData = null as never;
    const results = [
      { id: 0, searchType: SearchResultType.MODULE, strIndex: 0, patlen: 5, moduleName: 'Zvezda', moduleScc: '26400' },
      { id: 0, searchType: SearchResultType.OBJECT_NAME, strIndex: 0, patlen: 3 },
    ];

    mgr.fillResultBox(results, ServiceLocator.getCatalogManager(), 2);
    const rows = document.getElementById('search-results')!.querySelectorAll('.search-result');
    const moduleName = rows[0].querySelector('.truncate-search')!;

    expect(moduleName.classList.contains('search-module-row')).toBe(true);
    expect(moduleName.querySelector('.search-module-note')!.textContent).toContain('Zvezda 26400');
    // Other rows keep the single-line truncating name column.
    expect(rows[1].querySelector('.truncate-search')!.classList.contains('search-module-row')).toBe(false);
  });

  it('fillResultBox adds a "docked to" note to a docked vehicle row and leaves others alone (#463)', () => {
    const dragon = new Satellite({ ...defaultSat, id: 3, name: 'CREW DRAGON 12', sccNum: '67796' });
    const other = new Satellite({ ...defaultSat, id: 4, name: 'ISS OBJECT XZ', sccNum: '67683' });

    ServiceLocator.getCatalogManager().objectCache = [undefined, undefined, undefined, dragon, other] as never;
    ServiceLocator.getDotsManager().positionData = null as never;
    setDockedVehicles(new Map([[3, '25544']]));
    try {
      mgr.fillResultBox(
        [
          { id: 3, searchType: SearchResultType.OBJECT_NAME, strIndex: 0, patlen: 5 },
          { id: 4, searchType: SearchResultType.OBJECT_NAME, strIndex: 0, patlen: 3 },
        ],
        ServiceLocator.getCatalogManager(),
        2
      );
      const rows = document.getElementById('search-results')!.querySelectorAll('.search-result');

      expect(rows[0].querySelector('.search-module-note')!.textContent).toBe('docked to the ISS');
      expect(rows[0].querySelector('.truncate-search')!.classList.contains('search-module-row')).toBe(true);
      expect(rows[1].querySelector('.search-module-note')).toBeNull();
    } finally {
      setDockedVehicles(new Map());
    }
  });

  it('fillResultBox always shows how many objects matched, even below the limit', () => {
    const sat = new Satellite({ ...defaultSat, id: 0, sccNum: '25544' });

    ServiceLocator.getCatalogManager().objectCache = [sat] as never;
    ServiceLocator.getDotsManager().positionData = null as never;
    const row = { id: 0, searchType: SearchResultType.OBJECT_NAME, strIndex: 0, patlen: 3 };

    mgr.fillResultBox([row, row, row], ServiceLocator.getCatalogManager(), 3);
    const countEl = document.getElementById('search-results')!.querySelector('.search-result-count')!;

    expect(countEl.textContent).toContain('3');
    expect(countEl.textContent).not.toContain('Showing');
    // The count line is not a selectable result row.
    expect(document.querySelectorAll('.search-result').length).toBe(3);
  });

  it('brings selectable phone rows to the top of a previously scrolled list', () => {
    const catalog = ServiceLocator.getCatalogManager();
    const dots = ServiceLocator.getDotsManager();
    const wasMobile = settingsManager.isMobileModeEnabled;
    const box = document.getElementById('search-results')!;

    catalog.objectCache = [0, 1, 2].map((id) => new Satellite({ ...defaultSat, id, sccNum: String(25544 + id) })) as never;
    dots.positionData = new Float32Array(9);
    vi.spyOn(dots, 'getCurrentPosition').mockImplementation((id) => ({ x: id, y: 0, z: 0 }) as never);
    const rows = [0, 2, 1].map((id) => ({ id, searchType: SearchResultType.NORAD_ID, strIndex: 0, patlen: 3 }));
    const ids = () => Array.from(box.querySelectorAll<HTMLElement>('.search-result'), (row) => row.dataset.objId);

    try {
      settingsManager.isMobileModeEnabled = true;
      box.scrollTop = 165;
      mgr.fillResultBox(rows, catalog);
      expect(ids()).toEqual(['2', '1', '0']);
      expect(box.scrollTop).toBe(0);
      settingsManager.isMobileModeEnabled = false;
      mgr.fillResultBox(rows, catalog);
      expect(ids()).toEqual(['0', '2', '1']);
    } finally {
      settingsManager.isMobileModeEnabled = wasMobile;
    }
  });

  it('fillResultBox closes the plugin drawer on phones only (#216)', () => {
    const sat = new Satellite({ ...defaultSat, id: 0, sccNum: '25544' });

    ServiceLocator.getCatalogManager().objectCache = [sat] as never;
    ServiceLocator.getDotsManager().positionData = null as never;
    const close = vi.fn();

    vi.spyOn(ServiceLocator, 'getUiManager').mockReturnValue({ pluginDrawer: { close }, hideSideMenus: vi.fn() } as never);
    const row = { id: 0, searchType: SearchResultType.OBJECT_NAME, strIndex: 0, patlen: 3 };
    const wasMobile = settingsManager.isMobileModeEnabled;

    settingsManager.isMobileModeEnabled = false;
    mgr.fillResultBox([row], ServiceLocator.getCatalogManager(), 1);
    expect(close).not.toHaveBeenCalled();

    settingsManager.isMobileModeEnabled = true;
    mgr.fillResultBox([row], ServiceLocator.getCatalogManager(), 1);
    expect(close).toHaveBeenCalledTimes(1);
    settingsManager.isMobileModeEnabled = wasMobile;
  });

  it('addListeners_ routes the input event to doSearch and the icon click to toggleSearch', () => {
    p().addListeners_();
    const searchSpy = vi.spyOn(mgr, 'doSearch').mockImplementation(() => undefined);
    const toggleSpy = vi.spyOn(mgr, 'toggleSearch').mockImplementation(() => undefined);

    (document.getElementById('search') as HTMLInputElement).value = 'abc';
    document.getElementById('search')!.dispatchEvent(new Event('input'));
    expect(searchSpy).toHaveBeenCalledWith('abc');

    document.getElementById('search-icon')!.dispatchEvent(new Event('click'));
    expect(toggleSpy).toHaveBeenCalled();
  });

  it('phone: a pointerdown outside the search box collapses the results list but keeps the query', () => {
    p().addListeners_();
    const input = document.getElementById('search') as HTMLInputElement;
    const results = document.getElementById('search-results')!;
    const wasMobile = settingsManager.isMobileModeEnabled;

    settingsManager.isMobileModeEnabled = true;
    input.value = 'ISS';
    results.innerHTML = '<div class="search-result"></div>';
    mgr.isResultsOpen = true;

    // Inside the list: stays open.
    results.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    expect(mgr.isResultsOpen).toBe(true);

    // On the map: closes the list, keeps the query.
    document.body.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    expect(mgr.isResultsOpen).toBe(false);
    expect(results.innerHTML).toBe('');
    expect(input.value).toBe('ISS');

    // Desktop: untouched.
    settingsManager.isMobileModeEnabled = false;
    mgr.isResultsOpen = true;
    document.body.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    expect(mgr.isResultsOpen).toBe(true);
    settingsManager.isMobileModeEnabled = wasMobile;
  });

  // #855: clicking any search result rotates the camera toward the object.
  const clickFirstResult = (objId: number) => {
    p().addListeners_();
    document.getElementById('search-results')!.innerHTML = `<div class="search-result" data-obj-id="${objId}"></div>`;
    (document.querySelector('.search-result') as HTMLElement).dispatchEvent(new Event('click', { bubbles: true }));
  };

  // Desktop keeps the list open so users can browse several results (reverses #481 at Ted's request).
  it('desktop: clicking a result keeps the list open and the query', () => {
    const wasMobile = settingsManager.isMobileModeEnabled;

    settingsManager.isMobileModeEnabled = false;
    vi.spyOn(ServiceLocator.getCatalogManager(), 'getObject').mockReturnValue(defaultSensor);
    vi.spyOn(ServiceLocator.getMainCamera(), 'lookAtLatLon').mockImplementation(() => undefined);
    vi.spyOn(PluginRegistry.getPlugin(SelectSatManager)!, 'selectSat').mockImplementation(() => undefined);
    (document.getElementById('search') as HTMLInputElement).value = 'ISS';
    p().isResultsOpen = true;

    clickFirstResult(defaultSensor.id);

    expect(p().isResultsOpen).toBe(true);
    expect(document.querySelector('.search-result')).not.toBeNull();
    expect((document.getElementById('search') as HTMLInputElement).value).toBe('ISS');
    settingsManager.isMobileModeEnabled = wasMobile;
  });

  it('phone: clicking a result closes the list, keeps the query and drops the keyboard', () => {
    const wasMobile = settingsManager.isMobileModeEnabled;

    settingsManager.isMobileModeEnabled = true;
    vi.spyOn(ServiceLocator.getCatalogManager(), 'getObject').mockReturnValue(defaultSensor);
    vi.spyOn(ServiceLocator.getMainCamera(), 'lookAtLatLon').mockImplementation(() => undefined);
    vi.spyOn(PluginRegistry.getPlugin(SelectSatManager)!, 'selectSat').mockImplementation(() => undefined);
    const input = document.getElementById('search') as HTMLInputElement;
    const blur = vi.spyOn(input, 'blur');

    input.value = 'ISS';
    p().isResultsOpen = true;

    clickFirstResult(defaultSensor.id);

    expect(p().isResultsOpen).toBe(false);
    expect(input.value).toBe('ISS');
    expect(blur).toHaveBeenCalled();
    settingsManager.isMobileModeEnabled = wasMobile;
  });

  it('clicking a star result rotates the camera via lookAtStar', () => {
    const star = new Star({ id: 5, name: 'VEGA', ra: 0 as Radians, dec: 0 as Radians });

    vi.spyOn(ServiceLocator.getCatalogManager(), 'getObject').mockReturnValue(star);
    const lookAtStarSpy = vi.fn();

    ServiceLocator.getMainCamera().lookAtStar = lookAtStarSpy;

    clickFirstResult(5);
    expect(lookAtStarSpy).toHaveBeenCalledWith(star);
  });

  it('clicking a launch-site result rotates the camera to its lat/lon', () => {
    const site = new LaunchSite({ id: 6, name: 'KOUROU', lat: 5.2 as Degrees, lon: -52.7 as Degrees, alt: 0 });

    vi.spyOn(ServiceLocator.getCatalogManager(), 'getObject').mockReturnValue(site);
    const lookAtLatLonSpy = vi.spyOn(ServiceLocator.getMainCamera(), 'lookAtLatLon').mockImplementation(() => undefined);

    vi.spyOn(PluginRegistry.getPlugin(SelectSatManager)!, 'selectSat').mockImplementation(() => undefined);

    clickFirstResult(6);
    expect(lookAtLatLonSpy).toHaveBeenCalledWith(5.2, -52.7, expect.anything(), expect.anything());
  });

  it('clicking a sensor result rotates the camera to its lat/lon', () => {
    vi.spyOn(ServiceLocator.getCatalogManager(), 'getObject').mockReturnValue(defaultSensor);
    const lookAtLatLonSpy = vi.spyOn(ServiceLocator.getMainCamera(), 'lookAtLatLon').mockImplementation(() => undefined);

    vi.spyOn(PluginRegistry.getPlugin(SelectSatManager)!, 'selectSat').mockImplementation(() => undefined);

    clickFirstResult(defaultSensor.id);
    expect(lookAtLatLonSpy).toHaveBeenCalledWith(defaultSensor.lat, defaultSensor.lon, expect.anything(), expect.anything());
  });

  it('keyboard ArrowDown selects the first result row', () => {
    document.getElementById('search-results')!.innerHTML = '<div class="search-result" data-obj-id="0"></div><div class="search-result" data-obj-id="1"></div>';
    const setHoverId = vi.fn();

    vi.spyOn(ServiceLocator, 'getHoverManager').mockReturnValue({ setHoverId } as never);
    p().addListeners_();

    const evt = new KeyboardEvent('keydown', { key: 'ArrowDown' });

    document.getElementById('search')!.dispatchEvent(evt);

    expect(p().selectedIndex_).toBe(0);
    expect(setHoverId).toHaveBeenCalledWith(0);
  });

  it('Enter on a single result clicks it without ArrowDown', () => {
    document.getElementById('search-results')!.innerHTML = '<div class="search-result" data-obj-id="0"></div>';
    p().addListeners_();
    const clicked = vi.fn();

    document.querySelector('.search-result')!.addEventListener('click', clicked);
    document.getElementById('search')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));

    expect(clicked).toHaveBeenCalledTimes(1);
  });

  it('Enter with several results and none highlighted does not click', () => {
    document.getElementById('search-results')!.innerHTML = '<div class="search-result" data-obj-id="0"></div><div class="search-result" data-obj-id="1"></div>';
    p().addListeners_();
    const clicked = vi.fn();

    document.querySelectorAll('.search-result').forEach((el) => {
      el.addEventListener('click', clicked);
    });
    document.getElementById('search')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));

    expect(clicked).not.toHaveBeenCalled();
  });

  it('updateSelectedResult_ marks the selected row and updates hover', () => {
    document.getElementById('search-results')!.innerHTML = '<div class="search-result" data-obj-id="7"></div><div class="search-result" data-obj-id="9"></div>';
    const rows = document.querySelectorAll('.search-result');

    rows.forEach((r) => {
      (r as HTMLElement).scrollIntoView = vi.fn();
    });
    vi.spyOn(ServiceLocator, 'getHoverManager').mockReturnValue({ setHoverId: vi.fn() } as never);
    p().selectedIndex_ = 1;
    p().updateSelectedResult_(rows);

    expect((rows[1] as HTMLElement).classList.contains('search-result--selected')).toBe(true);
  });

  it('right-click and pointer leave on the results list clear the stuck hover card', () => {
    const setHoverId = vi.fn();

    vi.spyOn(ServiceLocator, 'getHoverManager').mockReturnValue({ setHoverId } as never);
    document.body.insertAdjacentHTML('beforeend', '<div id="sat-hoverbox" style="display: flex;"></div>');
    p().addListeners_();
    const resultsEl = document.getElementById('search-results')!;

    ServiceLocator.getUiManager().searchHoverSatId = 5;
    resultsEl.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true }));
    expect(ServiceLocator.getUiManager().searchHoverSatId).toBe(-1);
    expect(setHoverId).toHaveBeenCalledWith(-1);
    expect(document.getElementById('sat-hoverbox')!.style.display).toBe('none');

    document.getElementById('sat-hoverbox')!.style.display = 'flex';
    ServiceLocator.getUiManager().searchHoverSatId = 6;
    resultsEl.dispatchEvent(new Event('pointerleave'));
    expect(ServiceLocator.getUiManager().searchHoverSatId).toBe(-1);
    expect(document.getElementById('sat-hoverbox')!.style.display).toBe('none');
    document.getElementById('sat-hoverbox')!.remove();
  });
});

describe('searchTypeBadgeLabel', () => {
  it('names object kinds with the translated searchManager.type* strings', () => {
    expect(searchTypeBadgeLabel(SearchResultType.STAR)).toBe(t7e('searchManager.typeStar'));
    expect(searchTypeBadgeLabel(SearchResultType.SENSOR)).toBe(t7e('searchManager.typeSensor'));
    expect(searchTypeBadgeLabel(SearchResultType.LAUNCH_SITE)).toBe(t7e('searchManager.typeLaunchSite'));
    expect(searchTypeBadgeLabel(SearchResultType.PLANET)).toBe(t7e('searchManager.typePlanet'));
    expect(searchTypeBadgeLabel(SearchResultType.LAUNCH_SITE)).not.toBe('SITE');
  });

  it('keeps the short field-match codes', () => {
    expect(searchTypeBadgeLabel(SearchResultType.OBJECT_NAME)).toBe('NAME');
    expect(searchTypeBadgeLabel(SearchResultType.NORAD_ID_A5)).toBe('NORAD');
    expect(searchTypeBadgeLabel(SearchResultType.MISSILE)).toBe('MISSILE');
  });
});
