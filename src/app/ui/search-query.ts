import { type Disposable, toDisposable } from '@app/engine/core/disposable';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { SearchableFields } from '@app/settings/core-settings';
import { settingsManager } from '@app/settings/settings';
import { BaseObject, Satellite, SpaceObjectType } from '@ootk/src/main';
import { getModulesOfHost, getStationModule, isHostOfModule, StationModule } from '../../engine/data/station-modules';
import { MissileObject } from '../../engine/objects/MissileObject';
import { OemSatellite } from '../objects/oem-satellite';
import { SearchResult, SearchResultType } from './search-manager';

/**
 * The zero-padded canonical NORAD key used for numeric matching. sccNum6 is
 * null for extended (7+ digit) IDs, so fall back to the canonical sccNum, then
 * pad to the 6-digit width. Padding makes a leading-zero query width-specific:
 * "070000" matches only 70000, while a shorter "70000" still substring-matches
 * both 70000 and 270000.
 */
function paddedSccKey(sat: Satellite): string {
  return (sat.sccNum6 ?? sat.sccNum ?? '').padStart(6, '0');
}

/**
 * True when a purely numeric query matches the NORAD id only as a substring
 * ("70000" against 270000), so the row can be tagged apart from the exact hit.
 */
function isPartialNoradMatch(sat: Satellite, term: string): boolean {
  return /^\d+$/u.test(term) && paddedSccKey(sat) !== term.padStart(6, '0');
}

/**
 * Highlight offsets for a numeric NORAD match, computed against the display
 * sccNum (which carries no leading zeros). The query is aligned by its
 * zero-stripped form so a leading zero the user typed for disambiguation is
 * not counted into the highlighted span.
 */
function noradHighlight(sat: Satellite, term: string): { strIndex: number; patlen: number } {
  const display = sat.sccNum ?? '';
  const stripped = term.replace(/^0+/u, '') || term;
  const idx = display.indexOf(stripped);

  return idx < 0 ? { strIndex: 0, patlen: 0 } : { strIndex: idx, patlen: stripped.length };
}

/** The merged station module of this object whose name contains the (upper-case) query, if any. */
export function findModuleByName(sat: Satellite, term: string): StationModule | undefined {
  const modules = getModulesOfHost(sat.sccNum);

  if (modules.length === 0 || term.length === 0) {
    return undefined;
  }

  return modules.find((m) => m.name.toUpperCase().includes(term.toUpperCase()));
}

/** Supplies user-assigned aliases (object id to alias text); registered by a plugin such as the watchlist. */
export type SearchAliasSource = () => ReadonlyMap<number, string>;

let aliasSource_: SearchAliasSource | null = null;

/** Register (or clear with null) the alias source consulted by the regular text search. */
export function registerSearchAliasSource(source: SearchAliasSource | null): Disposable {
  aliasSource_ = source;

  // Clears the slot only while it still holds this source.
  return toDisposable(() => {
    if (aliasSource_ === source) {
      aliasSource_ = null;
    }
  });
}

/** What an entry's `onSelect` may return: nothing, or a text to show the user (why it could not go there, for example). */
export type SearchEntryMessage = string | null | undefined | void;

/** One entry a plugin adds to the search box. */
export interface SearchEntry {
  /** Unique within its source. */
  readonly id: string;
  /** The name people type and see. */
  readonly label: string;
  /** Short kind shown in the badge, already translated ("Moon", "Story"). */
  readonly badge: string;
  /** Text at the right-hand side of the row. */
  readonly detail?: string;
  /** Other names that find the entry. They are matched after the label. */
  readonly aliases?: readonly string[];
  /** Runs when the user picks the entry. A returned text is shown as a message. */
  onSelect(): SearchEntryMessage | Promise<SearchEntryMessage>;
}

/** Called on each search, so it can return live data. */
export type SearchEntrySource = () => readonly SearchEntry[];

/** How well a name fits the typed text; lower is better. */
export enum SearchEntryMatch {
  EXACT,
  START,
  WORD_START,
  INSIDE,
}

/** An entry that fits the typed text. */
export interface MatchedSearchEntry {
  /** Unique across sources and stable while the source is registered. */
  readonly key: string;
  readonly entry: SearchEntry;
  readonly match: SearchEntryMatch;
  /** Where the match starts in the label, or -1 when an alias matched. */
  readonly labelIndex: number;
}

