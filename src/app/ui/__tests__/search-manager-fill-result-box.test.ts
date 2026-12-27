import { LaunchSite } from '@app/app/data/catalog-manager/LaunchFacility';
import { OemSatellite } from '@app/app/objects/oem-satellite';
import { attachSatInfoBoxHost } from '@app/app/ui/sat-info-box-host';
import { SearchManager, SearchResult, SearchResultType } from '@app/app/ui/search-manager';
import { registerSearchAliasSource } from '@app/app/ui/search-query';
import { PluginRegistry } from '@app/engine/core/plugin-registry';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { highlightSearchGroup } from '@app/plugin-api/search';
import { SelectSatManager } from '@app/plugins/select-sat-manager/select-sat-manager';
import { TopMenu } from '@app/plugins/top-menu/top-menu';
import { settingsManager } from '@app/settings/settings';
import { Degrees, Radians, Satellite, Star } from '@ootk/src/main';
import { defaultMisl, defaultSat } from '@test/environment/apiMocks';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { vi } from 'vitest';

/** A search type no switch case names, so the right half takes its default branch. */
const OTHER_TYPE = 999 as SearchResultType;

describe('SearchManager.fillResultBox branches', () => {
  let mgr: SearchManager;

  const box = () => document.getElementById('search-results')!;
  const rowAt = (i: number) => box().querySelectorAll('.search-result')[i];
  const right = (i: number) => rowAt(i).querySelector('.search-result-scc')!;
  const left = (i: number) => rowAt(i).querySelector('.truncate-search')!;
  const fill = (results: SearchResult[]) => mgr.fillResultBox(results, ServiceLocator.getCatalogManager(), results.length);
  const row = (searchType: SearchResultType, extra: Partial<SearchResult> = {}): SearchResult => ({ id: 0, searchType, strIndex: 1, patlen: 2, ...extra });
  const makeOem = (id: number, sccNum: string, blocks: unknown[]) =>
    Object.assign(Object.create(OemSatellite.prototype), {
      id,
      name: `OEM${id}`,
      sccNum,
      OemDataBlocks: blocks,
      isMissile: () => false,
      isSatellite: () => true,
    });
  const setCache = (objs: unknown[]) => {
    ServiceLocator.getCatalogManager().objectCache = objs as never;
  };

  beforeEach(() => {
    setupStandardEnvironment([SelectSatManager, TopMenu]);
    for (const id of ['ui-wrapper', 'search-holder', 'search', 'search-results', 'search-icon', 'sat-infobox']) {
      document.getElementById(id)?.remove();
    }
    document.body.insertAdjacentHTML('beforeend', '<div id="ui-wrapper"></div><input id="search" /><div id="search-results"></div>');
    settingsManager.isEmbedMode = false;
    settingsManager.isMobileModeEnabled = false;
    ServiceLocator.getDotsManager().positionData = null as never;
    mgr = new SearchManager();
  });

  afterEach(() => {
    registerSearchAliasSource(null);
    vi.restoreAllMocks();
  });

  it('shows the list for a search made while a watchlist holds the highlight group', () => {
    setCache([new Satellite({ ...defaultSat, id: 0, name: 'HERE', sccNum: '11111' })]);
    box().style.display = 'none';
    vi.spyOn(ServiceLocator.getUiManager(), 'searchManager', 'get').mockReturnValue(mgr);
    vi.spyOn(ServiceLocator.getUiManager(), 'doSearch').mockImplementation(() => undefined);
    vi.spyOn(ServiceLocator.getColorSchemeManager(), 'calculateColorBuffers').mockImplementation(() => undefined);
    expect(highlightSearchGroup('11111')).toBe(true);

    fill([row(SearchResultType.OBJECT_NAME)]);

    expect(box().style.display).toBe('block');
    expect(mgr.isResultsOpen).toBe(true);
  });

  it('hideResults stops holding the highlight group it clears', () => {
    mgr.isGroupHighlightHeld = true;
    mgr.hideResults();

    expect(mgr.isGroupHighlightHeld).toBe(false);
  });

  it('marks a satellite at the origin as decayed and adds the decayed badge', () => {
    const sat = new Satellite({ ...defaultSat, id: 0, name: 'GONE', sccNum: '11111' });

    setCache([sat]);
    ServiceLocator.getDotsManager().positionData = new Float32Array(3) as never;
    vi.spyOn(ServiceLocator.getDotsManager(), 'getCurrentPosition').mockReturnValue({ x: 0, y: 0, z: 0 } as never);
    fill([row(SearchResultType.OBJECT_NAME)]);

    expect(rowAt(0).classList.contains('search-result-decayed')).toBe(true);
    expect(rowAt(0).querySelector('.search-result-decayed-badge')).not.toBeNull();
  });

  it('does not mark a satellite with a real position or an OEM object at the origin as decayed', () => {
    const sat = new Satellite({ ...defaultSat, id: 0, name: 'HERE', sccNum: '11111' });
    const oem = makeOem(1, '', [{ metadata: { OBJECT_ID: '2021-093A' } }]);

    setCache([sat, oem]);
    ServiceLocator.getDotsManager().positionData = new Float32Array(3) as never;
    vi.spyOn(ServiceLocator.getDotsManager(), 'getCurrentPosition')
      .mockReturnValueOnce({ x: 1, y: 0, z: 0 } as never)
      .mockReturnValue({ x: 0, y: 0, z: 0 } as never);
    fill([row(SearchResultType.OBJECT_NAME), row(SearchResultType.OBJECT_NAME, { id: 1 })]);

    expect(rowAt(0).classList.contains('search-result-decayed')).toBe(false);
    expect(rowAt(1).classList.contains('search-result-decayed')).toBe(false);
    expect(box().querySelector('.search-result-decayed-badge')).toBeNull();
  });

  it('shows the OEM OBJECT_ID on the right when the OEM object has no sccNum, and the sccNum when it has one', () => {
    setCache([makeOem(0, '', [{ metadata: { OBJECT_ID: '2021-093A' } }]), makeOem(1, '49999', [{ metadata: { OBJECT_ID: '2021-093A' } }]), makeOem(2, '', [])]);
    fill([row(OTHER_TYPE), row(OTHER_TYPE, { id: 1 }), row(OTHER_TYPE, { id: 2 })]);

    expect(right(0).textContent).toBe('2021-093A');
    expect(right(1).textContent).toBe('49999');
    expect(right(2).textContent).toBe('');
  });

  it('renders missiles as escaped plain names with the description on the right', () => {
    setCache([undefined, defaultMisl]);
    fill([row(SearchResultType.OBJECT_NAME, { id: 1 }), row(SearchResultType.MISSILE, { id: 1 }), row(OTHER_TYPE, { id: 1 })]);

    expect(left(0).querySelector('.search-hilight')).toBeNull();
    expect(left(0).textContent).toBe(defaultMisl.name);
    expect(right(0).textContent).toBe('Fake (F101)');
    expect(right(1).textContent).toBe('Fake (F101)');
    expect(right(2).textContent).toBe('Fake (F101)');
  });

  it('shows the star label for a Star reached through the default branch and for the STAR type', () => {
    const star = new Star({ id: 0, name: 'VEGA', ra: 0 as Radians, dec: 0 as Radians });

    setCache([star]);
    fill([row(OTHER_TYPE), row(SearchResultType.STAR)]);

    expect(right(0).textContent).not.toBe('');
    expect(right(1).textContent).toBe(right(0).textContent);
    expect(left(1).querySelector('.search-hilight')!.textContent).toBe('EG');
  });

  it('shows the plain sccNum through the default branch for a regular satellite', () => {
    const sat = new Satellite({ ...defaultSat, id: 0, name: 'PLAIN', sccNum: '25544' });

    setCache([sat]);
    fill([row(OTHER_TYPE)]);

    expect(right(0).textContent).toBe('25544');
  });

  it('highlights the name for sensor, launch-site and planet rows and uses the type label or country on the right', () => {
    const noCountry = Object.assign(new LaunchSite({ id: 0, name: 'NOWHERE', lat: 0 as Degrees, lon: 0 as Degrees, alt: 0 }), { country: undefined });
    const withCountry = Object.assign(new LaunchSite({ id: 1, name: 'KOUROU', lat: 5 as Degrees, lon: -52 as Degrees, alt: 0 }), { country: 'France & Co' });

    setCache([noCountry, withCountry]);
    fill([
      row(SearchResultType.LAUNCH_SITE, { id: 0 }),
      row(SearchResultType.LAUNCH_SITE, { id: 1 }),
      row(SearchResultType.SENSOR, { id: 0 }),
      row(SearchResultType.SENSOR, { id: 1 }),
      row(SearchResultType.PLANET, { id: 0 }),
    ]);

    expect(left(0).querySelector('.search-hilight')!.textContent).toBe('OW');
    expect(right(0).textContent).not.toBe('');
    expect(right(1).textContent).toBe('France & Co');
    expect(right(1).innerHTML).toBe('France &amp; Co');
    expect(right(2).textContent).not.toBe('');
    expect(right(2).textContent).not.toBe(right(0).textContent);
    expect(right(3).textContent).toBe('France & Co');
    expect(right(4).textContent).not.toBe('');
    expect(left(4).querySelector('.search-hilight')).not.toBeNull();
  });

  it('shows the alias with its match highlighted for an ALIAS row, and an empty alias when none is registered', () => {
    const sat = new Satellite({ ...defaultSat, id: 0, name: 'ALPHA', sccNum: '25544' });

    setCache([sat]);
    registerSearchAliasSource(() => new Map([[0, 'MyAlias']]));
    fill([row(SearchResultType.ALIAS, { strIndex: 2, patlen: 3 })]);
    expect(left(0).innerHTML).toBe('ALPHA (My<span class="search-hilight">Ali</span>as)');

    registerSearchAliasSource(null);
    fill([row(SearchResultType.ALIAS, { strIndex: 0, patlen: 1 })]);
    expect(left(0).innerHTML).toBe('ALPHA (<span class="search-hilight"></span>)');
  });

  it('renders a module row without a module name or id as the host name plus a note', () => {
    const sat = new Satellite({ ...defaultSat, id: 0, name: 'ISS (ZARYA)', sccNum: '25544' });

    setCache([sat]);
    fill([row(SearchResultType.MODULE, { strIndex: 0, patlen: 1 })]);

    expect(left(0).classList.contains('search-module-row')).toBe(true);
    expect(left(0).textContent).toContain('ISS (ZARYA)');
    expect(left(0).querySelector('.search-module-note')).not.toBeNull();
  });

  it('highlights the alternate name of a satellite', () => {
    const sat = Object.assign(new Satellite({ ...defaultSat, id: 0, name: 'MAIN', sccNum: '25544' }), { altName: 'ALTNAME' });

    setCache([sat]);
    fill([row(SearchResultType.ALT_NAME, { strIndex: 3, patlen: 2 })]);
    expect(left(0).innerHTML).toBe('ALT<span class="search-hilight">NA</span>ME');
  });

  it('writes the default match window back onto NORAD, alpha-5, designator, bus and launch-vehicle results', () => {
    const sat = Object.assign(new Satellite({ ...defaultSat, id: 0, name: 'MAIN', sccNum: '25544', intlDes: '1998-067A', launchVehicle: 'Proton-K' }), { bus: 'BoeingBus' });
    const types = [SearchResultType.NORAD_ID, SearchResultType.NORAD_ID_A5, SearchResultType.INTLDES, SearchResultType.BUS, SearchResultType.LAUNCH_VEHICLE];
    const results = types.map((t) => ({ id: 0, searchType: t, strIndex: 0, patlen: 0 }) as SearchResult);

    setCache([sat]);
    fill(results);

    for (const r of results) {
      expect(r.strIndex).toBe(0);
      expect(r.patlen).toBe(5);
    }
    expect(right(0).innerHTML).toBe('<span class="search-hilight">25544</span>');
    expect(right(1).innerHTML).toBe('<span class="search-hilight">25544</span>');
    expect(right(2).innerHTML).toBe('<span class="search-hilight">1998-</span>067A');
    expect(right(3).innerHTML).toBe('<span class="search-hilight">Boein</span>gBus');
    expect(right(4).innerHTML).toBe('<span class="search-hilight">Proto</span>n-K');
  });

  it('keeps an explicit match window and fills a missing one', () => {
    const sat = new Satellite({ ...defaultSat, id: 0, name: 'MAIN', sccNum: '25544' });
    const explicit = { id: 0, searchType: SearchResultType.NORAD_ID, strIndex: 2, patlen: 2 } as SearchResult;
    const missing = { id: 0, searchType: SearchResultType.NORAD_ID } as SearchResult;

    setCache([sat]);
    fill([explicit, missing]);

    expect(right(0).innerHTML).toBe('25<span class="search-hilight">54</span>4');
    expect(right(1).innerHTML).toBe('<span class="search-hilight">25544</span>');
    expect(missing.strIndex).toBe(0);
    expect(missing.patlen).toBe(5);
  });

  it('adds the partial-match badge for NORAD and alpha-5 results only when flagged', () => {
    const sat = Object.assign(new Satellite({ ...defaultSat, id: 0, sccNum: '25544' }), { sccNum5: 'A5544' });

    setCache([sat]);
    fill([
      row(SearchResultType.NORAD_ID, { partial: true }),
      row(SearchResultType.NORAD_ID_A5, { partial: true }),
      row(SearchResultType.NORAD_ID, { partial: false }),
      row(SearchResultType.NORAD_ID_A5, { partial: false }),
    ]);

    expect(right(0).querySelectorAll('.search-partial-badge').length).toBe(1);
    expect(right(1).querySelectorAll('.search-partial-badge').length).toBe(1);
    expect(right(1).textContent).toContain('A5544');
    expect(right(2).querySelector('.search-partial-badge')).toBeNull();
    expect(right(3).querySelector('.search-partial-badge')).toBeNull();
  });

  it('falls back to sccNum for alpha-5 rows without a sccNum5 and to an empty designator when intlDes is missing', () => {
    const sat = Object.assign(new Satellite({ ...defaultSat, id: 0, sccNum: '25544' }), { sccNum5: undefined, intlDes: undefined });

    setCache([sat]);
    fill([row(SearchResultType.NORAD_ID_A5, { strIndex: 0, patlen: 5 }), row(SearchResultType.INTLDES, { strIndex: 0, patlen: 4 })]);

    expect(right(0).textContent).toBe('25544');
    expect(right(1).innerHTML).toBe('<span class="search-hilight"></span>');
  });

  it('opens the results list once and does nothing in embed mode', () => {
    const sat = new Satellite({ ...defaultSat, id: 0, sccNum: '25544' });

    setCache([sat]);
    expect(mgr.isResultsOpen).toBe(false);
    fill([row(SearchResultType.OBJECT_NAME)]);
    expect(mgr.isResultsOpen).toBe(true);

    mgr.isResultsOpen = false;
    settingsManager.isEmbedMode = true;
    fill([row(SearchResultType.OBJECT_NAME)]);
    expect(mgr.isResultsOpen).toBe(false);
  });

  it('does not slide the list in again when it is already open', () => {
    const sat = new Satellite({ ...defaultSat, id: 0, sccNum: '25544' });

    setCache([sat]);
    mgr.isResultsOpen = true;
    box().style.display = 'none';
    fill([row(SearchResultType.OBJECT_NAME)]);

    expect(box().style.display).toBe('none');
  });

  it('asks the attached sat-info box to reposition for the results list', () => {
    const sat = new Satellite({ ...defaultSat, id: 0, sccNum: '25544' });
    const repositionForSearchResults = vi.fn();
    const handle = attachSatInfoBoxHost({ addSection: vi.fn(), wireCollapsibleSection: vi.fn(), repositionForSearchResults });

    setCache([sat]);
    fill([row(SearchResultType.OBJECT_NAME)]);
    handle.dispose();

    expect(repositionForSearchResults).toHaveBeenCalledTimes(1);
  });

  it('folds the plugin drawer on mobile and leaves it alone otherwise', () => {
    const sat = new Satellite({ ...defaultSat, id: 0, sccNum: '25544' });
    const close = vi.fn();

    setCache([sat]);
    vi.spyOn(ServiceLocator, 'getUiManager').mockReturnValue({ pluginDrawer: { close } } as never);
    fill([row(SearchResultType.OBJECT_NAME)]);
    expect(close).not.toHaveBeenCalled();

    settingsManager.isMobileModeEnabled = true;
    fill([row(SearchResultType.OBJECT_NAME)]);
    expect(close).toHaveBeenCalledTimes(1);
  });

  it('switches the group colour scheme on and recalculates the colour buffers', () => {
    const sat = new Satellite({ ...defaultSat, id: 0, sccNum: '25544' });
    const scheme = ServiceLocator.getColorSchemeManager();
    const calc = vi.spyOn(scheme, 'calculateColorBuffers').mockImplementation(() => undefined);

    scheme.isUseGroupColorScheme = false;
    setCache([sat]);
    fill([row(SearchResultType.OBJECT_NAME)]);

    expect(scheme.isUseGroupColorScheme).toBe(true);
    expect(calc).toHaveBeenCalledWith(true);
  });
});
