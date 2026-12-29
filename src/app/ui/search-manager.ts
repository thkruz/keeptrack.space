import { GroupType, ObjectGroup } from '@app/app/data/object-group';
import { OemSatellite } from '@app/app/objects/oem-satellite';
import { getSatInfoBoxHost } from '@app/app/ui/sat-info-box-host';
import { SatSelection } from '@app/app/ui/sat-selection';
import { ToastMsgType } from '@app/engine/core/interfaces';
import { KeyboardShortcutRegistry } from '@app/engine/core/keyboard-shortcut-registry';
import { PluginRegistry } from '@app/engine/core/plugin-registry';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { EventBus } from '@app/engine/events/event-bus';
import { EventBusEvent } from '@app/engine/events/event-bus-events';
import { TranslationKey, t7e } from '@app/engine/locales/keys';
import { KeyboardComponent } from '@app/engine/plugins/components/keyboard/keyboard-component';
import { canOpenCommandPalette, ICommandPaletteOpener, IKeyboardShortcut } from '@app/engine/plugins/core/plugin-capabilities';
import { TOP_SEARCH_RESULT_ID } from '@app/engine/plugins/top-menu-plugin';
import { DetailedSensor } from '@app/engine/sensors/DetailedSensor';
import { settingsManager } from '@app/settings/settings';
import { BaseObject, Satellite, SpaceObjectType, Star, ZoomValue } from '@ootk/src/main';
import searchPng from '@public/img/icons/search.png';
import { userActionGate } from '../../engine/core/user-action-gate';
import { getDockedHostLabel, isDocked } from '../../engine/data/docked-vehicles';
import { getHostLabel } from '../../engine/data/station-modules';
import { MissileObject } from '../../engine/objects/MissileObject';
import { errorManagerInstance } from '../../engine/utils/errorManager';
import { escapeHtml } from '../../engine/utils/escape-html';
import { getEl } from '../../engine/utils/get-el';
import { slideInDown, slideOutUp } from '../../engine/utils/slide';
import { CatalogManager } from '../data/catalog-manager';
import { LaunchSite } from '../data/catalog-manager/LaunchFacility';
import { findSearchEntries } from './search-entries';
import { getSearchAlias, isNeverDecayed, type MatchedSearchEntry, runNumOnlySearch, runRegularSearch, SearchEntryMatch } from './search-query';
import { addTopMenuNavItem } from './top-menu-nav';

export interface SearchResult {
  id: number; // Catalog Index
  searchType: SearchResultType; // Type of search result
  strIndex: number; // Index of the search string in the name
  patlen: number; // Length of the search string
  partial?: boolean; // NORAD id only partially matches a numeric query
  moduleName?: string; // MODULE results: the merged station module that matched (e.g. "Unity")
  moduleScc?: string; // MODULE results: that module's NORAD id
}

export enum SearchResultType {
  BUS,
  OBJECT_NAME,
  ALT_NAME,
  NORAD_ID,
  INTLDES,
  LAUNCH_VEHICLE,
  MISSILE,
  STAR,
  SENSOR,
  LAUNCH_SITE,
  PLANET,
  /** Matched the alpha-5 designation (sccNum5, e.g. "A0000" for 100000). */
  NORAD_ID_A5,
  /** Matched a user-assigned alias (provided by a plugin such as the watchlist). */
  ALIAS,
  /** Matched an attached station module (Unity, Zvezda...) that is merged into this host row. */
  MODULE,
}

/**
 * The `SearchManager` class is responsible for managing the search functionality in the UI.
 * It provides methods for performing searches, hiding search results, and retrieving information
 * about the current search state.
 */
/** Field-match badges: short codes, the same in every language. */
const SEARCH_TYPE_LABELS: Partial<Record<SearchResultType, string>> = {
  [SearchResultType.BUS]: 'BUS',
  [SearchResultType.OBJECT_NAME]: 'NAME',
  [SearchResultType.ALT_NAME]: 'ALT',
  [SearchResultType.ALIAS]: 'ALIAS',
  [SearchResultType.MODULE]: 'MODULE',
  [SearchResultType.NORAD_ID]: 'NORAD',
  [SearchResultType.NORAD_ID_A5]: 'NORAD',
  [SearchResultType.INTLDES]: 'INTL',
  [SearchResultType.LAUNCH_VEHICLE]: 'LV',
  [SearchResultType.MISSILE]: 'MISSILE',
};

/** Object-kind badges: translated names (the badge CSS upper-cases them). */
const SEARCH_TYPE_LABEL_KEYS: Partial<Record<SearchResultType, TranslationKey>> = {
  [SearchResultType.STAR]: 'searchManager.typeStar',
  [SearchResultType.SENSOR]: 'searchManager.typeSensor',
  [SearchResultType.LAUNCH_SITE]: 'searchManager.typeLaunchSite',
  [SearchResultType.PLANET]: 'searchManager.typePlanet',
};

/** The text of a search result row's type badge. */
export const searchTypeBadgeLabel = (searchType: SearchResultType): string => {
  const key = SEARCH_TYPE_LABEL_KEYS[searchType];

  return key ? t7e(key) : (SEARCH_TYPE_LABELS[searchType] ?? '');
};

const NAME_HIGHLIGHT_TYPES_: ReadonlySet<SearchResultType> = new Set([
  SearchResultType.OBJECT_NAME,
  SearchResultType.STAR,
  SearchResultType.SENSOR,
  SearchResultType.LAUNCH_SITE,
  SearchResultType.PLANET,
]);

export class SearchManager {
  /** Body class that lets CSS move the toast stack off the open results list. */
  static readonly RESULTS_OPEN_BODY_CLASS = 'search-results-open';

  isSearchOpen = false;
  /** Set by Watchlist while its list owns the highlight group, so an empty search box does not drop the group (#349). */
  isGroupHighlightHeld = false;
  private isResultsOpen_ = false;
  /** True after a phone collapse: the list is folded away but the query and group highlight are still active. */
  private isQueryRetained_ = false;

  get isResultsOpen(): boolean {
    return this.isResultsOpen_;
  }

  /**
   * True only while the list is on screen (a held highlight group does not count).
   * It is set in several places, so the body class is kept in sync
   * here rather than at each slideIn/slideOut call site. The toast stack sits
   * top-right, exactly where the results list docks, and its cards covered and
   * swallowed clicks on the first result rows.
   */
  set isResultsOpen(isOpen: boolean) {
    this.isResultsOpen_ = isOpen;
    getEl('search', true)?.setAttribute('aria-expanded', String(isOpen));
    if (!isOpen) {
      getEl('search', true)?.removeAttribute('aria-activedescendant');
    }
    if (isOpen) {
      this.isQueryRetained_ = false;
    }
    document.body?.classList.toggle(SearchManager.RESULTS_OPEN_BODY_CLASS, isOpen);
  }