/** Sources added through the plugin API (`addSearchAliasSource`); each stays until its handle is disposed. */
const addedSources_: SearchAliasSource[] = [];

/**
 * Add an alias source next to the registered slot. Sources do not replace each other; the most recently added one
 * wins when two give an alias for the same id. Dispose the handle to remove it.
 */
export function addSearchAliasSource(source: SearchAliasSource): Disposable {
  addedSources_.push(source);

  return toDisposable(() => {
    const index = addedSources_.lastIndexOf(source);

    if (index >= 0) {
      addedSources_.splice(index, 1);
    }
  });
}

/** Every alias source merged into one map (slot wins over added sources, later added over earlier), or null. */
function collectAliases_(): ReadonlyMap<number, string> | null {
  if (addedSources_.length === 0) {
    return aliasSource_?.() ?? null;
  }
  const merged = new Map<number, string>();

  for (const source of addedSources_) {
    for (const [id, alias] of source()) {
      merged.set(id, alias);
    }
  }
  for (const [id, alias] of aliasSource_?.() ?? []) {
    merged.set(id, alias);
  }

  return merged;
}

/** The alias for an object id, or undefined when none is registered. */
export function getSearchAlias(id: number): string | undefined {
  const alias = aliasSource_?.().get(id);

  if (alias !== undefined) {
    return alias;
  }
  for (let i = addedSources_.length - 1; i >= 0; i--) {
    const added = addedSources_[i]().get(id);

    if (added !== undefined) {
      return added;
    }
  }

  return undefined;
}

/** Rank of a result that does not earn a boost. */
const SEARCH_RANK_OTHER = 3;

/**
 * Common names that people type instead of the catalog name, mapped to the NORAD id they mean.
 * Kept short on purpose: only objects whose catalog name hides the common one.
 */
const COMMON_NAME_NORAD: Readonly<Record<string, string>> = {
  ISS: '25544',
  'INTERNATIONAL SPACE STATION': '25544',
  HUBBLE: '20580',
  TIANGONG: '48274',
};

/**
 * Ranking rule for the text search (lower sorts first):
 * 0 = the query is a common name for this object (ISS -> 25544),
 * 1 = the query equals the object's name or alt name exactly,
 * 2 = the name starts with the query as a whole word ("ISS (ZARYA)" for "ISS"),
 * 3 = any other substring match, kept in catalog order.
 */
export function getSearchRank(obj: BaseObject, query: string): number {
  const q = query.trim().toUpperCase();

  if (isCommonNameMatch_(obj, q)) {
    return 0;
  }

  const name = upperOrEmpty_(obj.name);
  const altName = upperOrEmpty_((obj as Satellite).altName);

  if (name === q || altName === q) {
    return 1;
  }
  if (name.startsWith(`${q} `) || name.startsWith(`${q}(`)) {
    return 2;
  }

  return SEARCH_RANK_OTHER;
}

/** True when the query is a common name (ISS, Hubble...) that maps to this object's NORAD id. */
function isCommonNameMatch_(obj: BaseObject, q: string): boolean {
  const commonId = COMMON_NAME_NORAD[q];

  return Boolean(commonId) && (obj as Satellite).sccNum === commonId;
}

function upperOrEmpty_(value: string | undefined): string {
  return value?.toUpperCase() ?? '';
}

/**
 * Run a regular (text) search over the catalog, returning at most
 * {@link settingsManager.searchLimit} results plus the total number found.
 */
