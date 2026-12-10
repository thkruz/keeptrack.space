/* eslint-disable dot-notation */
import { MenuMode } from '@app/engine/core/interfaces';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { EventBus } from '@app/engine/events/event-bus';
import { EventBusEvent } from '@app/engine/events/event-bus-events';
import { t7e } from '@app/engine/locales/keys';
import { getMaterialSelectItems, isMaterialSelectArrayBacked } from '@app/engine/ui/material-select';
import { errorManagerInstance } from '@app/engine/utils/errorManager';
import { getEl } from '@app/engine/utils/get-el';
import { KeepTrack } from '@app/keeptrack';
import { FindSatPlugin, SearchSatParams } from '@app/plugins/find-sat/find-sat';
import { buildFindSatExportRows } from '@app/plugins/find-sat/find-sat-export';
import { Kilometers, PayloadStatus, Satellite, SpaceObjectType } from '@ootk/src/main';
import { defaultSat } from '@test/environment/apiMocks';
import { mockUiManager, setupStandardEnvironment } from '@test/environment/standard-env';
import { standardPluginMenuButtonTests, standardPluginSuite, websiteInit } from '@test/generic-tests';
import { vi } from 'vitest';

// eslint-disable-next-line max-lines-per-function
describe('FindSatPlugin_class', () => {
  beforeEach(() => {
    KeepTrack.getInstance().containerRoot.innerHTML = '';
    setupStandardEnvironment();
  });

  standardPluginSuite(FindSatPlugin);
  standardPluginMenuButtonTests(FindSatPlugin);

  // =========================================================================
  // Composition config method tests
  // =========================================================================

  describe('getBottomIconConfig', () => {
    it('should return correct bottom icon configuration', () => {
      const plugin = new FindSatPlugin();
      const config = plugin.getBottomIconConfig();

      expect(config.elementName).toBe('find-satellite-bottom-icon');
      expect(config.label).toBe('Find Satellite');
      expect(config.image).toBeDefined();
      expect(config.menuMode).toContain(MenuMode.CATALOG);
      expect(config.menuMode).toContain(MenuMode.ALL);
    });
  });

  describe('getSideMenuConfig', () => {
    it('should return correct side menu configuration', () => {
      const plugin = new FindSatPlugin();
      const config = plugin.getSideMenuConfig();

      expect(config.elementName).toBe('findByLooks-menu');
      expect(config.title).toBe('Find Satellite');
      expect(config.html).toContain('findByLooks-menu');
      expect(config.dragOptions).toBeDefined();
      expect(config.dragOptions?.isDraggable).toBe(true);
      expect(config.dragOptions?.minWidth).toBe(500);
      expect(config.dragOptions?.maxWidth).toBe(700);
    });
  });

  describe('getHelpConfig', () => {
    it('should return help configuration with structured sections', () => {
      const plugin = new FindSatPlugin();
      const config = plugin.getHelpConfig();

      expect(config.title).toBeDefined();
      expect(config.sections!.length).toBeGreaterThanOrEqual(3);
      expect(config.sections![0].image?.src).toContain('img/help/find-sat/');
      expect(config.tips!.length).toBeGreaterThan(0);
      // The shortcut row is derived from the registry at render time, not hand-written here.
      expect(config.shortcuts).toBeUndefined();
    });
  });

  describe('getKeyboardShortcuts', () => {
    it('should return keyboard shortcuts with Ctrl+F', () => {
      const plugin = new FindSatPlugin();
      const shortcuts = plugin.getKeyboardShortcuts();

      expect(shortcuts).toHaveLength(1);
      // Lowercase 'f' + ctrl is Ctrl+F; uppercase 'F' would be Ctrl+Shift+F.
      expect(shortcuts[0].key).toBe('f');
      expect(shortcuts[0].ctrl).toBe(true);
      expect(shortcuts[0].callback).toBeInstanceOf(Function);
    });

    it('should call bottomMenuClicked when shortcut callback is executed', () => {
      const plugin = new FindSatPlugin();
      const shortcuts = plugin.getKeyboardShortcuts();
      const spy = vi.spyOn(plugin, 'bottomMenuClicked').mockImplementation(() => undefined);

      shortcuts[0].callback();

      expect(spy).toHaveBeenCalled();
      spy.mockRestore();
    });
  });

  // =========================================================================
  // onDownload tests
  // =========================================================================

  describe('onDownload', () => {
    it('should warn if no search has been run', () => {
      const plugin = new FindSatPlugin();
      const warnSpy = vi.spyOn(errorManagerInstance, 'warn').mockImplementation(() => undefined);

      plugin.onDownload();

      expect(warnSpy).toHaveBeenCalled();
      warnSpy.mockRestore();
    });

    it('should not warn if search has been run', () => {
      const plugin = new FindSatPlugin();

      websiteInit(plugin);

      // Run a search first
      const incInput = getEl('fbl-inc') as HTMLInputElement;

      incInput.value = '50';
      plugin['findByLooksSubmit_']();

      const warnSpy = vi.spyOn(errorManagerInstance, 'warn').mockImplementation(() => undefined);

      plugin.onDownload();

      expect(warnSpy).not.toHaveBeenCalled();
      warnSpy.mockRestore();
    });
  });

  // =========================================================================
  // printLastResults tests
  // =========================================================================

  describe('printLastResults', () => {
    it('should call errorManagerInstance.info', () => {
      const plugin = new FindSatPlugin();
      const infoSpy = vi.spyOn(errorManagerInstance, 'info').mockImplementation(() => undefined);

      plugin.printLastResults();

      expect(infoSpy).toHaveBeenCalled();
      infoSpy.mockRestore();
    });
  });

  // =========================================================================
  // Search filter tests
  // =========================================================================

  const createFindSat = (id: number, bus: string, payload: string): Satellite => {
    const sat = defaultSat.clone();

    sat.id = id;
    sat.sccNum = `${id}`.padStart(5, '0');
    sat.bus = bus;
    sat.payload = payload;

    return sat;
  };

  const initPluginWithCatalog = (sats: Satellite[]): FindSatPlugin => {
    const plugin = new FindSatPlugin();
    const catalogManager = ServiceLocator.getCatalogManager();

    catalogManager.objectCache = sats;
    catalogManager.numSatellites = sats.length;
    catalogManager.sccIndex = Object.fromEntries(sats.map((sat) => [sat.sccNum, sat.id]));
    plugin.init();
    EventBus.getInstance().emit(EventBusEvent.uiManagerInit);
    EventBus.getInstance().emit(EventBusEvent.uiManagerFinal);

    return plugin;
  };

  /**
   * Gives every object a propagated position except the listed ids, which get
   * the 0,0,0 the cruncher writes for a decayed object.
   */
  const setDecayedIds = (decayedIds: number[]): void => {
    const dotsManager = ServiceLocator.getDotsManager();

    dotsManager.positionData = new Float32Array(300).fill(1);
    dotsManager.getCurrentPosition = (id: number) =>
      (decayedIds.includes(id) ? { x: 0, y: 0, z: 0 } : { x: 7000, y: 0, z: 0 }) as ReturnType<typeof dotsManager.getCurrentPosition>;
  };

  const getSelectValues = (selectId: string): string[] => getMaterialSelectItems(getEl(selectId) as HTMLSelectElement).map((option) => option.value);

  const defaultSearchParams = (): SearchSatParams =>
    ({
      argPe: Number.NaN,
      argPeMarg: Number.NaN,
      az: Number.NaN,
      azMarg: Number.NaN,
      bus: 'All',
      countryCode: 'All',
      el: Number.NaN,
      elMarg: Number.NaN,
      inc: Number.NaN,
      incMarg: Number.NaN,
      objType: 0,
      payload: 'All',
      period: Number.NaN,
      periodMarg: Number.NaN,
      tleAge: Number.NaN,
      tleAgeMarg: Number.NaN,
      raan: Number.NaN,
      raanMarg: Number.NaN,
      rcs: Number.NaN,
      rcsMarg: Number.NaN,
      rng: Number.NaN,
      rngMarg: Number.NaN,
      shape: 'All',
      source: 'All',
    }) as SearchSatParams;

  it('should filter bus options case-insensitively with partial input', () => {
    initPluginWithCatalog([createFindSat(5, 'Starlink', 'Imaging-1'), createFindSat(6, 'Dragon', 'Weather-1'), createFindSat(7, 'Starshield', 'Relay-1')]);

    const busFilter = getEl('fbl-bus-filter') as HTMLInputElement;

    busFilter.value = 'sta';
    busFilter.dispatchEvent(new Event('input'));

    expect(getSelectValues('fbl-bus')).toEqual(['All', 'Starlink', 'Starshield']);
  });

  it('should filter payload options case-insensitively with partial input', () => {
    initPluginWithCatalog([createFindSat(5, 'Starlink', 'Imaging-1'), createFindSat(6, 'Dragon', 'Weather-1'), createFindSat(7, 'Starshield', 'Wideband-1')]);

    const payloadFilter = getEl('fbl-payload-filter') as HTMLInputElement;

    payloadFilter.value = 'WEA';
    payloadFilter.dispatchEvent(new Event('input'));

    expect(getSelectValues('fbl-payload')).toEqual(['All', 'Weather']);
  });

  it('should restore all bus and payload options when filters are cleared', () => {
    initPluginWithCatalog([createFindSat(5, 'Starlink', 'Imaging-1'), createFindSat(6, 'Dragon', 'Weather-1'), createFindSat(7, 'Starshield', 'Relay-1')]);

    const initialBusOptions = getSelectValues('fbl-bus');
    const initialPayloadOptions = getSelectValues('fbl-payload');
    const busFilter = getEl('fbl-bus-filter') as HTMLInputElement;
    const payloadFilter = getEl('fbl-payload-filter') as HTMLInputElement;

    busFilter.value = 'drag';
    busFilter.dispatchEvent(new Event('input'));
    payloadFilter.value = 'ima';
    payloadFilter.dispatchEvent(new Event('input'));
    busFilter.value = '';
    busFilter.dispatchEvent(new Event('input'));
    payloadFilter.value = '';
    payloadFilter.dispatchEvent(new Event('input'));

    expect(getSelectValues('fbl-bus')).toEqual(initialBusOptions);
    expect(getSelectValues('fbl-payload')).toEqual(initialPayloadOptions);
  });

  it('keeps bus, payload and shape options as data and round-trips a chosen bus and payload through the search', async () => {
    const plugin = initPluginWithCatalog([createFindSat(5, 'Starlink', 'Imaging-1'), createFindSat(6, 'Dragon', 'Weather-1'), createFindSat(7, 'Starlink', 'Weather-2')]);
    const bus = getEl('fbl-bus') as HTMLSelectElement;
    const payload = getEl('fbl-payload') as HTMLSelectElement;

    // Only the selected option is an element; the rest are data.
    expect(isMaterialSelectArrayBacked(bus)).toBe(true);
    expect(isMaterialSelectArrayBacked(payload)).toBe(true);
    expect(isMaterialSelectArrayBacked(getEl('fbl-shape') as HTMLSelectElement)).toBe(true);
    expect(bus.options).toHaveLength(1);
    expect(getSelectValues('fbl-bus')).toEqual(['All', 'Dragon', 'Starlink']);

    // Narrow the payload list by typing, then pick from what is left.
    const payloadFilter = getEl('fbl-payload-filter') as HTMLInputElement;

    payloadFilter.value = 'wea';
    payloadFilter.dispatchEvent(new Event('input'));
    expect(getSelectValues('fbl-payload')).toEqual(['All', 'Weather']);

    const onChange = vi.fn();

    bus.addEventListener('change', onChange);
    bus.value = 'Starlink';
    bus.dispatchEvent(new Event('change'));
    payload.value = 'Weather';
    expect(bus.value).toBe('Starlink');
    expect(bus.selectedOptions[0].text).toBe('Starlink');
    expect(payload.value).toBe('Weather');
    expect(onChange).toHaveBeenCalledTimes(1);

    const searchSpy = vi.spyOn(plugin as unknown as { searchSats_: (p: SearchSatParams) => Satellite[] }, 'searchSats_');

    await plugin['findByLooksSubmit_']();
    expect(searchSpy).toHaveBeenCalledWith(expect.objectContaining({ bus: 'Starlink', payload: 'Weather', shape: 'All' }));
    expect((searchSpy.mock.results[0].value as Satellite[]).map((sat) => sat.id)).toEqual([7]);
  });

  it('should keep exact bus and payload search behavior', () => {
    const plugin = initPluginWithCatalog([createFindSat(5, 'Starlink', 'Imaging-1'), createFindSat(6, 'Dragon', 'Weather-1'), createFindSat(7, 'Starlink', 'Weather-2')]);

    const results = plugin['searchSats_']({
      ...defaultSearchParams(),
      bus: 'Starlink',
      payload: 'Imaging',
    });

    expect(results).toHaveLength(1);
    expect(results[0].bus).toBe('Starlink');
    expect(results[0].payload).toBe('Imaging-1');
    expect(mockUiManager.doSearch).toHaveBeenCalledWith('00005');
  });

  describe('search limit cap', () => {
    let priorLimit: number;

    beforeEach(() => {
      priorLimit = settingsManager.searchLimit;
    });

    afterEach(() => {
      settingsManager.searchLimit = priorLimit;
    });

    it('caps displayed results but keeps every match for export and reports the true count', () => {
      const plugin = initPluginWithCatalog([createFindSat(5, 'Starlink', 'Imaging-1'), createFindSat(6, 'Starlink', 'Weather-1'), createFindSat(7, 'Starlink', 'Relay-1')]);
      const toast = vi.spyOn(mockUiManager, 'toast');

      toast.mockClear();

      settingsManager.searchLimit = 2;
      plugin['runSearch_']({ ...defaultSearchParams(), bus: 'Starlink' }, false);

      expect(plugin['lastResults_']).toHaveLength(2);
      expect(plugin['lastAllMatches_']).toHaveLength(3);
      expect(getEl('fbl-result-count')!.textContent).toContain('Showing 2 of 3 matches');
      expect(getEl('fbl-result-count')!.textContent).toContain('Maximum Results in Search');
      expect(toast).toHaveBeenCalledWith(expect.stringContaining('Showing 2 of 3 matches'), expect.anything());
      expect(mockUiManager.doSearch).toHaveBeenCalledWith('00005,00006');
    });

    it('shows the plain count and no cap toast when the limit is not exceeded', () => {
      const plugin = initPluginWithCatalog([createFindSat(5, 'Starlink', 'Imaging-1'), createFindSat(6, 'Starlink', 'Weather-1')]);
      const toast = vi.spyOn(mockUiManager, 'toast');

      toast.mockClear();

      settingsManager.searchLimit = 2;
      plugin['runSearch_']({ ...defaultSearchParams(), bus: 'Starlink' }, false);

      expect(getEl('fbl-result-count')!.textContent).toBe('2 result(s)');
      expect(toast).not.toHaveBeenCalled();
    });
  });

  it('should filter by perigee, apogee and operational status', () => {
    const inBand = createFindSat(5, 'A', 'Imaging-1');
    const tooHigh = createFindSat(6, 'A', 'Imaging-1');
    const debris = createFindSat(7, 'A', 'Imaging-1');

    inBand.perigee = 780 as Kilometers;
    inBand.apogee = 800 as Kilometers;
    inBand.type = SpaceObjectType.PAYLOAD;
    inBand.status = PayloadStatus.NONOPERATIONAL;
    tooHigh.perigee = 1200 as Kilometers;
    tooHigh.apogee = 1210 as Kilometers;
    debris.perigee = 790 as Kilometers;
    debris.apogee = 810 as Kilometers;
    debris.type = SpaceObjectType.DEBRIS;
    const plugin = initPluginWithCatalog([inBand, tooHigh, debris]);

    const band = plugin['searchSats_']({
      ...defaultSearchParams(),
      perigee: 790 as Kilometers,
      perigeeMarg: 20 as Kilometers,
      apogee: 805 as Kilometers,
      apogeeMarg: 20 as Kilometers,
    });

    expect(band.map((sat) => sat.id)).toEqual([5, 7]);

    const inactiveDebris = plugin['searchSats_']({ ...defaultSearchParams(), perigee: 790 as Kilometers, perigeeMarg: 20 as Kilometers, opStatus: 'inactive', objType: [3] });

    expect(inactiveDebris.map((sat) => sat.id)).toEqual([7]);
  });

  it('should accept operational status as the only criterion', () => {
    const active = createFindSat(5, 'A', 'Imaging-1');

    active.type = SpaceObjectType.PAYLOAD;
    active.status = PayloadStatus.OPERATIONAL;
    const plugin = initPluginWithCatalog([active, createFindSat(6, 'A', 'Imaging-1')]);

    setDecayedIds([]);

    expect(plugin['searchSats_']({ ...defaultSearchParams(), opStatus: 'active' }).map((sat) => sat.id)).toContain(5);
  });

  it('export rows include perigee, apogee and status columns', () => {
    const sat = createFindSat(5, 'A', 'Imaging-1');

    sat.type = SpaceObjectType.PAYLOAD;
    sat.status = PayloadStatus.OPERATIONAL;
    const rows = buildFindSatExportRows([sat]);

    expect(rows).toHaveLength(1);
    expect(rows[0]).toHaveProperty('perigee', sat.perigee);
    expect(rows[0]).toHaveProperty('apogee', sat.apogee);
    expect(rows[0].operationalStatus).toBe('Active');
    expect(rows[0].status).toBe(t7e('SatInfoBoxObject.Status.operational'));
  });

  it('export rows report a decayed payload as Inactive / Decayed like the results list', () => {
    const sat = createFindSat(5, 'A', 'Imaging-1');

    sat.type = SpaceObjectType.PAYLOAD;
    sat.status = PayloadStatus.OPERATIONAL;
    const rows = buildFindSatExportRows([sat], () => true);

    expect(rows[0].operationalStatus).toBe('Inactive');
    expect(rows[0].status).toBe('Decayed');
  });

  it('active status filter drops an object whose propagated position is 0,0,0', () => {
    const decayed = createFindSat(5, 'A', 'Imaging-1');
    const live = createFindSat(6, 'A', 'Imaging-1');

    for (const s of [decayed, live]) {
      s.type = SpaceObjectType.PAYLOAD;
      s.status = PayloadStatus.OPERATIONAL;
    }
    const plugin = initPluginWithCatalog([decayed, live]);

    setDecayedIds([5]);

    const activeIds = plugin['searchSats_']({ ...defaultSearchParams(), opStatus: 'active' }).map((s) => s.id);
    const inactiveIds = plugin['searchSats_']({ ...defaultSearchParams(), opStatus: 'inactive' }).map((s) => s.id);

    expect(activeIds).toContain(6);
    expect(activeIds).not.toContain(5);
    expect(inactiveIds).toContain(5);
  });

  it('should find satellites with all inputs set to 0', () => {
    const plugin = new FindSatPlugin();

    websiteInit(plugin);

    const azimuthInput = getEl('fbl-azimuth') as HTMLInputElement;

    azimuthInput.value = '0';
    const elInput = getEl('fbl-elevation') as HTMLInputElement;

    elInput.value = '0';
    const rangeInput = getEl('fbl-range') as HTMLInputElement;

    rangeInput.value = '0';
    const incInput = getEl('fbl-inc') as HTMLInputElement;

    incInput.value = '0';
    const periodInput = getEl('fbl-period') as HTMLInputElement;

    periodInput.value = '0';
    const rcsInput = getEl('fbl-rcs') as HTMLInputElement;

    rcsInput.value = '0';
    const azMargInput = getEl('fbl-azimuth-margin') as HTMLInputElement;

    azMargInput.value = '0';
    const elMargInput = getEl('fbl-elevation-margin') as HTMLInputElement;

    elMargInput.value = '0';
    const rngMargInput = getEl('fbl-range-margin') as HTMLInputElement;

    rngMargInput.value = '0';
    const incMargInput = getEl('fbl-inc-margin') as HTMLInputElement;

    incMargInput.value = '0';
    const periodMargInput = getEl('fbl-period-margin') as HTMLInputElement;

    periodMargInput.value = '0';
    const rcsMargInput = getEl('fbl-rcs-margin') as HTMLInputElement;

    rcsMargInput.value = '0';
    const objTypeInput = getEl('fbl-type') as HTMLInputElement;

    objTypeInput.value = '0';
    const raanInput = getEl('fbl-raan') as HTMLInputElement;

    raanInput.value = '0';
    const raanMargInput = getEl('fbl-raan-margin') as HTMLInputElement;

    raanMargInput.value = '0';
    const argPeInput = getEl('fbl-argPe') as HTMLInputElement;

    argPeInput.value = '0';
    const argPeMargInput = getEl('fbl-argPe-margin') as HTMLInputElement;

    argPeMargInput.value = '0';
    const countryCodeInput = getEl('fbl-country') as HTMLInputElement;

    countryCodeInput.value = '';
    const busInput = getEl('fbl-bus') as HTMLInputElement;

    busInput.value = '';
    const payloadInput = getEl('fbl-payload') as HTMLInputElement;

    payloadInput.value = '';
    const shapeInput = getEl('fbl-shape') as HTMLInputElement;

    shapeInput.value = '';

    expect(() => plugin['findByLooksSubmit_']()).not.toThrow();
  });

  it('should find satellites with all inputs set to 1', () => {
    const plugin = new FindSatPlugin();

    websiteInit(plugin);

    const azimuthInput = getEl('fbl-azimuth') as HTMLInputElement;

    azimuthInput.value = '1';
    const elInput = getEl('fbl-elevation') as HTMLInputElement;

    elInput.value = '1';
    const rangeInput = getEl('fbl-range') as HTMLInputElement;

    rangeInput.value = '1';
    const incInput = getEl('fbl-inc') as HTMLInputElement;

    incInput.value = '1';
    const periodInput = getEl('fbl-period') as HTMLInputElement;

    periodInput.value = '1';
    const rcsInput = getEl('fbl-rcs') as HTMLInputElement;

    rcsInput.value = '1';
    const azMargInput = getEl('fbl-azimuth-margin') as HTMLInputElement;

    azMargInput.value = '1';
    const elMargInput = getEl('fbl-elevation-margin') as HTMLInputElement;

    elMargInput.value = '1';
    const rngMargInput = getEl('fbl-range-margin') as HTMLInputElement;

    rngMargInput.value = '1';
    const incMargInput = getEl('fbl-inc-margin') as HTMLInputElement;

    incMargInput.value = '1';
    const periodMargInput = getEl('fbl-period-margin') as HTMLInputElement;

    periodMargInput.value = '1';
    const rcsMargInput = getEl('fbl-rcs-margin') as HTMLInputElement;

    rcsMargInput.value = '1';
    const objTypeInput = getEl('fbl-type') as HTMLInputElement;

    objTypeInput.value = '1';
    const raanInput = getEl('fbl-raan') as HTMLInputElement;

    raanInput.value = '1';
    const raanMargInput = getEl('fbl-raan-margin') as HTMLInputElement;

    raanMargInput.value = '1';
    const argPeInput = getEl('fbl-argPe') as HTMLInputElement;

    argPeInput.value = '1';
    const argPeMargInput = getEl('fbl-argPe-margin') as HTMLInputElement;

    argPeMargInput.value = '1';
    const countryCodeInput = getEl('fbl-country') as HTMLInputElement;

    countryCodeInput.value = 'US';
    const busInput = getEl('fbl-bus') as HTMLInputElement;

    busInput.value = 'A';
    const payloadInput = getEl('fbl-payload') as HTMLInputElement;

    payloadInput.value = 'B';
    const shapeInput = getEl('fbl-shape') as HTMLInputElement;

    shapeInput.value = 'C';

    expect(() => plugin['findByLooksSubmit_']()).not.toThrow();
  });

  it('should find satellites with all inputs set to their maximum values', () => {
    const plugin = new FindSatPlugin();

    websiteInit(plugin);

    const azimuthInput = getEl('fbl-azimuth') as HTMLInputElement;

    azimuthInput.value = '360';
    const elInput = getEl('fbl-elevation') as HTMLInputElement;

    elInput.value = '90';
    const rangeInput = getEl('fbl-range') as HTMLInputElement;

    rangeInput.value = '1000000';
    const incInput = getEl('fbl-inc') as HTMLInputElement;

    incInput.value = '180';
    const periodInput = getEl('fbl-period') as HTMLInputElement;

    periodInput.value = '1440';
    const rcsInput = getEl('fbl-rcs') as HTMLInputElement;

    rcsInput.value = '100';
    const azMargInput = getEl('fbl-azimuth-margin') as HTMLInputElement;

    azMargInput.value = '360';
    const elMargInput = getEl('fbl-elevation-margin') as HTMLInputElement;

    elMargInput.value = '90';
    const rngMargInput = getEl('fbl-range-margin') as HTMLInputElement;

    rngMargInput.value = '1000000';
    const incMargInput = getEl('fbl-inc-margin') as HTMLInputElement;

    incMargInput.value = '180';
    const periodMargInput = getEl('fbl-period-margin') as HTMLInputElement;

    periodMargInput.value = '1440';
    const rcsMargInput = getEl('fbl-rcs-margin') as HTMLInputElement;

    rcsMargInput.value = '100';
    const objTypeInput = getEl('fbl-type') as HTMLInputElement;

    objTypeInput.value = '5';
    const raanInput = getEl('fbl-raan') as HTMLInputElement;

    raanInput.value = '360';
    const raanMargInput = getEl('fbl-raan-margin') as HTMLInputElement;

    raanMargInput.value = '360';
    const argPeInput = getEl('fbl-argPe') as HTMLInputElement;

    argPeInput.value = '360';
    const argPeMargInput = getEl('fbl-argPe-margin') as HTMLInputElement;

    argPeMargInput.value = '360';
    const countryCodeInput = getEl('fbl-country') as HTMLInputElement;

    countryCodeInput.value = 'US';
    const busInput = getEl('fbl-bus') as HTMLInputElement;

    busInput.value = 'A';
    const payloadInput = getEl('fbl-payload') as HTMLInputElement;

    payloadInput.value = 'B';
    const shapeInput = getEl('fbl-shape') as HTMLInputElement;

    shapeInput.value = 'C';

    expect(() => plugin['findByLooksSubmit_']()).not.toThrow();
  });

  it('should find satellites with random inputs', () => {
    const plugin = new FindSatPlugin();

    websiteInit(plugin);

    const azimuthInput = getEl('fbl-azimuth') as HTMLInputElement;

    azimuthInput.value = '45';
    const elInput = getEl('fbl-elevation') as HTMLInputElement;

    elInput.value = '30';
    const rangeInput = getEl('fbl-range') as HTMLInputElement;

    rangeInput.value = '500000';
    const incInput = getEl('fbl-inc') as HTMLInputElement;

    incInput.value = '60';
    const periodInput = getEl('fbl-period') as HTMLInputElement;

    periodInput.value = '720';
    const rcsInput = getEl('fbl-rcs') as HTMLInputElement;

    rcsInput.value = '50';
    const azMargInput = getEl('fbl-azimuth-margin') as HTMLInputElement;

    azMargInput.value = '10';
    const elMargInput = getEl('fbl-elevation-margin') as HTMLInputElement;

    elMargInput.value = '5';
    const rngMargInput = getEl('fbl-range-margin') as HTMLInputElement;

    rngMargInput.value = '100000';
    const incMargInput = getEl('fbl-inc-margin') as HTMLInputElement;

    incMargInput.value = '10';
    const periodMargInput = getEl('fbl-period-margin') as HTMLInputElement;

    periodMargInput.value = '60';
    const rcsMargInput = getEl('fbl-rcs-margin') as HTMLInputElement;

    rcsMargInput.value = '10';
    const objTypeInput = getEl('fbl-type') as HTMLInputElement;

    objTypeInput.value = '2';
    const raanInput = getEl('fbl-raan') as HTMLInputElement;

    raanInput.value = '180';
    const raanMargInput = getEl('fbl-raan-margin') as HTMLInputElement;

    raanMargInput.value = '180';
    const argPeInput = getEl('fbl-argPe') as HTMLInputElement;

    argPeInput.value = '180';
    const argPeMargInput = getEl('fbl-argPe-margin') as HTMLInputElement;

    argPeMargInput.value = '180';
    const countryCodeInput = getEl('fbl-country') as HTMLInputElement;

    countryCodeInput.value = 'RU';
    const busInput = getEl('fbl-bus') as HTMLInputElement;

    busInput.value = 'B';
    const payloadInput = getEl('fbl-payload') as HTMLInputElement;

    payloadInput.value = 'C';
    const shapeInput = getEl('fbl-shape') as HTMLInputElement;

    shapeInput.value = 'D';

    expect(() => plugin['findByLooksSubmit_']()).not.toThrow();
  });

  it('should find satellites with only minimal inputs', () => {
    const plugin = new FindSatPlugin();

    websiteInit(plugin);

    const rangeInput = getEl('fbl-inc') as HTMLInputElement;

    rangeInput.value = '50';

    expect(() => plugin['findByLooksSubmit_']()).not.toThrow();
  });

  it('should find satellites with only country code', () => {
    const plugin = new FindSatPlugin();

    websiteInit(plugin);

    const countryCodeInput = getEl('fbl-country') as HTMLInputElement;

    countryCodeInput.value = 'US';

    expect(() => plugin['findByLooksSubmit_']()).not.toThrow();
  });

  it('should find satellites with only bus', () => {
    const plugin = new FindSatPlugin();

    websiteInit(plugin);
    const busInput = getEl('fbl-bus') as HTMLInputElement;

    busInput.value = 'A';

    expect(() => plugin['findByLooksSubmit_']()).not.toThrow();
  });

  it('should find satellites with only mandatory inputs and payload', () => {
    const plugin = new FindSatPlugin();

    websiteInit(plugin);

    const azimuthInput = getEl('fbl-azimuth') as HTMLInputElement;

    azimuthInput.value = '0';
    const elInput = getEl('fbl-elevation') as HTMLInputElement;

    elInput.value = '5';
    const rangeInput = getEl('fbl-range') as HTMLInputElement;

    rangeInput.value = '500';
    const payloadInput = getEl('fbl-payload') as HTMLInputElement;

    payloadInput.value = 'A';

    expect(() => plugin['findByLooksSubmit_']()).not.toThrow();
  });

  it('should find satellites with only mandatory inputs and shape', () => {
    const plugin = new FindSatPlugin();

    websiteInit(plugin);

    const azimuthInput = getEl('fbl-azimuth') as HTMLInputElement;

    azimuthInput.value = '0';
    const elInput = getEl('fbl-elevation') as HTMLInputElement;

    elInput.value = '0';
    const rangeInput = getEl('fbl-range') as HTMLInputElement;

    rangeInput.value = '0';
    const shapeInput = getEl('fbl-shape') as HTMLInputElement;

    shapeInput.value = 'A';

    expect(() => plugin['findByLooksSubmit_']()).not.toThrow();
  });

  it('should find satellites with only mandatory inputs and all optional inputs', () => {
    const plugin = new FindSatPlugin();

    websiteInit(plugin);

    const azimuthInput = getEl('fbl-azimuth') as HTMLInputElement;

    azimuthInput.value = '0';
    const elInput = getEl('fbl-elevation') as HTMLInputElement;

    elInput.value = '0';
    const rangeInput = getEl('fbl-range') as HTMLInputElement;

    rangeInput.value = '0';
    const objTypeInput = getEl('fbl-type') as HTMLInputElement;

    objTypeInput.value = '1';
    const raanInput = getEl('fbl-raan') as HTMLInputElement;

    raanInput.value = '0';
    const argPeInput = getEl('fbl-argPe') as HTMLInputElement;

    argPeInput.value = '0';
    const countryCodeInput = getEl('fbl-country') as HTMLInputElement;

    countryCodeInput.value = 'US';
    const busInput = getEl('fbl-bus') as HTMLInputElement;

    busInput.value = 'A';
    const payloadInput = getEl('fbl-payload') as HTMLInputElement;

    payloadInput.value = 'B';
    const shapeInput = getEl('fbl-shape') as HTMLInputElement;

    shapeInput.value = 'C';

    expect(() => plugin['findByLooksSubmit_']()).not.toThrow();
  });

  // =========================================================================
  // Additional filter tests
  // =========================================================================

  it('should find satellites with TLE age filter', () => {
    const plugin = new FindSatPlugin();

    websiteInit(plugin);

    const tleAgeInput = getEl('fbl-tleAge') as HTMLInputElement;

    tleAgeInput.value = '24';
    const tleAgeMargInput = getEl('fbl-tleAge-margin') as HTMLInputElement;

    tleAgeMargInput.value = '12';

    expect(() => plugin['findByLooksSubmit_']()).not.toThrow();
  });

  it('should find satellites with source filter', () => {
    const plugin = new FindSatPlugin();

    websiteInit(plugin);

    const sourceInput = getEl('fbl-source') as HTMLInputElement;

    sourceInput.value = 'AFSPC';

    expect(() => plugin['findByLooksSubmit_']()).not.toThrow();
  });

  it('should find satellites with period filter', () => {
    const plugin = new FindSatPlugin();

    websiteInit(plugin);

    const periodInput = getEl('fbl-period') as HTMLInputElement;

    periodInput.value = '90';
    const periodMargInput = getEl('fbl-period-margin') as HTMLInputElement;

    periodMargInput.value = '5';

    expect(() => plugin['findByLooksSubmit_']()).not.toThrow();
  });

  it('should find satellites with RCS filter', () => {
    const plugin = new FindSatPlugin();

    websiteInit(plugin);

    const rcsInput = getEl('fbl-rcs') as HTMLInputElement;

    rcsInput.value = '5';
    const rcsMargInput = getEl('fbl-rcs-margin') as HTMLInputElement;

    rcsMargInput.value = '2';

    expect(() => plugin['findByLooksSubmit_']()).not.toThrow();
  });

  it('should find satellites with RAAN filter', () => {
    const plugin = new FindSatPlugin();

    websiteInit(plugin);

    const raanInput = getEl('fbl-raan') as HTMLInputElement;

    raanInput.value = '180';
    const raanMargInput = getEl('fbl-raan-margin') as HTMLInputElement;

    raanMargInput.value = '10';

    expect(() => plugin['findByLooksSubmit_']()).not.toThrow();
  });

  it('should find satellites with argument of perigee filter', () => {
    const plugin = new FindSatPlugin();

    websiteInit(plugin);

    const argPeInput = getEl('fbl-argPe') as HTMLInputElement;

    argPeInput.value = '90';
    const argPeMargInput = getEl('fbl-argPe-margin') as HTMLInputElement;

    argPeMargInput.value = '5';

    expect(() => plugin['findByLooksSubmit_']()).not.toThrow();
  });

  it('should find satellites with object type Payload', () => {
    const plugin = new FindSatPlugin();

    websiteInit(plugin);

    const objTypeInput = getEl('fbl-type') as HTMLInputElement;

    objTypeInput.value = '1';
    const incInput = getEl('fbl-inc') as HTMLInputElement;

    incInput.value = '50';

    expect(() => plugin['findByLooksSubmit_']()).not.toThrow();
  });

  it('should find satellites with object type Rocket Body', () => {
    const plugin = new FindSatPlugin();

    websiteInit(plugin);

    const objTypeInput = getEl('fbl-type') as HTMLInputElement;

    objTypeInput.value = '2';
    const incInput = getEl('fbl-inc') as HTMLInputElement;

    incInput.value = '50';

    expect(() => plugin['findByLooksSubmit_']()).not.toThrow();
  });

  it('should find satellites with object type Debris', () => {
    const plugin = new FindSatPlugin();

    websiteInit(plugin);

    const objTypeInput = getEl('fbl-type') as HTMLInputElement;

    objTypeInput.value = '3';
    const incInput = getEl('fbl-inc') as HTMLInputElement;

    incInput.value = '50';

    expect(() => plugin['findByLooksSubmit_']()).not.toThrow();
  });

  it('should find satellites with multiple country codes', () => {
    const plugin = new FindSatPlugin();

    websiteInit(plugin);

    const countryCodeInput = getEl('fbl-country') as HTMLInputElement;

    countryCodeInput.value = 'US|RU';

    expect(() => plugin['findByLooksSubmit_']()).not.toThrow();
  });

  // =========================================================================
  // Side menu HTML tests
  // =========================================================================

  describe('buildSideMenuHtml_', () => {
    it('should include all form elements', () => {
      const plugin = new FindSatPlugin();
      const config = plugin.getSideMenuConfig();
      const html = config.html;

      expect(html).toContain('fbl-type');
      expect(html).toContain('fbl-country');
      expect(html).toContain('fbl-bus');
      expect(html).toContain('fbl-payload');
      expect(html).toContain('fbl-shape');
      expect(html).toContain('fbl-source');
      expect(html).toContain('fbl-azimuth');
      expect(html).toContain('fbl-elevation');
      expect(html).toContain('fbl-range');
      expect(html).toContain('fbl-inc');
      expect(html).toContain('fbl-period');
      expect(html).toContain('fbl-tleAge');
      expect(html).toContain('fbl-rcs');
      expect(html).toContain('fbl-raan');
      expect(html).toContain('fbl-argPe');
      expect(html).toContain('fbl-perigee');
      expect(html).toContain('fbl-apogee');
      expect(html).toContain('fbl-status');
      expect(html).toContain('findByLooks-submit');
      expect(html).toContain('findByLooks-export');
    });
  });

  // =========================================================================
  // Gap batch 1 fixes (object type alone, NORAD-less matches, empty export,
  // country merge, failed search clears the old result)
  // =========================================================================

  describe('search results consistency', () => {
    it('accepts Object Type as the only criterion', () => {
      const payload = createFindSat(5, 'A', 'Imaging-1');
      const debris = createFindSat(6, 'A', 'Imaging-1');

      payload.type = SpaceObjectType.PAYLOAD;
      debris.type = SpaceObjectType.DEBRIS;
      const plugin = initPluginWithCatalog([payload, debris]);

      expect(plugin['searchSats_']({ ...defaultSearchParams(), objType: [1] }).map((sat) => sat.id)).toEqual([5]);
      expect(() => plugin['searchSats_']({ ...defaultSearchParams(), objType: 0 })).toThrow('No Search Criteria Entered');
    });

    it('drops matches without a NORAD number from the count, the search box and the export', () => {
      const withNorad = createFindSat(5, 'Starlink', 'Imaging-1');
      const vimpel = createFindSat(6, 'Starlink', 'Imaging-1');

      vimpel.sccNum = '';
      const plugin = initPluginWithCatalog([withNorad, vimpel]);

      plugin['runSearch_']({ ...defaultSearchParams(), bus: 'Starlink' }, false);

      expect(plugin['lastResults_'].map((sat) => sat.id)).toEqual([5]);
      expect(plugin['lastAllMatches_'].map((sat) => sat.id)).toEqual([5]);
      expect(getEl('fbl-result-count')!.textContent).toBe('1 result(s)');
      expect(mockUiManager.doSearch).toHaveBeenCalledWith('00005');
      expect(buildFindSatExportRows([withNorad, vimpel]).map((row) => row.satId)).toEqual(['00005']);
    });

    it('says why nothing downloads after a zero-match search', () => {
      const plugin = initPluginWithCatalog([createFindSat(5, 'Starlink', 'Imaging-1')]);
      const toast = vi.spyOn(mockUiManager, 'toast');
      const warnSpy = vi.spyOn(errorManagerInstance, 'warn').mockImplementation(() => undefined);

      plugin['runSearch_']({ ...defaultSearchParams(), bus: 'Dragon' }, false);
      toast.mockClear();
      plugin.onDownload();

      expect(toast).toHaveBeenCalledWith(t7e('plugins.FindSatPlugin.errorMsgs.NoMatchesToExport' as Parameters<typeof t7e>[0]), expect.anything());
      expect(warnSpy).not.toHaveBeenCalled();
      warnSpy.mockRestore();
    });

    it('a failed search clears the previous result, the count and the search box', () => {
      const plugin = initPluginWithCatalog([createFindSat(5, 'Starlink', 'Imaging-1')]);

      plugin['runSearch_']({ ...defaultSearchParams(), bus: 'Starlink' }, false);
      expect(getEl('fbl-result-count')!.textContent).toBe('1 result(s)');
      const searchBox = (getEl('search', true) as HTMLInputElement | null) ?? document.body.appendChild(Object.assign(document.createElement('input'), { id: 'search' }));

      searchBox.value = '00005';
      vi.mocked(mockUiManager.doSearch).mockClear();

      plugin['runSearch_'](defaultSearchParams(), false);

      expect(plugin['lastResults_']).toEqual([]);
      expect(plugin['lastAllMatches_']).toEqual([]);
      expect(plugin['hasSearchBeenRun_']).toBe(false);
      expect(getEl('fbl-result-count')!.textContent).toBe('');
      expect(mockUiManager.doSearch).toHaveBeenCalledWith('');
      expect(searchBox.value).toBe('');
    });

    it('lists Luxembourg once, covering every Luxembourg catalog code', () => {
      initPluginWithCatalog([createFindSat(5, 'A', 'Imaging-1')]);
      const options = Array.from((getEl('fbl-country') as HTMLSelectElement).options);
      const luxembourg = options.filter((option) => option.text === 'Luxembourg');

      expect(luxembourg).toHaveLength(1);
      expect(luxembourg[0].value.split('|')).toEqual(expect.arrayContaining(['LUXE', 'O3B', 'L', 'SES']));
      // No label appears twice.
      expect(new Set(options.map((option) => option.text)).size).toBe(options.length);
      // An alias owned by another entry stays with that entry.
      expect(options.find((option) => option.text === 'Globalstar')?.value.split('|')).not.toContain('US');
    });

    it('a Luxembourg pick matches objects filed under any of its codes', () => {
      const lux = createFindSat(5, 'A', 'Imaging-1');
      const ses = createFindSat(6, 'A', 'Imaging-1');
      const us = createFindSat(7, 'A', 'Imaging-1');

      lux.country = 'L';
      ses.country = 'O3B';
      us.country = 'US';
      const plugin = initPluginWithCatalog([lux, ses, us]);
      const value = Array.from((getEl('fbl-country') as HTMLSelectElement).options).find((option) => option.text === 'Luxembourg')!.value;

      expect(plugin['searchSats_']({ ...defaultSearchParams(), countryCode: value }).map((sat) => sat.id)).toEqual([5, 6]);
    });
  });
});