  private lastResultGroup_: ObjectGroup<GroupType> | null = null;
  private selectedIndex_ = -1;
  /** Plugin entries in the open list, by their row's key. */
  private readonly shownEntries_ = new Map<string, MatchedSearchEntry>();
  private searchStatus_: HTMLElement | null = null;

  init() {
    const uiWrapper = getEl('ui-wrapper');
    const searchResults = document.createElement('div');

    searchResults.id = TOP_SEARCH_RESULT_ID;
    uiWrapper!.prepend(searchResults);
    // Keep the live region mounted while typing. Bottom-of-screen toasts are behind the phone keyboard.
    this.searchStatus_ = document.createElement('div');
    this.searchStatus_.id = 'search-status';
    this.searchStatus_.setAttribute('role', 'status');
    searchResults.after(this.searchStatus_);

    EventBus.getInstance().on(EventBusEvent.uiManagerFinal, this.addListeners_.bind(this));
    // A filter change can hide (or reveal) objects in the open results, so re-run the search.
    EventBus.getInstance().on(EventBusEvent.filterChanged, () => this.refreshForFilterChange_());

    this.setupTopMenu_();
    this.setupKeyboardShortcut_();
  }

  /** The chord that toggles and focuses search (Shift+F); also named in the search box placeholder. */
  private static readonly SEARCH_SHORTCUT_: Pick<IKeyboardShortcut, 'key' | 'ctrl'> = { key: 'F', ctrl: false };

  /**
   * The chord's keydown moves focus into the box while Shift is held (so the app does not
   * preventDefault), and the browser then inserts the chord letter into the freshly focused
   * input. Cancel that one insertion; the guard removes itself after the first input event
   * or a short timeout.
   */
  private static swallowChordCharacter_() {
    const searchEl = getEl('search', true);

    if (!searchEl) {
      return;
    }
    const chordLetter = SearchManager.SEARCH_SHORTCUT_.key?.toString().toLowerCase();
    const guard = (evt: Event): void => {
      const data = (evt as InputEvent).data;

      if (typeof data === 'string' && data.toLowerCase() === chordLetter) {
        evt.preventDefault();
      }
      searchEl.removeEventListener('beforeinput', guard);
    };

    searchEl.addEventListener('beforeinput', guard);
    setTimeout(() => searchEl.removeEventListener('beforeinput', guard), 300);
  }

  private setupKeyboardShortcut_() {
    const keyboard = new KeyboardComponent('SearchManager', [
      {
        ...SearchManager.SEARCH_SHORTCUT_,
        description: t7e('keyboard.descriptions.toggleSearch' as TranslationKey),
        callback: () => {
          this.toggleSearch();
          if (this.isSearchOpen) {
            // Focus now so letters typed straight after the chord go into the box
            // instead of firing single-key shortcuts; the delayed call covers a
            // box that is still animating open.
            SearchManager.swallowChordCharacter_();
            getEl('search')?.focus();
            setTimeout(() => {
              const searchEl = getEl('search', true);

              if (searchEl && document.activeElement !== searchEl) {
                searchEl.focus();
              }
            }, 200);
          }
        },
      },
    ]);

    keyboard.init();
  }

  private setupTopMenu_() {
    // Registered before the top menu draws its nav list (uiManagerInit); shown only when a top menu is loaded.
    addTopMenuNavItem({
      id: 'search-btn',
      order: 5,
      class: 'top-menu-icons__blue-img',
      icon: searchPng,
      tooltip: t7e('pluginDrawer.search' as TranslationKey),
    });
  }

  private addListeners_() {
    this.addResultsListeners_();
    this.addSearchInputListeners_();
    SearchManager.describeListForScreenReaders_();

    // Keyboard navigation within search results
    getEl('search')?.addEventListener('keydown', (evt: KeyboardEvent) => {
      this.onSearchKeydown_(evt);
    });

    // Add keyboard hint to search placeholder (skip on mobile: no keyboard)
    if (!settingsManager.isMobileModeEnabled) {
      const searchInput = getEl('search') as HTMLInputElement | null;

      if (searchInput) {
        searchInput.placeholder = SearchManager.placeholderWithHint(searchInput.placeholder);
      }
    }
  }

  /** The arrow keys move through the list while the focus stays in the box; these roles let a screen reader follow. */
  private static describeListForScreenReaders_(): void {
    const searchEl = getEl('search', true);
    const resultsEl = getEl('search-results', true);

    searchEl?.setAttribute('role', 'combobox');
    searchEl?.setAttribute('aria-autocomplete', 'list');
    searchEl?.setAttribute('aria-controls', TOP_SEARCH_RESULT_ID);
    searchEl?.setAttribute('aria-expanded', 'false');
    resultsEl?.setAttribute('role', 'listbox');
    resultsEl?.setAttribute('aria-label', t7e('pluginDrawer.search' as TranslationKey));
  }

  private addResultsListeners_() {
    getEl('search-results')?.addEventListener('click', (evt: Event) => {
      this.onResultClick_(evt);
    });
    getEl('search-results')?.addEventListener('mouseover', (evt) => {
      SearchManager.onResultMouseOver_(evt);
    });
    getEl('search-results')?.addEventListener('mouseout', () => {
      ServiceLocator.getHoverManager().setHoverId(-1);
      ServiceLocator.getUiManager().searchHoverSatId = -1;
    });
    /*
     * A right-click on a row (or the pointer leaving the list while a context
     * menu is up) never produced a mouseout, so the hover card for that row
     * stayed pinned mid-screen. Clear it explicitly on both.
     */
    getEl('search-results')?.addEventListener('contextmenu', () => SearchManager.clearSearchHover_());
    getEl('search-results')?.addEventListener('pointerleave', () => SearchManager.clearSearchHover_());
  }

  private onResultClick_(evt: Event): void {
    // Don't allow clicking on decayed results
    const targetEl = evt.target as HTMLElement;
    const resultEl = targetEl.closest('.search-result');

    if (resultEl?.classList.contains('search-result-decayed')) {
      return;
    }

    const entry = this.shownEntries_.get((resultEl as HTMLElement | null)?.dataset.entryKey ?? '');

    if (entry) {
      this.pickEntry_(entry);

      return;
    }

    const satId = SearchManager.getSatIdFromSearchResults_(evt);

    if (satId === -1) {
      return;
    }

    const catalogManagerInstance = ServiceLocator.getCatalogManager();
    const obj = catalogManagerInstance.getObject(satId);

    if (obj) {
      SearchManager.lookAtSearchResult_(obj, satId);
      this.foldAwayOnPhone_();
    }
  }