export function runRegularSearch(searchString: string, remember = true): { results: SearchResult[]; totalFound: number } {
  const state: RegularSearchState = {
    normal: [],
    boosted: [],
    totalFound: 0,
    limit: settingsManager.searchLimit,
    currentRank: SEARCH_RANK_OTHER,
    // The built-in star list and the HR star catalog both carry the bright stars, so one name can
    // reach the catalog twice. Keep one STAR row per name and term.
    seenStarNames: new Set<string>(),
    // Comma terms such as "Eglin AFB, Florida" each match the same sensor or launch site; list it once.
    seenOtherIds: new Set<number>(),
  };
  const { searchableFields } = settingsManager;

  // Split string into array using comma
  const searchList = searchString.split(/,/u);

  // Update last search with the most recent search results
  if (remember) {
    settingsManager.lastSearch = searchList;
  }

  // Initialize search results
  const satData = getSearchableObjects();
  const aliases = collectAliases_();

  searchList.forEach((searchStringIn) => {
    const len = searchStringIn.length;

    if (len === 0) {
      return;
    } // Skip empty strings

    for (const obj of satData) {
      matchRegularObject_(state, obj, searchStringIn, len, searchableFields, aliases);
    }
  });

  // Stable sort: best rank first, catalog order inside a rank.
  state.boosted.sort((a, b) => a.rank - b.rank);
  const results = [...state.boosted.map((b) => b.result), ...state.normal].slice(0, state.limit);

  return { results, totalFound: state.totalFound };
}

/** Mutable bookkeeping shared by the pieces of {@link runRegularSearch}. */
interface RegularSearchState {
  normal: SearchResult[];
  boosted: { rank: number; result: SearchResult }[];
  totalFound: number;
  limit: number;
  currentRank: number;
  seenStarNames: Set<string>;
  seenOtherIds: Set<number>;
}

function addRegularResult_(state: RegularSearchState, result: SearchResult): void {
  state.totalFound++;
  if (state.currentRank < SEARCH_RANK_OTHER) {
    state.boosted.push({ rank: state.currentRank, result });
  } else if (state.normal.length < state.limit) {
    state.normal.push(result);
  }
}

/** Match one catalog object against one search term, recording hits in `state`. */
function matchRegularObject_(
  state: RegularSearchState,
  obj: BaseObject,
  searchStringIn: string,
  len: number,
  searchableFields: SearchableFields,
  aliases: ReadonlyMap<number, string> | null
): void {
  // Vimpel (analyst) objects can slow searches considerably, so they are opt-in.
  if (!settingsManager.isShowVimpelInSearch && obj.name.includes('Vimpel')) {
    return;
  }

  if (obj.isSatellite() || obj.isMissile()) {
    matchSatelliteRow_(state, obj, searchStringIn, len, searchableFields, aliases);
  } else {
    matchOtherRow_(state, obj, searchStringIn, len);
  }
}

function matchSatelliteRow_(
  state: RegularSearchState,
  obj: BaseObject,
  searchStringIn: string,
  len: number,
  searchableFields: SearchableFields,
  aliases: ReadonlyMap<number, string> | null
): void {
  const addResult_ = (result: SearchResult) => addRegularResult_(state, result);
  const alias = aliases?.get(obj.id);
  const before = state.totalFound;

  state.currentRank = getSearchRank(obj, searchStringIn);

  matchSatelliteOrMissile(obj as Satellite & MissileObject, searchStringIn, len, searchableFields, addResult_);
  // A common name ("INTERNATIONAL SPACE STATION") never appears in the catalog name, so add the row it maps to.
  if (state.totalFound === before && state.currentRank === 0) {
    addResult_({ strIndex: 0, searchType: SearchResultType.OBJECT_NAME, patlen: 0, id: obj.id });
  }
  // An attached module (Unity, Zvezda...) is merged into its host: typing its name finds the host row.
  if (state.totalFound === before) {
    const module = findModuleByName(obj as Satellite, searchStringIn);

    if (module) {
      addResult_({ strIndex: 0, searchType: SearchResultType.MODULE, patlen: len, id: obj.id, moduleName: module.name, moduleScc: module.sccNum });
    }
  }
  // Name, alt name and the other fields win; an alias hit only fills in when none matched.
  if (alias && state.totalFound === before && alias.toUpperCase().includes(searchStringIn)) {
    addResult_({ strIndex: alias.toUpperCase().indexOf(searchStringIn), searchType: SearchResultType.ALIAS, patlen: len, id: obj.id });
  }
}

function isSeenOtherRow_(state: RegularSearchState, obj: BaseObject, starKey: string | null): boolean {
  if (starKey !== null && state.seenStarNames.has(starKey)) {
    return true;
  }

  return !obj.isStar() && state.seenOtherIds.has(obj.id);
}

