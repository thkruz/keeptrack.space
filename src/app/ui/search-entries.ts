/**
 * Search box entries that are not catalog objects: places, stories, tools and whatever else a plugin wants people to
 * find by typing its name. They are shown above the catalog results and never join the highlighted group, the result
 * count or `getSearchResultIds()`.
 *
 * Plugins hand over plain entries; the matching and the order are done here, so every plugin's entries behave the same.
 */
import { type Disposable, toDisposable } from '@app/engine/core/disposable';
import { type MatchedSearchEntry, type SearchEntry, SearchEntryMatch, type SearchEntrySource } from './search-query';

/** Most entries shown for one query; the catalog results below stay reachable. */
export const MAX_SEARCH_ENTRIES = 8;

interface RegisteredSource {
  readonly key: number;
  readonly source: SearchEntrySource;
}

const sources_: RegisteredSource[] = [];
let nextSourceKey_ = 0;

/** Add a source of entries. Sources stack; dispose the handle to remove this one. */
export function addSearchEntrySource(source: SearchEntrySource): Disposable {
  const registered: RegisteredSource = { key: nextSourceKey_++, source };

  sources_.push(registered);

  return toDisposable(() => {
    const index = sources_.indexOf(registered);

    if (index >= 0) {
      sources_.splice(index, 1);
    }
  });
}

/** Case and accents do not count, one character in stays one character out so match positions fit the original text. */
const fold_ = (text: string): string =>
  Array.from({ length: text.length }, (_, i) => {
    const folded = text[i].normalize('NFD')[0].toLowerCase();

    return folded.length === 1 ? folded : text[i];
  }).join('');

const matchName_ = (name: string, query: string): { match: SearchEntryMatch; index: number } | null => {
  const text = fold_(name);
  const first = text.indexOf(query);

  if (first < 0) {
    return null;
  }
  if (first === 0) {
    return { match: text.length === query.length ? SearchEntryMatch.EXACT : SearchEntryMatch.START, index: 0 };
  }
  for (let index = first; index >= 0; index = text.indexOf(query, index + 1)) {
    if (!/[\p{L}\p{N}]/u.test(text[index - 1])) {
      return { match: SearchEntryMatch.WORD_START, index };
    }
  }

  return { match: SearchEntryMatch.INSIDE, index: first };
};

const matchEntry_ = (entry: SearchEntry, query: string): Pick<MatchedSearchEntry, 'match' | 'labelIndex'> | null => {
  const label = matchName_(entry.label, query);
  let best = label ? { match: label.match, labelIndex: label.index } : null;

  for (const alias of entry.aliases ?? []) {
    const found = matchName_(alias, query);

    if (found && (!best || found.match < best.match)) {
      best = { match: found.match, labelIndex: label?.index ?? -1 };
    }
  }

  return best;
};

/**
 * The entries that fit the typed text, best first: exact name, start of the name, start of a word, inside a word.
 * Entries that fit equally well keep the order their source gave them.
 */
export function findSearchEntries(typed: string, onSourceError: (error: unknown) => void): MatchedSearchEntry[] {
  const query = fold_(typed.trim());

  if (query.length === 0) {
    return [];
  }
  const found: MatchedSearchEntry[] = [];

  for (const { key, source } of sources_) {
    // One broken plugin must not take the search box down.
    try {
      for (const entry of source()) {
        const match = matchEntry_(entry, query);

        if (match) {
          found.push({ key: `${key}:${entry.id}`, entry, ...match });
        }
      }
    } catch (error) {
      onSourceError(error);
    }
  }

  return found.sort((a, b) => a.match - b.match).slice(0, MAX_SEARCH_ENTRIES);
}