  /**
   * Desktop keeps the list open so users can click through several results in a row. A phone closes it (it
   * covers the info box there) and drops the keyboard; the query stays and refocusing restores the list.
   */
  private foldAwayOnPhone_(): void {
    if (settingsManager.isMobileModeEnabled) {
      this.collapseResults_();
      (getEl('search', true) as HTMLInputElement | null)?.blur();
    }
  }

  private async pickEntry_({ entry }: MatchedSearchEntry): Promise<void> {
    this.foldAwayOnPhone_();
    try {
      const message = await entry.onSelect();

      if (message) {
        ServiceLocator.getUiManager().toast(message, ToastMsgType.normal);
      }
    } catch (error) {
      errorManagerInstance.error(error as Error, 'SearchManager.pickEntry_');
    }
  }

  private static onResultMouseOver_(evt: Event): void {
    const targetEl = evt.target as HTMLElement;

    if (targetEl.closest('.search-result-decayed')) {
      return;
    }

    const satId = SearchManager.getSatIdFromSearchResults_(evt);

    if (satId === -1) {
      return;
    }

    ServiceLocator.getHoverManager().setHoverId(satId);
    ServiceLocator.getUiManager().searchHoverSatId = satId;
  }

  /** Body class that mirrors the focus-within state of the search holder; CSS uses it to hide the datetime zone select. */
  static readonly FOCUS_CLASS = 'kt-search-focused';

  /**
   * Sets or clears the body focus class.
   * @param focusTarget the element that has (or is gaining) focus; only the  subtree counts
   * @param isTargetCandidate false forces the class off
   */
  private static syncFocusClass_(focusTarget: Element | null, isTargetCandidate: boolean): void {
    const isFocused = isTargetCandidate && Boolean(focusTarget?.closest?.('#search-holder'));

    document.body.classList.toggle(SearchManager.FOCUS_CLASS, isFocused);
  }

  /** The plugin that owns the command palette, when one is loaded (Pro builds). */
  private static findPaletteOpener_(): ICommandPaletteOpener | null {
    return (PluginRegistry.plugins.find((plugin) => canOpenCommandPalette(plugin)) as ICommandPaletteOpener | undefined) ?? null;
  }

  /**
   * With a command palette loaded, the search box doubles as its entry point: the placeholder says
   * so, and typing '>' hands the text to the palette (whose '>' prefix lists commands only).
   */
  private setupCommandHandoff_(): void {
    const searchEl = getEl('search', true) as HTMLInputElement | null;

    if (!searchEl || !SearchManager.findPaletteOpener_()) {
      return;
    }
    const isNarrow = typeof window.matchMedia === 'function' && window.matchMedia('(max-width: 639px)').matches;

    if (!isNarrow) {
      searchEl.placeholder = t7e('TopMenu.searchPlaceholderCommands' as TranslationKey);
    }
  }

  /** True when the text was handed to the command palette and must not run as a search. */
  private static handOffToPalette_(searchStr: string): boolean {
    if (!searchStr.trimStart().startsWith('>')) {
      return false;
    }
    const opener = SearchManager.findPaletteOpener_();

    if (!opener) {
      return false;
    }
    const searchEl = getEl('search', true) as HTMLInputElement | null;

    if (searchEl) {
      searchEl.value = '';
      searchEl.blur();
    }
    opener.openCommandPalette(searchStr.trimStart());

    return true;
  }

  private addSearchInputListeners_() {
    this.setupCommandHandoff_();
    getEl('search')?.addEventListener('input', () => {
      const searchStr = (<HTMLInputElement>getEl('search')).value;

      if (SearchManager.handOffToPalette_(searchStr)) {
        return;
      }
      this.doSearch(searchStr);
    });
    // Tapping the box again after a collapse brings the list for the kept query back.
    getEl('search')?.addEventListener('focus', () => {
      this.onSearchFocus_();
    });
    getEl('search')?.addEventListener('blur', () => {
      this.onSearchBlur_();
    });
    // Mirrors #search-holder:focus-within onto the body (CSS used a root-level :has(), which re-ran on every DOM insertion).
    document.addEventListener('focusin', (evt: FocusEvent) => {
      SearchManager.syncFocusClass_(evt.target as Element | null, true);
    });
    document.addEventListener('focusout', (evt: FocusEvent) => {
      const next = evt.relatedTarget as Element | null;

      SearchManager.syncFocusClass_(next, Boolean(next?.closest?.('#search-holder')));
    });
    // Phone: a tap on the map (anywhere outside the search box and its list) folds the list away with the
    // keyboard, so the list never stays open without a visible query. The query is kept; refocusing restores it.
    document.addEventListener('pointerdown', (evt: Event) => {
      this.onDocumentPointerDown_(evt);
    });
    getEl('search-icon')?.addEventListener('click', () => {
      this.toggleSearch();
    });
  }

  private onSearchFocus_(): void {
    if (!settingsManager.isMobileModeEnabled || this.isResultsOpen) {
      return;
    }
    const value = (<HTMLInputElement>getEl('search')).value;

    if (value.length >= settingsManager.minimumSearchCharacters || SearchManager.exactEntries_(value).length > 0) {
      this.doSearch(value);
    }
  }

  private onSearchBlur_(): void {
    this.clearSearchStatus_();
    if (this.isSearchOpen && this.getCurrentSearch().length === 0) {
      this.toggleSearch();
    }

    // Force shift key to be released when search box is exited to prevent getting stuck in shift mode after using shift + click to select text in the search box
    ServiceLocator.getInputManager().keyboard.keyStates.set('Shift', false);
  }

  private onDocumentPointerDown_(evt: Event): void {
    if (!settingsManager.isMobileModeEnabled || !this.isResultsOpen) {
      return;
    }
    const target = evt.target as Element | null;

    if (target?.closest?.('#search-holder, #search-results, #search-icon')) {
      return;
    }
    this.collapseResults_();
    (getEl('search', true) as HTMLInputElement | null)?.blur();
  }

  private onSearchKeydown_(evt: KeyboardEvent): void {
    const results = SearchManager.selectableRows_();

    if (results.length === 0) {
      return;
    }

    switch (evt.key) {
      case 'ArrowDown':
        evt.preventDefault();
        this.selectedIndex_ = Math.min(this.selectedIndex_ + 1, results.length - 1);
        this.updateSelectedResult_(results);
        break;
      case 'ArrowUp':
        evt.preventDefault();
        this.selectedIndex_ = Math.max(this.selectedIndex_ - 1, 0);
        this.updateSelectedResult_(results);
        break;
      case 'Enter':
        this.onSearchEnter_(evt, results);
        break;
      case 'Escape':
        evt.preventDefault();
        this.closeSearch(true);
        (getEl('search') as HTMLInputElement | null)?.blur();
        break;
      default:
        break;
    }
  }