function matchOtherRow_(state: RegularSearchState, obj: BaseObject, searchStringIn: string, len: number): void {
  state.currentRank = SEARCH_RANK_OTHER;
  const starKey = obj.isStar() ? `${searchStringIn}|${obj.name.trim().toUpperCase()}` : null;

  if (isSeenOtherRow_(state, obj, starKey)) {
    return;
  }
  const beforeOther = state.totalFound;

  matchOtherObject(obj, searchStringIn, len, (result) => addRegularResult_(state, result));
  if (!obj.isStar() && state.totalFound !== beforeOther) {
    state.seenOtherIds.add(obj.id);
  }
  if (starKey !== null && state.totalFound !== beforeOther) {
    state.seenStarNames.add(starKey);
  }
}

/**
 * Match a satellite or missile against a single search token, emitting at most
 * one result (the first field that matches, in priority order).
 */
function matchSatelliteOrMissile(
  sat: Satellite & MissileObject,
  searchStringIn: string,
  len: number,
  searchableFields: SearchableFields,
  addResult_: (result: SearchResult) => void
): void {
  if (
    matchName_(sat, searchStringIn, len, searchableFields, addResult_) ||
    matchAltName_(sat, searchStringIn, len, searchableFields, addResult_) ||
    matchBus_(sat, searchStringIn, len, searchableFields, addResult_)
  ) {
    return;
  }

  // Missiles only carry a name and a description; the satellite-only fields below never apply.
  if (sat.isMissile()) {
    matchMissileDesc_(sat, searchStringIn, len, addResult_);

    return;
  }

  if (
    matchNoradId_(sat, searchStringIn, searchableFields, addResult_) ||
    matchAlpha5_(sat, searchStringIn, len, searchableFields, addResult_) ||
    matchIntlDes_(sat, searchStringIn, len, searchableFields, addResult_)
  ) {
    return;
  }

  matchLaunchVehicle_(sat, searchStringIn, len, searchableFields, addResult_);
}

type AddSearchResult_ = (result: SearchResult) => void;

/** Each matcher below returns true when it produced a result (or deliberately ended the match). */
function matchName_(sat: Satellite & MissileObject, searchStringIn: string, len: number, searchableFields: SearchableFields, addResult_: AddSearchResult_): boolean {
  if (searchableFields.name && sat.name.toUpperCase().includes(searchStringIn)) {
    addResult_({ strIndex: sat.name.toUpperCase().indexOf(searchStringIn), searchType: SearchResultType.OBJECT_NAME, patlen: len, id: sat.id });

    return true;
  }

  return false;
}

function matchAltName_(sat: Satellite & MissileObject, searchStringIn: string, len: number, searchableFields: SearchableFields, addResult_: AddSearchResult_): boolean {
  if (searchableFields.altName && sat.altName?.toUpperCase().includes(searchStringIn)) {
    addResult_({ strIndex: sat.altName.toUpperCase().indexOf(searchStringIn), searchType: SearchResultType.ALT_NAME, patlen: len, id: sat.id });

    return true;
  }

  return false;
}

function matchBus_(sat: Satellite & MissileObject, searchStringIn: string, len: number, searchableFields: SearchableFields, addResult_: AddSearchResult_): boolean {
  if (searchableFields.bus && sat.bus?.toUpperCase().includes(searchStringIn)) {
    addResult_({ strIndex: sat.bus.toUpperCase().indexOf(searchStringIn), searchType: SearchResultType.BUS, patlen: len, id: sat.id });

    return true;
  }

  return false;
}

function matchMissileDesc_(sat: Satellite & MissileObject, searchStringIn: string, len: number, addResult_: AddSearchResult_): void {
  if (sat.desc?.toUpperCase().includes(searchStringIn)) {
    addResult_({ strIndex: sat.desc.toUpperCase().indexOf(searchStringIn), searchType: SearchResultType.MISSILE, patlen: len, id: sat.id });
  }
}

function matchNoradId_(sat: Satellite & MissileObject, searchStringIn: string, searchableFields: SearchableFields, addResult_: AddSearchResult_): boolean {
  if (searchableFields.noradId) {
    const rawKey = sat.sccNum6 ?? sat.sccNum;

    if (rawKey && paddedSccKey(sat).includes(searchStringIn)) {
      // Ignore Notional Satellites unless all 6 characters are entered
      if (sat.name.includes(' Notional)') && searchStringIn.length < 6) {
        return true;
      }

      const { strIndex, patlen } = noradHighlight(sat, searchStringIn);

      addResult_({ strIndex, searchType: SearchResultType.NORAD_ID, patlen, id: sat.id, partial: isPartialNoradMatch(sat, searchStringIn) });

      return true;
    }
  }

  return false;
}

