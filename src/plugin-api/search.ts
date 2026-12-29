/**
 * Search box commands (Plugin API 2.0, v14). Stable.
 *
 * Plugins that show a set of objects (an event's affected satellites, a watchlist, nearby objects) run them through
 * the same search box the user types in, so the results list, the group highlight and the colour scheme follow.
 *
 * Availability: every command returns `false` (and does nothing) when the search UI is not there: before the UI
 * manager is created, in a headless or test host without it, or when no catalog is loaded. None of them throws.
 */

import { addSearchEntrySource as addEntrySource_ } from '@app/app/ui/search-entries';
import { type SearchResult, SearchResultType } from '@app/app/ui/search-manager';
import { addSearchAliasSource as addAliasSource_, type SearchAliasSource, type SearchEntrySource } from '@app/app/ui/search-query';
import type { Disposable } from '@app/engine/core/disposable';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { EventBus as HostEventBus } from '@app/engine/events/event-bus';
import { EventBusEvent } from '@app/engine/events/event-bus-events';
import { requireFunction, requireIdList, requireString } from './validate';

export type { SearchAliasSource, SearchEntry, SearchEntryMessage, SearchEntrySource } from '@app/app/ui/search-query';

/** Options for {@link runSearch} and {@link searchForIds}. */
export interface RunSearchOptions {
  /** Open the results list (default true). False runs the search for its group highlight only. */
  readonly showResults?: boolean;
}

const searchManager_ = () => ServiceLocator.getUiManager()?.searchManager ?? null;

/**
 * The search-box string for these catalog ids: each object's catalog number, or its name when it has none
 * (objects outside the public catalog). Unknown ids are skipped; returns '' when none is known or no catalog is loaded.
 */
export function searchStringForIds(ids: readonly number[]): string {
  requireIdList('searchStringForIds', 'ids', ids);
  const catalog = ServiceLocator.getCatalogManager();

  if (!catalog) {
    return '';
  }

  return ids
    .map((id) => catalog.objectCache[id] as { sccNum?: string; name?: string } | undefined)
    .filter((obj): obj is { sccNum?: string; name?: string } => !!obj)
    .map((obj) => (obj.sccNum && obj.sccNum.length > 0 ? obj.sccNum : (obj.name ?? '')))
    .filter((term) => term.length > 0)
    .join(',');
}

/** Run a search as if the user typed `query` in the search box. Returns false when the search UI is not available. */
export function runSearch(query: string, options: RunSearchOptions = {}): boolean {
  requireString('runSearch', 'query', query);
  const uiManager = ServiceLocator.getUiManager();

  if (!uiManager) {
    return false;
  }
  if (options.showResults === false) {
    uiManager.doSearch(query, true);
  } else {
    uiManager.doSearch(query);
  }

  return true;
}

/**
 * Search for these catalog ids ({@link searchStringForIds} then {@link runSearch}). Returns false, without searching,
 * when none of the ids is known or the search UI is not available.
 */
export function searchForIds(ids: readonly number[], options: RunSearchOptions = {}): boolean {
  requireIdList('searchForIds', 'ids', ids);
  if (!ServiceLocator.getUiManager()) {
    return false;
  }
  const query = searchStringForIds(ids);

  return query.length > 0 && runSearch(query, options);
}

/**
 * Catalog ids of the current search results, as a new array the caller may keep. Empty when there are no results or
 * the search UI is not available.
 */
export function getSearchResultIds(): number[] {
  return [...(ServiceLocator.getUiManager()?.searchManager?.getLastResultGroup()?.ids ?? [])];
}

/** Clear the search (an empty search). Returns false when the search UI is not available. */
export function clearSearch(): boolean {
  return runSearch('');
}

/**
 * Highlight the objects `query` finds as a held group without opening the results list, and recolour. The group
 * stays highlighted while the search box is empty until another search runs or {@link releaseSearchGroupHighlight}
 * is called (a watchlist keeps its list lit this way). Returns false when the search UI is not available.
 */
export function highlightSearchGroup(query: string): boolean {
  requireString('highlightSearchGroup', 'query', query);
  const uiManager = ServiceLocator.getUiManager();
  const searchManager = uiManager?.searchManager;

  if (!searchManager) {
    return false;
  }
  uiManager.doSearch(query, true);
  // The held flag alone keeps the group in the color scheme. Do not mark the results list open: it is not on screen,
  // and the next search would then skip opening it.
  searchManager.isGroupHighlightHeld = true;
  ServiceLocator.getColorSchemeManager()?.calculateColorBuffers(true);

  return true;
}

/** Stop holding the group highlighted by {@link highlightSearchGroup}. Does not change the search text. No-op without the search UI. */
export function releaseSearchGroupHighlight(): void {
  const searchManager = searchManager_();

  if (searchManager) {
    searchManager.isGroupHighlightHeld = false;
  }
}

/**
 * Add user-assigned aliases (object id to alias text) that the text search matches and the results list shows.
 * Sources stack: adding one never replaces another; when two give an alias for the same id the later one wins.
 * The source is called on each search, so it can return live data. Dispose the handle (or track it with the
 * plugin's `scope_.track`) to remove it. Works before the search UI exists.
 */
export function addSearchAliasSource(source: SearchAliasSource): Disposable {
  return addAliasSource_(source);
}

/**
 * Add entries that are not catalog objects (worlds, stories, tools) to the search box. The host matches the typed text
 * against each entry's label and aliases (exact, start of the name, start of a word, inside a word) and shows the
 * best ones above the catalog results; Enter picks the first. They never count as search results: the highlighted
 * group, {@link getSearchResultIds} and the result count stay about the catalog. A name shorter than the minimum search
 * length ("Io") is found when it is typed in full.
 *
 * The source is called on each search. When its entries change while the list is open, call
 * {@link refreshSearchResults}. Dispose the handle (or track it with the plugin's `scope_.track`) to remove it. Works
 * before the search UI exists.
 */
export function addSearchEntrySource(source: SearchEntrySource): Disposable {
  requireFunction('addSearchEntrySource', 'source', source);

  return addEntrySource_(source);
}

/**
 * Run the open search again, keeping the highlighted row. This is a full catalog search: call it when entries
 * changed, not on every clock tick. Returns false, without searching, when no results list is open.
 */
export function refreshSearchResults(): boolean {
  return searchManager_()?.refresh() ?? false;
}

/**
 * Fill the search results list with these catalog ids without changing the search box text. Use it when the box
 * already holds your own query string and only the result rows are missing. Returns false, without doing anything,
 * when the search UI or the catalog is not available.
 */
export function showSearchResults(ids: readonly number[]): boolean {
  requireIdList('showSearchResults', 'ids', ids);
  const searchManager = ServiceLocator.getUiManager()?.searchManager;
  const catalog = ServiceLocator.getCatalogManager();

  if (!searchManager || !catalog) {
    return false;
  }
  searchManager.fillResultBox(
    ids.map((id) => ({ id, searchType: SearchResultType.NORAD_ID, strIndex: 0, patlen: 0 }) as SearchResult),
    catalog
  );

  return true;
}

/**
 * Tell the host that the object filters (payload, debris, country and similar visibility settings) changed, so the
 * search results and the colour scheme refresh. Call it after changing a filter setting.
 */
export function notifyObjectFilterChanged(): void {
  HostEventBus.getInstance().emit(EventBusEvent.filterChanged);
}