  private onSearchEnter_(evt: KeyboardEvent, results: NodeListOf<Element>): void {
    // With nothing highlighted, a single result is unambiguous, and so is the best-matching plugin entry: select it.
    if (this.selectedIndex_ < 0 && (results.length === 1 || (results[0] as HTMLElement).dataset.entryKey)) {
      this.selectedIndex_ = 0;
    }
    if (this.selectedIndex_ >= 0 && this.selectedIndex_ < results.length) {
      evt.preventDefault();
      (results[this.selectedIndex_] as HTMLElement).click();
    }
  }

  /**
   * The search placeholder plus the real chord that focuses search, e.g. "Search... (Shift+F)".
   * Built from the registered shortcut so it can never name the wrong key again.
   */
  static placeholderWithHint(placeholder: string): string {
    const hint = `(${KeyboardShortcutRegistry.formatShortcut({ ...SearchManager.SEARCH_SHORTCUT_, callback: () => undefined })})`;

    return placeholder.includes(hint) ? placeholder : `${placeholder} ${hint}`;
  }

  /**
   * Drops blank tokens from a comma list ("1,,2," -> "1,2"). Groups whose members have
   * no catalog number (JSC Vimpel, the Unknown country bucket) used to write them.
   * `keepTrailingComma` keeps one trailing comma so a user typing "25544," is not
   * interrupted mid-list.
   */
  static dropBlankTokens(searchString: string, keepTrailingComma = false): string {
    const tokens = searchString.split(',');
    const cleaned = tokens.filter((token) => token.trim().length > 0).join(',');
    const hasTrailingComma = tokens.length > 1 && tokens[tokens.length - 1].trim().length === 0;

    return keepTrailingComma && hasTrailingComma && cleaned.length > 0 ? `${cleaned},` : cleaned;
  }

  /** Re-runs the current search after a Filter Menu change, so hidden objects leave the results. */
  private refreshForFilterChange_(): void {
    if (!this.isResultsOpen) {
      return;
    }
    const current = this.getCurrentSearch();

    if (current.length > 0) {
      this.doSearch(current);
    }
  }

  /** Runs the open search again and keeps the highlighted row and the scroll position. False when no list is open. */
  refresh(): boolean {
    const current = this.isResultsOpen ? this.getCurrentSearch() : '';

    if (current.length === 0) {
      return false;
    }
    const rowKey = (row: Element | undefined) => (row as HTMLElement | undefined)?.dataset.entryKey ?? (row as HTMLElement | undefined)?.dataset.objId;
    const selected = rowKey(SearchManager.selectableRows_()[this.selectedIndex_]);
    const scrollTop = getEl('search-results', true)?.scrollTop ?? 0;

    this.doSearch(current);

    const resultsEl = getEl('search-results', true);

    if (resultsEl) {
      resultsEl.scrollTop = scrollTop;
    }
    if (selected !== undefined) {
      const rows = SearchManager.selectableRows_();

      this.selectedIndex_ = [...rows].findIndex((row) => rowKey(row) === selected);
      this.updateSelectedResult_(rows);
    }

    return true;
  }

  private static selectableRows_(): NodeListOf<Element> {
    return document.querySelectorAll('.search-result:not(.search-result-decayed)');
  }

  /** Drops the search-row hover preview, including the hover card itself. */
  private static clearSearchHover_(): void {
    ServiceLocator.getUiManager().searchHoverSatId = -1;
    ServiceLocator.getHoverManager().setHoverId(-1);

    const inputManager = ServiceLocator.getInputManager();

    if (inputManager?.mouse) {
      inputManager.mouse.mouseSat = -1;
    }

    // setHoverId() is a no-op while the context menu is open, so hide the card directly too.
    const hoverBox = getEl('sat-hoverbox', true);

    if (hoverBox) {
      hoverBox.style.display = 'none';
    }
  }

  private static readonly SELECTED_ROW_ID_ = 'search-result-selected';

  private updateSelectedResult_(results: NodeListOf<Element>): void {
    results.forEach((el, i) => {
      el.classList.toggle('search-result--selected', i === this.selectedIndex_);
      el.setAttribute('aria-selected', String(i === this.selectedIndex_));
      if (el.id === SearchManager.SELECTED_ROW_ID_) {
        el.removeAttribute('id');
      }
    });

    // Scroll selected result into view
    const selectedEl = results[this.selectedIndex_] as HTMLElement | undefined;

    selectedEl?.scrollIntoView({ block: 'nearest' });
    if (selectedEl) {
      selectedEl.id = SearchManager.SELECTED_ROW_ID_;
      getEl('search', true)?.setAttribute('aria-activedescendant', SearchManager.SELECTED_ROW_ID_);
    } else {
      getEl('search', true)?.removeAttribute('aria-activedescendant');
    }

    // Update hover preview for selected result
    const satIdStr = selectedEl?.dataset.objId;

    if (satIdStr) {
      const satId = Number.parseInt(satIdStr, 10);

      ServiceLocator.getHoverManager().setHoverId(satId);
      ServiceLocator.getUiManager().searchHoverSatId = satId;
    } else {
      // A plugin entry is not an object: drop the preview of the row above or below it.
      SearchManager.clearSearchHover_();
    }
  }

  private static getSatIdFromSearchResults_(evt: Event): number {
    const target = <HTMLElement>evt.target;
    const candidates = [target, target.parentElement, target.parentElement?.parentElement];
    const match = candidates.find((el) => el?.classList.contains('search-result'));
    const satIdStr = match?.dataset.objId;

    return satIdStr ? Number.parseInt(satIdStr, 10) : -1;
  }

  /**
   * Point the camera at a clicked search result. Stars use lookAtStar; sensors
   * and launch sites are ground-fixed, so the camera rotates to their lat/lon.
   * Picking a planet from the list is a request to go there, unlike a click on
   * its dot. Everything else (satellites, missiles) routes through selectSat,
   * which performs its own camera move.
   */
  private static lookAtSearchResult_(obj: BaseObject, satId: number): void {
    const camera = ServiceLocator.getMainCamera();

    if (obj.isStar()) {
      camera.lookAtStar(obj as Star);

      return;
    }

    if (obj.isSensor() || obj.type === SpaceObjectType.LAUNCH_SITE) {
      const ground = obj as DetailedSensor;

      camera.lookAtLatLon(ground.lat, ground.lon, ground.zoom ?? ZoomValue.GEO, ServiceLocator.getTimeManager().selectedDate);
      // Sensors carry selection side-effects (menus, FOV); launch sites no-op harmlessly.
      if (userActionGate.allowSelection(satId)) {
        SatSelection.getInstance().select(satId);
      }

      return;
    }

    if (!userActionGate.allowSelection(satId)) {
      return;
    }

    if (SatSelection.isSkyObject(obj)) {
      SatSelection.flyToBody(obj.name);
    } else {
      SatSelection.getInstance().select(satId);
    }
  }