/*
 * Alpha-5 designation ("A0000" = 100000, "T0001" = 270001). sccNum is always
 * the numeric form, so a letter-bearing NORAD query can only match here. No
 * Notional guard is needed: notional IDs (400000+) exceed alpha-5 capacity,
 * leaving sccNum5 null.
 */
function matchAlpha5_(sat: Satellite & MissileObject, searchStringIn: string, len: number, searchableFields: SearchableFields, addResult_: AddSearchResult_): boolean {
  if (searchableFields.noradId && sat.sccNum5?.includes(searchStringIn)) {
    addResult_({
      strIndex: sat.sccNum5.indexOf(searchStringIn),
      searchType: SearchResultType.NORAD_ID_A5,
      patlen: len,
      id: sat.id,
      partial: sat.sccNum5 !== searchStringIn && paddedSccKey(sat) !== searchStringIn.padStart(6, '0'),
    });

    return true;
  }

  return false;
}

function matchIntlDes_(sat: Satellite & MissileObject, searchStringIn: string, len: number, searchableFields: SearchableFields, addResult_: AddSearchResult_): boolean {
  if (searchableFields.intlDes && sat.intlDes?.includes(searchStringIn)) {
    // Ignore Notional Satellites
    if (sat.name.includes(' Notional)')) {
      return true;
    }

    addResult_({ strIndex: sat.intlDes.indexOf(searchStringIn), searchType: SearchResultType.INTLDES, patlen: len, id: sat.id });

    return true;
  }

  return false;
}

function matchLaunchVehicle_(sat: Satellite & MissileObject, searchStringIn: string, len: number, searchableFields: SearchableFields, addResult_: AddSearchResult_): void {
  if (searchableFields.launchVehicle && sat.launchVehicle?.toUpperCase().includes(searchStringIn)) {
    addResult_({ strIndex: sat.launchVehicle.toUpperCase().indexOf(searchStringIn), searchType: SearchResultType.LAUNCH_VEHICLE, patlen: len, id: sat.id });
  }
}

/**
 * Match a non-satellite/missile object (star, sensor, launch site, planet) by
 * name. These types are gated by {@link settingsManager.searchableTypes} and
 * already filtered upstream, so a match here just needs the right result type.
 */
function matchOtherObject(obj: BaseObject, searchStringIn: string, len: number, addResult_: (result: SearchResult) => void): void {
  const searchType = otherObjectSearchType(obj);

  if (searchType === null) {
    return;
  }

  const upperName = obj.name.toUpperCase();

  if (upperName.includes(searchStringIn)) {
    addResult_({ strIndex: upperName.indexOf(searchStringIn), searchType, patlen: len, id: obj.id });
  }
}

/** Map a non-satellite/missile object to its search-result type, or null if not searchable. */
function otherObjectSearchType(obj: BaseObject): SearchResultType | null {
  if (obj.isStar()) {
    return SearchResultType.STAR;
  }
  if (obj.isSensor()) {
    return SearchResultType.SENSOR;
  }
  if (obj.type === SpaceObjectType.LAUNCH_SITE) {
    return SearchResultType.LAUNCH_SITE;
  }
  if (isCelestialBody(obj)) {
    return SearchResultType.PLANET;
  }

  return null;
}

/** True for actual celestial bodies (planets/moons), excluding placeholder Planet slots (UNKNOWN type). */
function isCelestialBody(obj: BaseObject): boolean {
  return (
    obj.type === SpaceObjectType.TERRESTRIAL_PLANET ||
    obj.type === SpaceObjectType.GAS_GIANT ||
    obj.type === SpaceObjectType.ICE_GIANT ||
    obj.type === SpaceObjectType.DWARF_PLANET ||
    obj.type === SpaceObjectType.ASTEROID ||
    obj.type === SpaceObjectType.MOON
  );
}

