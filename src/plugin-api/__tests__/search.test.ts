import { getSearchAlias } from '@app/app/ui/search-query';
import { Container } from '@app/engine/core/container';
import { Singletons } from '@app/engine/core/interfaces';
import { ServiceLocator } from '@app/engine/core/service-locator';
import {
  addSearchAliasSource,
  clearSearch,
  getSearchResultIds,
  highlightSearchGroup,
  releaseSearchGroupHighlight,
  runSearch,
  searchForIds,
  searchStringForIds,
} from '@app/plugin-api/search';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { vi } from 'vitest';

describe('plugin API search', () => {
  beforeEach(() => {
    setupStandardEnvironment([]);
  });

  afterEach(() => vi.restoreAllMocks());

  it('searchStringForIds joins catalog numbers and skips unknown ids', () => {
    expect(searchStringForIds([0, 9999])).toBe('5');
    expect(searchStringForIds([])).toBe('');
  });

  it('runSearch hands the query to the search box and reports it ran', () => {
    const doSearch = vi.spyOn(ServiceLocator.getUiManager(), 'doSearch').mockImplementation(() => undefined);

    expect(runSearch('25544')).toBe(true);
    expect(doSearch).toHaveBeenCalledWith('25544');
    expect(runSearch('25544', { showResults: false })).toBe(true);
    expect(doSearch).toHaveBeenLastCalledWith('25544', true);
  });

  it('runSearch returns false without the search UI', () => {
    Container.getInstance().registerSingleton(Singletons.UiManager, undefined as never);

    expect(runSearch('25544')).toBe(false);
    expect(clearSearch()).toBe(false);
    expect(searchForIds([0])).toBe(false);
    expect(highlightSearchGroup('25544')).toBe(false);
    expect(() => releaseSearchGroupHighlight()).not.toThrow();
  });

  it('searchForIds searches the resolved string and does nothing for no known ids', () => {
    const doSearch = vi.spyOn(ServiceLocator.getUiManager(), 'doSearch').mockImplementation(() => undefined);

    doSearch.mockClear();
    expect(searchForIds([0])).toBe(true);
    expect(doSearch).toHaveBeenCalledWith('5');
    expect(searchForIds([9999])).toBe(false);
    expect(doSearch).toHaveBeenCalledTimes(1);
  });

  it('clearSearch runs an empty search', () => {
    const doSearch = vi.spyOn(ServiceLocator.getUiManager(), 'doSearch').mockImplementation(() => undefined);

    expect(clearSearch()).toBe(true);
    expect(doSearch).toHaveBeenCalledWith('');
  });

  it('highlightSearchGroup holds the group until released', () => {
    const searchManager = ServiceLocator.getUiManager().searchManager;

    const doSearch = vi.spyOn(ServiceLocator.getUiManager(), 'doSearch').mockImplementation(() => undefined);
    const recolor = vi.spyOn(ServiceLocator.getColorSchemeManager(), 'calculateColorBuffers').mockImplementation(() => undefined);

    expect(highlightSearchGroup('00005')).toBe(true);
    expect(doSearch).toHaveBeenCalledWith('00005', true);
    expect(searchManager.isGroupHighlightHeld).toBe(true);
    // The list is not on screen, so it must not count as open: the next search would not show it.
    expect(searchManager.isResultsOpen).toBe(false);
    expect(recolor).toHaveBeenCalledWith(true);

    releaseSearchGroupHighlight();
    expect(searchManager.isGroupHighlightHeld).toBe(false);
  });

  it('addSearchAliasSource adds a source that is removed on dispose, and sources do not replace each other', () => {
    const first = addSearchAliasSource(() => new Map([[1, 'first']]));
    const second = addSearchAliasSource(() => new Map([[2, 'second']]));

    expect(getSearchAlias(1)).toBe('first');
    expect(getSearchAlias(2)).toBe('second');

    second.dispose();
    expect(getSearchAlias(2)).toBeUndefined();
    expect(getSearchAlias(1)).toBe('first');
    first.dispose();
    expect(getSearchAlias(1)).toBeUndefined();
  });

  it('getSearchResultIds returns a copy of the last result ids, or an empty list without results or a search UI', () => {
    const searchManager = ServiceLocator.getUiManager().searchManager;

    vi.spyOn(searchManager, 'getLastResultGroup').mockReturnValue(null);
    expect(getSearchResultIds()).toEqual([]);

    const ids = [3, 7];

    vi.spyOn(searchManager, 'getLastResultGroup').mockReturnValue({ ids } as never);
    const result = getSearchResultIds();

    expect(result).toEqual([3, 7]);
    expect(result).not.toBe(ids);

    vi.spyOn(ServiceLocator, 'getUiManager').mockReturnValue(undefined as never);
    expect(getSearchResultIds()).toEqual([]);
  });
});