  /**
   * Returns a boolean indicating whether the search results box is currently open.
   */
  getLastResultGroup(): ObjectGroup<GroupType> | null {
    return this.lastResultGroup_;
  }

  /**
   * Returns the active search string. Stays set while the list is folded away on a phone (the query and group
   * highlight are kept); use `isResultsOpen` when the question is whether the dropdown is visible.
   */
  getCurrentSearch(): string {
    if (this.isResultsOpen || this.isQueryRetained_) {
      const searchDom = <HTMLInputElement>getEl('search', true);

      if (searchDom) {
        return searchDom.value;
      }
    }

    return '';
  }

  /**
   * Folds the results list away without touching the query, the highlighted group or the colour scheme.
   * Used on phones after a pick; reopening the search re-runs the kept query.
   */
  private collapseResults_(): void {
    const resultsEl = getEl('search-results', true);

    if (resultsEl) {
      slideOutUp(resultsEl, 200);
      resultsEl.innerHTML = '';
    }
    this.isResultsOpen = false;
    this.isQueryRetained_ = true;
  }

  /**
   * Hides the search results box and clears the selected satellite group.
   * Also updates the color scheme if necessary.
   */
  hideResults(): void {
    this.clearSearchStatus_();
    try {
      const catalogManagerInstance = ServiceLocator.getCatalogManager();
      const dotsManagerInstance = ServiceLocator.getDotsManager();
      const groupManagerInstance = ServiceLocator.getGroupsManager();
      const colorSchemeManagerInstance = ServiceLocator.getColorSchemeManager();

      const resultsEl = getEl('search-results', true);

      if (resultsEl) {
        slideOutUp(resultsEl, 200);
        // Drop the old rows too: a hidden box full of stale rows still answered keyboard navigation and
        // showed again on the next open.
        resultsEl.innerHTML = '';
      }
      groupManagerInstance.clearSelect();
      // The group is gone, so there is no highlight left to hold.
      this.isGroupHighlightHeld = false;
      this.isResultsOpen = false;
      this.isQueryRetained_ = false;

      settingsManager.lastSearch = '';
      settingsManager.lastSearchResults = [];
      dotsManagerInstance.updateSizeBuffer(catalogManagerInstance.objectCache.length);

      colorSchemeManagerInstance.isUseGroupColorScheme = false;
      colorSchemeManagerInstance.calculateColorBuffers(true);
    } catch (error) {
      errorManagerInstance.log(error);
    }
  }

  static doArraySearch(catalogManagerInstance: CatalogManager, array: number[]) {
    return array
      .reduce((searchStr, i) => {
        const detailedSatellite = catalogManagerInstance.objectCache[i] as Satellite;

        // Use the sccNum unless it is missing (Vimpel), then use name
        return detailedSatellite?.sccNum.length > 0 ? `${searchStr}${detailedSatellite.sccNum},` : `${searchStr}${detailedSatellite.name},`;
      }, '')
      .slice(0, -1);
  }

  doSearch(searchString: string, isPreventDropDown?: boolean): void {
    this.selectedIndex_ = -1;
    this.clearSearchStatus_();
    // Any new search replaces the group the watchlist was holding; the watchlist re-asserts it after its own call.
    this.isGroupHighlightHeld = false;
    // A newer keystroke supersedes any miss still waiting to be reported.
    this.cancelNoResultsToast_();

    const isUserTyping = SearchManager.isUserTypingInSearch_();

    searchString = SearchManager.dropBlankTokens(searchString, isUserTyping);

    if (searchString === '') {
      this.resetEmptySearch_(searchString);

      return;
    }

    const catalogManagerInstance = ServiceLocator.getCatalogManager();
    const dotsManagerInstance = ServiceLocator.getDotsManager();

    if (catalogManagerInstance.objectCache.length === 0) {
      throw new Error('No sat data loaded! Check if TLEs are corrupted!');
    }

    const searchDom = <HTMLInputElement>getEl('search');

    if (searchDom) {
      searchDom.value = searchString;
    }

    const entries = isPreventDropDown ? [] : SearchManager.findEntries_(searchString);

    if (this.skipShortSearch_(searchString, entries)) {
      return;
    }

    // Cache the search before it is modified
    const searchString_ = searchString;

    // Uppercase to make this search not case sensitive
    searchString = searchString.toUpperCase();

    /*
     * NOTE: We are no longer using spaces because it is difficult
     * to predict when a space is part of satellite name.
     */

    /*
     * Split string into array using comma or space as delimiter
     * let searchList = searchString.split(/(?![0-9]+)\s(?=[0-9]+)|,/u);
     */

    const searchResult = SearchManager.runSearch_(searchString);

    const { results, totalFound } = searchResult;

    EventBus.getInstance().emit(EventBusEvent.searchUpdated, searchString_, totalFound, settingsManager.searchLimit);

    // Make a group to hilight results
    const idList = results.map((sat) => Number(sat.id));

    settingsManager.lastSearchResults = idList;

    dotsManagerInstance.updateSizeBuffer(catalogManagerInstance.objectCache.length);

    const groupManagerInstance = ServiceLocator.getGroupsManager();
    const uiManagerInstance = ServiceLocator.getUiManager();

    const dispGroup = groupManagerInstance.createGroup(GroupType.ID_LIST, idList);

    this.lastResultGroup_ = dispGroup;
    groupManagerInstance.selectGroup(dispGroup);

    if (idList.length === 0 && entries.length > 0) {
      this.showEntriesOnly_(entries);

      return;
    }
    this.finishSearch_(results, idList, totalFound, searchString_, isPreventDropDown, catalogManagerInstance, uiManagerInstance, entries);
  }

  private static isUserTypingInSearch_(): boolean {
    const searchInput = getEl('search', true);

    return typeof document !== 'undefined' && searchInput !== null && document.activeElement === searchInput;
  }

  private resetEmptySearch_(searchString: string): void {
    const emptiedDom = getEl('search', true) as HTMLInputElement | null;

    if (emptiedDom) {
      emptiedDom.value = '';
    }
    this.lastMissToasted_ = '';
    this.hideResults();
    EventBus.getInstance().emit(EventBusEvent.searchUpdated, searchString, 0, settingsManager.searchLimit);
  }

  private static findEntries_(typed: string): MatchedSearchEntry[] {
    return findSearchEntries(typed, (error) => errorManagerInstance.error(error as Error, 'SearchManager.findEntries_'));
  }

  private static exactEntries_(typed: string): MatchedSearchEntry[] {
    return SearchManager.findEntries_(typed).filter(({ match }) => match === SearchEntryMatch.EXACT);
  }