/** True when the object's kind is enabled in the searchable-type toggles. */
function isSearchableType(obj: BaseObject): boolean {
  const { searchableTypes } = settingsManager;

  if (obj.isSatellite()) {
    return searchableTypes.satellite;
  }
  if (obj.isMissile()) {
    return searchableTypes.missile;
  }
  if (obj.isStar()) {
    return searchableTypes.star;
  }
  if (obj.isSensor()) {
    return searchableTypes.sensor;
  }
  if (obj.type === SpaceObjectType.LAUNCH_SITE) {
    return searchableTypes.launchSite;
  }
  if (isCelestialBody(obj)) {
    return searchableTypes.planet;
  }

  return false;
}

// Reuse the collation rules across the tens of thousands of comparisons in a catalog search.
const noradOrder = new Intl.Collator('en', { numeric: true });

/** Run the fast numeric (NORAD-only) search path. */
export function runNumOnlySearch(searchString: string, remember = true): { results: SearchResult[]; totalFound: number } {
  const state: NumSearchState = { results: [], totalFound: 0, limit: settingsManager.searchLimit, seenIds: new Set<number>() };

  // Split string into array using comma
  let searchList = searchString.split(/,/u).filter((str) => str.length > 0);
  // Sort the numbers so that the lowest numbers are searched first

  searchList = searchList.sort((a, b) => Number.parseInt(a) - Number.parseInt(b));

  // Update last search with the most recent search results
  if (remember) {
    settingsManager.lastSearch = searchList;
  }

  // Skip sats with no catalog number (briefly possible after a reload).
  const satData = (getSearchableObjects(true) as Satellite[])
    .filter((sat) => Boolean(sat.sccNum6 ?? sat.sccNum))
    .sort((a, b) => noradOrder.compare(a.sccNum6 ?? a.sccNum ?? '', b.sccNum6 ?? b.sccNum ?? ''));

  // Zero-padded 6-digit key -> sats, so each term resolves to its exact object
  // without a catalog scan. Matching on the padded key keeps a leading-zero
  // query width-specific ("070000" -> only 70000, not 270000).
  const satsByKey = indexSatsByPaddedKey_(satData);

  /*
   * A comma list is a list of catalog numbers, so each term only resolves to
   * its exact object. A lone term is someone typing, so it also collects
   * substring hits ("70000" -> 70000 and 270000).
   */
  const isSingleTerm = searchList.length === 1;

  for (const term of searchList) {
    searchNumTerm_(state, term, satsByKey, satData, isSingleTerm);
  }

  return { results: state.results, totalFound: state.totalFound };
}

/** Mutable bookkeeping shared by the pieces of {@link runNumOnlySearch}. */
interface NumSearchState {
  results: SearchResult[];
  totalFound: number;
  limit: number;
  seenIds: Set<number>;
}

function indexSatsByPaddedKey_(satData: Satellite[]): Map<string, Satellite[]> {
  const satsByKey = new Map<string, Satellite[]>();

  for (const sat of satData) {
    const key = paddedSccKey(sat);
    const bucket = satsByKey.get(key);

    if (bucket) {
      bucket.push(sat);
    } else {
      satsByKey.set(key, [sat]);
    }
  }

  return satsByKey;
}

function addNumResult_(state: NumSearchState, sat: Satellite, term: string): void {
  // Ignore Notional Satellites unless all 6 characters are entered
  if (sat.type === SpaceObjectType.NOTIONAL && term.length < 6) {
    return;
  }
  if (state.seenIds.has(sat.id)) {
    return;
  }
  state.seenIds.add(sat.id);
  state.totalFound++;
  if (state.results.length < state.limit) {
    const { strIndex, patlen } = noradHighlight(sat, term);

    state.results.push({
      strIndex,
      patlen,
      id: sat.id,
      searchType: SearchResultType.NORAD_ID,
      partial: isPartialNoradMatch(sat, term),
    });
  }
}

function searchNumTerm_(state: NumSearchState, term: string, satsByKey: Map<string, Satellite[]>, satData: Satellite[], isSingleTerm: boolean): void {
  // Don't search for things until at least the minimum characters
  if (term.length < settingsManager.minimumSearchCharacters) {
    return;
  }

  const exactKey = term.padStart(6, '0');

  for (const sat of satsByKey.get(exactKey) ?? []) {
    addNumResult_(state, sat, term);
  }

  addModuleHostResults_(state, satData, exactKey);

  if (!isSingleTerm) {
    return;
  }

  for (const sat of satData) {
    const matchKey = paddedSccKey(sat);

    if (matchKey !== exactKey && matchKey.includes(term)) {
      addNumResult_(state, sat, term);
    }
  }
}