  /**
   * Don't search for things until at least the minimum characters
   * are typed otherwise there are just too many search results.
   * @returns true when the query is too short and the search must stop
   */
  private skipShortSearch_(searchString: string, entries: readonly MatchedSearchEntry[]): boolean {
    if (searchString.length < settingsManager.minimumSearchCharacters && searchString !== 'RV_') {
      const exact = entries.filter(({ match }) => match === SearchEntryMatch.EXACT);

      // A short name typed in full ("Io") is not a vague query.
      if (exact.length > 0) {
        this.showEntriesOnly_(exact);
        EventBus.getInstance().emit(EventBusEvent.searchUpdated, searchString, 0, settingsManager.searchLimit);

        return true;
      }
      // The open rows belong to an earlier, longer query: drop them rather than show stale results.
      if (this.isResultsOpen) {
        this.hideResults();
      }

      return true;
    }

    return false;
  }

  private static runSearch_(searchString: string): { results: SearchResult[]; totalFound: number } {
    /*
     * A pure-number search uses the fast NORAD-only path, but only when NORAD ID
     * matching is enabled. With it disabled, fall through to the regular search so
     * the toggle actually takes effect (other fields like the intl. designator can
     * still match the digits).
     */
    if (/^[0-9,]+$/u.test(searchString) && settingsManager.searchableFields.noradId) {
      return runNumOnlySearch(searchString);
    } else {
      // If not, then do a regular search
      return runRegularSearch(searchString);
    }
  }

  private finishSearch_(
    results: SearchResult[],
    idList: number[],
    totalFound: number,
    searchString_: string,
    isPreventDropDown: boolean | undefined,
    catalogManagerInstance: CatalogManager,
    uiManagerInstance: ReturnType<typeof ServiceLocator.getUiManager>,
    entries: readonly MatchedSearchEntry[]
  ): void {
    if (!isPreventDropDown && idList.length > 0) {
      this.fillResultBox(results, catalogManagerInstance, totalFound, entries);
    }

    if (idList.length > 0) {
      this.cancelNoResultsToast_();
      this.lastMissToasted_ = '';
    }

    if (idList.length === 0) {
      this.hideResults();
      // lastSearch is the term list, so test the typed string's length instead.
      if (searchString_.length >= settingsManager.minimumSearchCharacters) {
        // Sensors are not loaded when the build disables them (phone mode, embeds): say so instead of a bare miss.
        // A sensor name that the Filter menu or Search Settings hides would otherwise read as a bare miss (#497).
        let noResultsKey = 'searchManager.noResults';

        // The Filter menu also sets isDisableSensors, so test for a hidden sensor match first (it needs loaded
        // sensors); only then fall back to the phone wording, where sensors never load.
        if (SearchManager.sensorMatchHidden_(searchString_, catalogManagerInstance)) {
          noResultsKey = 'searchManager.noResultsSensorsHidden';
        } else if (settingsManager.isDisableSensors) {
          noResultsKey = 'searchManager.noResultsSensors';
        }

        if (this.searchStatus_ && settingsManager.isMobileModeEnabled && !isPreventDropDown && SearchManager.isUserTypingInSearch_()) {
          this.searchStatus_.textContent = t7e(noResultsKey as TranslationKey);
        } else {
          this.scheduleNoResultsToast_(searchString_, noResultsKey, uiManagerInstance);
        }
      }
    }
  }

  private clearSearchStatus_(): void {
    if (this.searchStatus_?.textContent) {
      this.searchStatus_.textContent = '';
    }
  }

  /** Idle time after the last keystroke before a miss is reported, so typing does not raise a toast per key. */
  static readonly NO_RESULTS_TOAST_DELAY_MS = 800;
  private noResultsTimer_: ReturnType<typeof setTimeout> | null = null;
  /** The last query a miss was reported for; typing more characters after it does not report again. */
  private lastMissToasted_ = '';

  private cancelNoResultsToast_(): void {
    if (this.noResultsTimer_ !== null) {
      clearTimeout(this.noResultsTimer_);
      this.noResultsTimer_ = null;
    }
  }

  private scheduleNoResultsToast_(query: string, key: string, uiManager: { toast: (msg: string, type: ToastMsgType, isLong?: boolean) => void }): void {
    this.cancelNoResultsToast_();
    if (this.lastMissToasted_ !== '' && query.startsWith(this.lastMissToasted_)) {
      return;
    }
    this.noResultsTimer_ = setTimeout(() => {
      this.noResultsTimer_ = null;
      this.lastMissToasted_ = query;
      uiManager.toast(t7e(key as TranslationKey), ToastMsgType.serious, false);
    }, SearchManager.NO_RESULTS_TOAST_DELAY_MS);
  }

  /** True when a sensor name contains the query but ground sensors are hidden from search by the Filter menu or Search Settings. */
  private static sensorMatchHidden_(query: string, catalogManager: CatalogManager): boolean {
    const hidden = (settingsManager.filter as Record<string, boolean | undefined> | undefined)?.groundSensors === false || settingsManager.searchableTypes?.sensor === false;

    if (!hidden) {
      return false;
    }
    const terms = query
      .toUpperCase()
      .split(',')
      .map((term) => term.trim())
      .filter((term) => term.length > 0);

    return catalogManager.objectCache.some((obj) => obj?.isSensor() && terms.some((term) => obj.name.toUpperCase().includes(term)));
  }

  /** Result types whose match landed on the object's name, so the name should be highlighted. */
  /** A docked vehicle keeps its own row; the note says which station it is folded into (#463). */
  private static dockedNoteHtml_(id: number, searchType: SearchResultType): string {
    const hostLabel = getDockedHostLabel(id);

    if (!hostLabel || searchType === SearchResultType.MODULE) {
      return '';
    }

    return ` <span class="search-partial-badge search-module-note">${t7e('searchManager.dockedTo').replace('{host}', escapeHtml(hostLabel))}</span>`;
  }

  /** Escapes a catalog string and wraps the matched slice in a highlight span. Slices are taken before escaping so entities stay whole. */
  private static highlightHtml_(text: string, strIndex: number, patlen: number): string {
    const pre = text.substring(0, strIndex);
    const match = text.substring(strIndex, strIndex + patlen);
    const post = text.substring(strIndex + patlen);

    return `${escapeHtml(pre)}<span class="search-hilight">${escapeHtml(match)}</span>${escapeHtml(post)}`;
  }

  private static isNameHighlightType_(searchType: SearchResultType): boolean {
    return NAME_HIGHLIGHT_TYPES_.has(searchType);
  }

  /**
   * Count line at the top of the results list: "N results", or "Showing N of M
   * results" when the search limit cut the list.
   */
  private static resultCountHtml_(shown: number, totalFound?: number): string {
    let text: string;

    if (typeof totalFound === 'number' && totalFound > shown) {
      text = t7e('searchManager.resultCountLimited' as TranslationKey)
        .replace('{shown}', shown.toString())
        .replace('{total}', totalFound.toString());
    } else if (shown === 1) {
      text = t7e('searchManager.resultCountOne' as TranslationKey);
    } else {
      text = t7e('searchManager.resultCount' as TranslationKey).replace('{count}', shown.toString());
    }

    return `<div class="search-result-limit search-result-count">${text}</div>`;
  }

  /** Plugin entries matched and the catalog did not (or was not asked): list them without highlighting any object. */
  private showEntriesOnly_(entries: readonly MatchedSearchEntry[]): void {
    ServiceLocator.getGroupsManager().clearSelect();
    this.lastResultGroup_ = null;
    settingsManager.lastSearchResults = [];
    this.lastMissToasted_ = '';

    SearchManager.setRows_(this.entryRowsHtml_(entries));
    this.showResultsList_();

    const colorSchemeManagerInstance = ServiceLocator.getColorSchemeManager();

    colorSchemeManagerInstance.isUseGroupColorScheme = false;
    colorSchemeManagerInstance.calculateColorBuffers(true);
  }

  /** Every row builder escapes its own text. */
  private static setRows_(rowsHtml: string): void {
    const resultsBox = getEl('search-results', true);

    if (resultsBox) {
      resultsBox.innerHTML = rowsHtml;
      resultsBox.scrollTop = 0;
    }
    // The highlighted row went away with the old rows.
    getEl('search', true)?.removeAttribute('aria-activedescendant');
  }

  private entryRowsHtml_(entries: readonly MatchedSearchEntry[]): string {
    this.shownEntries_.clear();

    return entries
      .map((matched) => {
        const { key, entry, labelIndex, match } = matched;
        const alias = labelIndex < 0 || match === SearchEntryMatch.EXACT;
        const patlen = alias ? 0 : (getEl('search', true) as HTMLInputElement | null)?.value.trim().length;

        this.shownEntries_.set(key, matched);

        return (
          `<div class="search-result" role="option" aria-selected="false" data-entry-key="${escapeHtml(key)}">` +
          `<span class="search-type-badge">${escapeHtml(entry.badge)}</span>` +
          `<div class="truncate-search">${SearchManager.highlightHtml_(entry.label, Math.max(labelIndex, 0), patlen ?? 0)}</div>` +
          `<div class="search-result-scc">${escapeHtml(entry.detail ?? '')}</div></div>`
        );
      })
      .join('');
  }

  fillResultBox(results: SearchResult[], catalogManagerInstance: CatalogManager, totalFound?: number, entries: readonly MatchedSearchEntry[] = []) {
    const colorSchemeManagerInstance = ServiceLocator.getColorSchemeManager();
    const dotsManagerInstance = ServiceLocator.getDotsManager();

    const satData = catalogManagerInstance.objectCache;

    let htmlStr = this.entryRowsHtml_(entries) + SearchManager.resultCountHtml_(results.length, totalFound);
    let decayedRows = '';

    // Keep the original ranking within each group, but reserve scarce phone space for tappable rows first.
    for (const result of results) {
      const obj = <Satellite | OemSatellite | MissileObject>satData[result.id];
      const isDecayed = SearchManager.isDecayed_(obj, dotsManagerInstance);
      const row = SearchManager.resultRowHtml_(result, obj, isDecayed);

      if (settingsManager.isMobileModeEnabled && isDecayed) {
        decayedRows += row;
      } else {
        htmlStr += row;
      }
    }

    SearchManager.setRows_(htmlStr + decayedRows);
    this.showResultsList_();

    colorSchemeManagerInstance.isUseGroupColorScheme = true;
    colorSchemeManagerInstance.calculateColorBuffers(true);
  }

  /** Keeps the info box positioned, slides the list in once, and folds the phone drawer away. */
  private showResultsList_() {
    getSatInfoBoxHost()?.repositionForSearchResults();

    if (!settingsManager.isEmbedMode && !this.isResultsOpen) {
      const searchResultsEl = getEl('search-results', true);

      if (searchResultsEl) {
        slideInDown(searchResultsEl, 200);
        this.isResultsOpen = true;
      }
    }

    // On phones the expanded drawer sits over the results list and swallows taps (#216); the search box is
    // outside the drawer, so folding it away keeps the typed query and exposes the rows.
    if (settingsManager.isMobileModeEnabled) {
      ServiceLocator.getUiManager()?.pluginDrawer?.close();
    }
  }

  private static isDecayed_(obj: Satellite | OemSatellite | MissileObject, dotsManagerInstance: ReturnType<typeof ServiceLocator.getDotsManager>): boolean {
    const pos = dotsManagerInstance.positionData ? dotsManagerInstance.getCurrentPosition(Number(obj.id)) : null;

    // OEM objects are placed on the main thread; a (0, 0, 0) slot between a cruncher message and the next frame is not a decay.
    return !isNeverDecayed(obj) && pos?.x === 0 && pos?.y === 0 && pos?.z === 0;
  }

  /** One result row: type badge, name column and the right-hand column. */
  private static resultRowHtml_(result: SearchResult, obj: Satellite | OemSatellite | MissileObject, isDecayed: boolean): string {
    const decayedClass = isDecayed ? ' search-result-decayed' : '';
    let html = '';

    html += `<div class="search-result${decayedClass}" role="option" aria-selected="false"${isDecayed ? ' aria-disabled="true"' : ''} data-obj-id="${obj.id}">`;
    html += `<span class="search-type-badge">${searchTypeBadgeLabel(result.searchType)}</span>`;
    // A module row carries a note that has to be readable in full, so it wraps instead of truncating.
    html += result.searchType === SearchResultType.MODULE || isDocked(obj.id) ? '<div class="truncate-search search-module-row">' : '<div class="truncate-search">';

    // Left half of search results. Every catalog string is escaped: names and ids can come from an external catalog (?tle=).
    html += SearchManager.leftHalfHtml_(result, obj);
    html += SearchManager.dockedNoteHtml_(obj.id, result.searchType);
    html += '</div>';
    html += '<div class="search-result-scc">';

    // Right half of search results
    html += SearchManager.rightHalfHtml_(result, obj);

    html += '</div>';
    if (isDecayed) {
      html += `<div class="search-result-decayed-badge">${t7e('searchManager.decayed' as TranslationKey)}</div>`;
    }
    html += '</div>';

    return html;
  }