/** A merged module number ("26400") finds the host row (the ISS) with a hint that it is a module. */
function addModuleHostResults_(state: NumSearchState, satData: Satellite[], exactKey: string): void {
  // Resolve the module once per term; scanning the module table for every catalog object cost terms x objects lookups.
  const module = getStationModule(exactKey);

  if (!module) {
    return;
  }

  for (const sat of satData) {
    if (isHostOfModule(sat.sccNum, module) && !state.seenIds.has(sat.id)) {
      state.seenIds.add(sat.id);
      state.totalFound++;
      if (state.results.length < state.limit) {
        state.results.push({ strIndex: 0, patlen: 0, id: sat.id, searchType: SearchResultType.MODULE, moduleName: module.name, moduleScc: module.sccNum });
      }
    }
  }
}

/**
 * Collect the catalog objects eligible for the current search. The kind
 * allow-list is driven by {@link settingsManager.searchableTypes}; pass
 * `onlySatellites` for the numeric (NORAD-only) path, where statics and
 * missiles never apply.
 */
function getSearchableObjects(onlySatellites = false): BaseObject[] {
  const catalogManagerInstance = ServiceLocator.getCatalogManager();
  const dotsManagerInstance = ServiceLocator.getDotsManager();
  const oemNoradIds = getOemNoradIds();

  return catalogManagerInstance.objectCache.filter((obj) => isEligibleSearchObject_(obj, oemNoradIds, onlySatellites, dotsManagerInstance)).sort(compareBySccNum_);
}

function isEligibleSearchObject_(
  obj: BaseObject,
  oemNoradIds: Set<string>,
  onlySatellites: boolean,
  dotsManagerInstance: ReturnType<typeof ServiceLocator.getDotsManager>
): boolean {
  // A loaded OEM object that carries a catalog NORAD id replaces that catalog row (one row per spacecraft).
  if (isReplacedByOemObject(obj, oemNoradIds)) {
    return false;
  }

  // Type allow-list. The numeric path is satellites-only; everything else
  // respects the per-type toggles (satellites, missiles, stars, sensors,
  // launch sites, and planets). Markers and unused OEM placeholder slots
  // (UNKNOWN-type Planet instances) are never matched.
  if (!passesTypeAllowList_(obj, onlySatellites)) {
    return false;
  }

  if (!obj.active) {
    return false;
  } // Skip inactive objects (decayed missiles, fake analyst sats, etc.)

  // MIRV children ride on top of the bus during ascent and are hidden until the
  // reentry vehicles separate at apogee; keep them out of results until then. The
  // missile plugin re-runs this search at separation, so they appear in the menu
  // in step with their dots (and rewinding past separation removes them again).
  if (obj instanceof MissileObject && !obj.isVisibleNow()) {
    return false;
  }

  if (!obj.name) {
    return false;
  } // Everything has a name. If it doesn't then assume it isn't what we are searching for.

  // Objects the Filter Menu hides are not drawn or pickable, so search must not offer them either.
  if (isHiddenByFilter(obj)) {
    return false;
  }

  return !isDecayedForSearch_(obj, dotsManagerInstance);
}

function passesTypeAllowList_(obj: BaseObject, onlySatellites: boolean): boolean {
  if (onlySatellites) {
    if (!obj.isSatellite() || !settingsManager.searchableTypes.satellite) {
      return false;
    }
  } else if (!isSearchableType(obj)) {
    return false;
  }

  return true;
}

/**
 * Skip decayed satellites (position 0,0,0) if setting is disabled. Static
 * objects (stars, sensors, launch sites, planets) hold fixed positions that
 * are not in the dots position buffer, so never treat them as decayed.
 */
function isDecayedForSearch_(obj: BaseObject, dotsManagerInstance: ReturnType<typeof ServiceLocator.getDotsManager>): boolean {
  if (!obj.isStatic() && !settingsManager.isShowDecayedInSearch && dotsManagerInstance.positionData && !isNeverDecayed(obj)) {
    const pos = dotsManagerInstance.getCurrentPosition(Number(obj.id));

    if (isZeroPosition_(pos)) {
      return true;
    }
  }

  return false;
}