  /** Name column of a result row, with the matched slice highlighted when the name (or alias) matched. */
  private static leftHalfHtml_(result: SearchResult, obj: Satellite | OemSatellite | MissileObject): string {
    if (obj.isMissile()) {
      return escapeHtml(obj.name);
    }
    if (SearchManager.isNameHighlightType_(result.searchType)) {
      // If the name matched - highlight it
      return SearchManager.highlightHtml_(obj.name, result.strIndex, result.patlen);
    }
    if (obj.isSatellite() && result.searchType === SearchResultType.ALT_NAME) {
      // If the alternate name matched - highlight it
      return SearchManager.highlightHtml_((obj as Satellite).altName, result.strIndex, result.patlen);
    }
    if (result.searchType === SearchResultType.ALIAS) {
      return SearchManager.aliasNameHtml_(result, obj);
    }
    if (result.searchType === SearchResultType.MODULE) {
      return SearchManager.moduleNameHtml_(result, obj);
    }

    // If not, just write the name
    return escapeHtml(obj.name);
  }

  private static aliasNameHtml_(result: SearchResult, obj: Satellite | OemSatellite | MissileObject): string {
    const alias = getSearchAlias(obj.id) ?? '';

    // An alias matched: show the name, then the alias with the match highlighted
    return `${escapeHtml(obj.name)} (${SearchManager.highlightHtml_(alias, result.strIndex, result.patlen)})`;
  }

  private static moduleNameHtml_(result: SearchResult, obj: Satellite | OemSatellite | MissileObject): string {
    // A merged station module matched: show the host row with a hint that the module is part of it
    const hostLabel = getHostLabel(String((obj as Satellite).sccNum));
    const hint = t7e('searchManager.moduleOf' as TranslationKey)
      .replace('{module}', escapeHtml(`${result.moduleName ?? ''} ${result.moduleScc ?? ''}`.trim()))
      .replace('{host}', escapeHtml(hostLabel));

    return `${escapeHtml(obj.name)} <span class="search-partial-badge search-module-note">${hint}</span>`;
  }

  /** Right-hand column of a result row: the field that matched, or the type label. */
  private static rightHalfHtml_(result: SearchResult, obj: Satellite | OemSatellite | MissileObject): string {
    switch (result.searchType) {
      case SearchResultType.NORAD_ID:
      case SearchResultType.NORAD_ID_A5:
      case SearchResultType.INTLDES:
      case SearchResultType.BUS:
      case SearchResultType.LAUNCH_VEHICLE:
        return SearchManager.matchedFieldHtml_(result, obj as Satellite);
      default:
        return SearchManager.typeLabelHtml_(result.searchType, obj);
    }
  }

  /** The text the search matched against for the id, designator, bus and launch-vehicle result types. */
  private static matchedFieldText_(searchType: SearchResultType, sat: Satellite): string {
    switch (searchType) {
      case SearchResultType.NORAD_ID_A5:
        // strIndex/patlen refer to sccNum5, so render the alpha-5 form the user typed
        return sat.sccNum5 ?? sat.sccNum;
      case SearchResultType.INTLDES:
        // If the international designator matched (synthetic JSC Vimpel objects have none)
        return sat.intlDes ?? '';
      case SearchResultType.BUS:
        return sat.bus;
      case SearchResultType.LAUNCH_VEHICLE:
        return sat.launchVehicle;
      default:
        // If the object number matched
        return sat.sccNum;
    }
  }

  private static matchedFieldHtml_(result: SearchResult, sat: Satellite): string {
    const text = SearchManager.matchedFieldText_(result.searchType, sat);

    result.strIndex = result.strIndex || 0;
    result.patlen = result.patlen || 5;

    let html = SearchManager.highlightHtml_(text, result.strIndex, result.patlen);

    if ((result.searchType === SearchResultType.NORAD_ID || result.searchType === SearchResultType.NORAD_ID_A5) && result.partial) {
      html += `<span class="search-partial-badge">${t7e('searchManager.partialMatch' as TranslationKey)}</span>`;
    }

    return html;
  }

  private static typeLabelHtml_(searchType: SearchResultType, obj: Satellite | OemSatellite | MissileObject): string {
    switch (searchType) {
      case SearchResultType.MISSILE:
        return escapeHtml((obj as MissileObject).desc);
      case SearchResultType.STAR:
        return t7e('searchManager.typeStar' as TranslationKey);
      case SearchResultType.SENSOR:
        return escapeHtml((obj as unknown as DetailedSensor).country ?? t7e('searchManager.typeSensor' as TranslationKey));
      case SearchResultType.LAUNCH_SITE:
        return escapeHtml((obj as unknown as LaunchSite).country ?? t7e('searchManager.typeLaunchSite' as TranslationKey));
      case SearchResultType.PLANET:
        return t7e('searchManager.typePlanet' as TranslationKey);
      default:
        return SearchManager.defaultRightHtml_(obj);
    }
  }

  private static defaultRightHtml_(obj: Satellite | OemSatellite | MissileObject): string {
    if (obj instanceof MissileObject) {
      return escapeHtml(obj.desc);
    }
    if (obj instanceof Star) {
      return t7e('searchManager.typeStar' as TranslationKey);
    }
    if (obj instanceof OemSatellite) {
      // A NORAD id (mission catalog or OEM comment) is shown like any catalog row; otherwise the OEM OBJECT_ID.
      return escapeHtml((obj as OemSatellite).sccNum || ((obj as OemSatellite).OemDataBlocks[0]?.metadata.OBJECT_ID ?? ''));
    }

    return escapeHtml((obj as Satellite).sccNum);
  }

  toggleSearch() {
    if (!this.isSearchOpen) {
      this.openSearch();
    } else {
      this.closeSearch();
    }
  }

  closeSearch(isForce = false) {
    // On mobile the search bar is always visible — never close it
    if (settingsManager.isMobileModeEnabled) {
      return;
    }

    if (!this.isSearchOpen && !isForce) {
      return;
    }

    this.isSearchOpen = false;
    // A miss still waiting to be reported is moot once the search is closed.
    this.cancelNoResultsToast_();
    getEl('search-holder')?.classList.remove('search-slide-down');
    getEl('search-holder')?.classList.add('search-slide-up');
    ServiceLocator.getUiManager().hideSideMenus();
    this.hideResults();

    const searchDom = <HTMLInputElement>getEl('search');

    if (searchDom) {
      searchDom.value = '';
    }

    // Tell listeners (URL bar, constellation restore) the search is gone.
    EventBus.getInstance().emit(EventBusEvent.searchUpdated, '', 0, settingsManager.searchLimit);
  }

  openSearch(isForce = false) {
    if (this.isSearchOpen && !isForce) {
      return;
    }

    this.isSearchOpen = true;
    getEl('search-holder')?.classList.remove('search-slide-up');
    getEl('search-holder')?.classList.add('search-slide-down');

    const searchDom = <HTMLInputElement>getEl('search');

    if (searchDom) {
      const curSearch = searchDom.value;

      if (curSearch.length >= settingsManager.minimumSearchCharacters) {
        this.doSearch(curSearch);
      }
    }
  }
}