function isZeroPosition_(pos: { x: number; y: number; z: number } | null | undefined): boolean {
  return pos?.x === 0 && pos?.y === 0 && pos?.z === 0;
}

function compareBySccNum_(a: BaseObject, b: BaseObject): number {
  // Sort by sccNum
  if ((a as Satellite).sccNum && (b as Satellite).sccNum) {
    return Number.parseInt((a as Satellite).sccNum) - Number.parseInt((b as Satellite).sccNum);
  }

  return 0;
}

/**
 * NORAD ids carried by the loaded OEM objects (Deep Space missions, OEM Reader files with a NORAD_ID comment,
 * New Launch trajectories). Usually empty.
 */
export function getOemNoradIds(): Set<string> {
  const catalogManagerInstance = ServiceLocator.getCatalogManager();
  const ids = new Set<string>();

  for (const id of catalogManagerInstance.oemSatelliteIds ?? []) {
    const obj = catalogManagerInstance.objectCache[id];

    if (obj instanceof OemSatellite && obj.sccNum) {
      ids.add(obj.sccNum);
    }
  }

  return ids;
}

/** True for a catalog (non-OEM) object whose NORAD id is carried by a loaded OEM object, which wins in search. */
export function isReplacedByOemObject(obj: BaseObject, oemNoradIds: Set<string>): boolean {
  if (oemNoradIds.size === 0 || obj instanceof OemSatellite) {
    return false;
  }

  const sccNum = (obj as Satellite).sccNum;

  return typeof sccNum === 'string' && sccNum.length > 0 && oemNoradIds.has(sccNum);
}

/**
 * The ColorSchemeManager "is...Off" checks behind the Filter Menu, in the order the
 * color pass applies them. Each returns true when a filter hides the object.
 */
const SATELLITE_FILTER_CHECKS = [
  'isDebrisOff',
  'isJscVimpelSatOff',
  'isStarlinkSatOff',
  'isCelestrakSatOff',
  'isCelestrakSupSatOff',
  'isSatnogsSatOff',
  'isUnitedStatesOff',
  'isUnitedKingdomOff',
  'isFranceOff',
  'isGermanyOff',
  'isJapanOff',
  'isChinaOff',
  'isIndiaOff',
  'isRussiaOff',
  'isUssrOff',
  'isSouthKoreaOff',
  'isAustraliaOff',
  'isOtherCountriesOff',
  'isvLeoSatOff',
  'isXGeoSatOff',
  'isLeoSatOff',
  'isOperationalPayloadOff',
  'isNonOperationalPayloadOff',
  'isRocketBodyOff',
  'isUnknownTypeOff',
  'isNotionalSatOff',
  'isHeoSatOff',
  'isMeoSatOff',
  'isGeoSatOff',
] as const;

/**
 * True when the Filter Menu (`settingsManager.filter`) hides `obj`: a satellite matching
 * any disabled filter, a ground sensor with Ground Sensors off, or a launch site with
 * Launch Facilities off. Uses the same checks as the color pass, so search, drawing and
 * picking agree. Other kinds (stars, planets, missiles) have no filter.
 */
export function isHiddenByFilter(obj: BaseObject): boolean {
  const filter = settingsManager.filter as Record<string, boolean | undefined> | undefined;

  // Fast path: nothing is filtered (the common case), so skip the per-object checks.
  if (!filter || !Object.values(filter).includes(false)) {
    return false;
  }
  if (obj.isSensor()) {
    return filter.groundSensors === false;
  }
  if (obj.type === SpaceObjectType.LAUNCH_SITE) {
    return filter.launchFacilities === false;
  }
  if (!obj.isSatellite()) {
    return false;
  }

  const colorSchemeManager = ServiceLocator.getColorSchemeManager();

  return SATELLITE_FILTER_CHECKS.some((check) => colorSchemeManager?.[check]?.(obj) === true);
}

/**
 * OEM objects are positioned on the main thread from their ephemeris; between a position-cruncher message and
 * the next frame their slot can briefly read (0, 0, 0). That is not a decay, so never treat them as decayed.
 */
export function isNeverDecayed(obj: BaseObject): boolean {
  return obj instanceof OemSatellite;
}
