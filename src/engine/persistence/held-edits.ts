import { t7e } from '../locales/keys';
import { StorageKey } from './storage-key';

/**
 * A local edit of an account key made while the account's first merge on this device had not completed. It is
 * stored with the device marker (never synced) and re-applied on top of that merge.
 */
export interface HeldEdit {
  /** Value before the first held edit (null = absent). */
  baseV: string | null;
  /** SYNC_META stamp before the first held edit (0 = unstamped). */
  baseT: number;
  /** Owner tag before the first held edit (undefined = untagged). */
  baseOwner?: string;
  /** Latest edited value (null = removed). */
  v: string | null;
  /** When the latest edit was made (epoch ms). */
  t: number;
}

/**
 * Account keys that hold a collection the user adds to and removes from. A held edit of one of these carries only
 * its additions and removals onto the merged value, so the rest of the list the edit was made on (another account's
 * leftovers, a guest list the account replaced) never travels with it. Every other key is a scalar: the edit wins.
 */
const COLLECTION_KEYS_: ReadonlySet<StorageKey> = new Set([
  StorageKey.WATCHLIST_LIST,
  StorageKey.SATELLITE_LISTS,
  StorageKey.FAVORITES_LIST,
  StorageKey.NEIGHBORHOOD_WATCH_LIST,
  StorageKey.FIND_SAT_PRO_SAVED_SEARCHES,
  StorageKey.OBSERVATION_STATIONS,
  StorageKey.SCENARIO_LIBRARY,
  StorageKey.CUSTOM_SENSORS,
  StorageKey.CUSTOM_SITE_REGISTRY,
  StorageKey.SAVED_LAYOUTS,
  StorageKey.COLOR_SCHEME_OVERRIDES,
  StorageKey.SHORTCUT_OVERRIDES,
]);

export const isCollectionKey = (key: StorageKey): boolean => COLLECTION_KEYS_.has(key);

/**
 * Collection keys that are maps of values, with the number of map levels above the values: a shortcut override is one
 * binding and an RGBA colour is one colour, so a change replaces the value whole and two edits are never mixed (an RGBA
 * array is never merged as a list). Keys not listed are lists or records whose nested lists merge item by item.
 */
const MAP_LEVELS_: ReadonlyMap<StorageKey, number> = new Map([
  [StorageKey.SHORTCUT_OVERRIDES, 1],
  [StorageKey.COLOR_SCHEME_OVERRIDES, 2],
]);

const mapLevelsOf_ = (key: StorageKey): number => MAP_LEVELS_.get(key) ?? Number.POSITIVE_INFINITY;

/**
 * Keys holding named lists that a device can convert from v13 storage at start-up (the saved satellite lists). Only for
 * these does a value made on nothing keep a server list of the same name and add its own beside it.
 */
const NAMED_LIST_KEYS_: ReadonlySet<StorageKey> = new Set([StorageKey.SATELLITE_LISTS]);

/** Fields that identify an item of a stored list, in order of preference. */
const ID_FIELDS_ = ['id', 'uuid', 'sccNum', 'objName', 'name', 'key'] as const;

type Json_ = null | boolean | number | string | Json_[] | { [key: string]: Json_ };

const isObject_ = (value: Json_ | undefined): value is { [key: string]: Json_ } => typeof value === 'object' && value !== null && !Array.isArray(value);

const same_ = (a: Json_ | undefined, b: Json_ | undefined): boolean => JSON.stringify(a) === JSON.stringify(b);

const itemId_ = (item: Json_): string => {
  if (isObject_(item)) {
    for (const field of ID_FIELDS_) {
      const value = item[field];

      if (typeof value === 'string' || typeof value === 'number') {
        return `${field}:${value}`;
      }
    }
  }

  return `json:${JSON.stringify(item)}`;
};

/** The value's shape with every list emptied: what an item the merged value lacks starts from. */
const skeleton_ = (value: Json_): Json_ => {
  if (Array.isArray(value)) {
    return [];
  }
  if (isObject_(value)) {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, skeleton_(v)]));
  }

  return value;
};

const rebaseArray_ = (base: Json_[], edited: Json_[], target: Json_ | undefined, levels: number, editNewer: boolean): Json_[] => {
  const result = Array.isArray(target) ? [...target] : [];
  const baseById = new Map(base.map((item) => [itemId_(item), item]));
  const editedIds = new Set(edited.map(itemId_));
  const removed = new Set([...baseById.keys()].filter((id) => !editedIds.has(id)));
  const kept = result.filter((item) => !removed.has(itemId_(item)));

  for (const item of edited) {
    const id = itemId_(item);
    const before = baseById.get(id);

    if (typeof before !== 'undefined' && same_(before, item)) {
      continue;
    }
    const index = kept.findIndex((existing) => itemId_(existing) === id);

    if (typeof before === 'undefined') {
      // Added by the edit
      if (index >= 0) {
        kept[index] = item;
      } else {
        kept.push(item);
      }
    } else {
      // Changed by the edit: carry the change into the merged item, or into an empty copy when the merge lacks it
      const rebased = rebase_(before, item, index >= 0 ? kept[index] : skeleton_(item), levels - 1, editNewer);

      if (index >= 0) {
        kept[index] = rebased;
      } else {
        kept.push(rebased);
      }
    }
  }

  return kept;
};

const rebaseObject_ = (
  base: { [key: string]: Json_ },
  edited: { [key: string]: Json_ },
  target: Json_ | undefined,
  levels: number,
  editNewer: boolean
): { [key: string]: Json_ } => {
  const result: { [key: string]: Json_ } = isObject_(target) ? { ...target } : {};
  // A map level above another map level (a colour scheme): its entries are merged one by one, never replaced whole
  const isOuterMap = Number.isFinite(levels) && levels > 1;

  for (const key of Object.keys(base)) {
    if (key in edited || !(key in result)) {
      continue;
    }
    const before = base[key];
    const current = result[key];

    if (isOuterMap && isObject_(before) && isObject_(current)) {
      // Removed by the edit: each of its entries goes unless the other side changed that entry later
      const rest = rebaseObject_(before, {}, current, levels - 1, editNewer);

      if (Object.keys(rest).length > 0) {
        result[key] = rest;
      } else {
        delete result[key];
      }
    } else if (editNewer || same_(current, before)) {
      // Removed by the edit: a value the other side changed later stays
      delete result[key];
    }
  }
  for (const [key, value] of Object.entries(edited)) {
    if (!(key in base)) {
      if (isOuterMap && isObject_(value) && isObject_(result[key])) {
        // Added by both sides: each entry is kept, and an entry both added belongs to the newer side
        result[key] = rebase_({}, value, result[key], levels - 1, editNewer);
      } else {
        // Added by the edit; a value the other side added under the same key and wrote later stays
        result[key] = !editNewer && levels <= 1 && key in result ? result[key] : value;
      }
    } else if (!same_(base[key], value)) {
      result[key] = rebase_(base[key], value, key in result ? result[key] : skeleton_(value), levels - 1, editNewer);
    }
  }

  return result;
};

/**
 * Applies the change from `base` to `edited` onto `target`. `levels` counts the map levels left above a whole value
 * (see MAP_LEVELS_): at a value, a change the other side also made is decided by `editNewer`, never mixed.
 */
const rebase_ = (base: Json_, edited: Json_, target: Json_ | undefined, levels: number, editNewer: boolean): Json_ => {
  if (same_(base, edited)) {
    return typeof target === 'undefined' ? edited : target;
  }
  if (levels <= 0) {
    return !editNewer && typeof target !== 'undefined' && !same_(target, base) ? target : edited;
  }
  if (Array.isArray(base) && Array.isArray(edited)) {
    return rebaseArray_(base, edited, target, levels, editNewer);
  }
  if (isObject_(base) && isObject_(edited)) {
    return rebaseObject_(base, edited, target, levels, editNewer);
  }

  // A scalar or a change of type: the edit wins
  return edited;
};

const parse_ = (raw: string | null): Json_ | undefined => {
  if (raw === null) {
    return undefined;
  }
  try {
    return JSON.parse(raw) as Json_;
  } catch {
    return undefined;
  }
};

const isContainer_ = (value: Json_ | undefined): value is Json_[] | { [key: string]: Json_ } => Array.isArray(value) || isObject_(value);

/**
 * The value a held edit leaves on top of `merged` (the value the first merge produced). Scalar keys: the edit. Collection
 * keys: the merged value with the edit's additions, removals and item changes applied; a value that does not parse as a
 * JSON list or object falls back to the edit.
 */
export const applyHeldEdit = (key: StorageKey, held: HeldEdit, merged: string | null): string | null => carryEdit_(key, held, merged, true);

const carryEdit_ = (key: StorageKey, held: Pick<HeldEdit, 'baseV' | 'v'>, merged: string | null, editNewer: boolean): string | null => {
  if (!isCollectionKey(key)) {
    return held.v;
  }
  if (held.v === null && held.baseV === null) {
    return merged;
  }

  const edited = parse_(held.v);
  const base = parse_(held.baseV);

  if (held.v !== null && !isContainer_(edited)) {
    return held.v;
  }
  if (held.baseV !== null && !isContainer_(base)) {
    return held.v;
  }

  /*
   * A key created by the edit adds everything it holds; a key removed by the edit removes everything it held. A map of
   * values starts from (or returns to) an empty map, so each of its entries counts as one the edit set (or removed).
   */
  const isMap = MAP_LEVELS_.has(key);
  const from = isContainer_(base) ? base : isMap && isObject_(edited) ? {} : skeleton_(edited as Json_);
  const to = isContainer_(edited) ? edited : isMap && isObject_(from) ? {} : skeleton_(from);
  const mergedValue = parse_(merged);
  const target = isContainer_(mergedValue) ? mergedValue : skeleton_(to);

  return JSON.stringify(rebase_(from, to, target, mapLevelsOf_(key), editNewer));
};

/**
 * Carry an unsent edit of `key` (from `base`, the value the edit was made on, to `edited`) onto `onto`, a value from the
 * server. Scalar keys: the edit wins. Collection keys: only the edit's additions, removals and item changes move; in a
 * map of values (shortcut and colour overrides) a value both sides changed (set or removed) is the newer side's, whole:
 * the edit's when `editNewer`, else the server's. A colour scheme merges colour by colour. With no `base`, every entry of
 * a map of values counts as one the edit set.
 */
export const rebaseEdit = (key: StorageKey, base: string | null, edited: string | null, onto: string | null, editNewer = true): string | null =>
  carryEdit_(key, { baseV: base, v: edited }, onto, editNewer);

/** A JSON value with object keys sorted and lists of plain values sorted, so contents compare apart from order. */
const canonical_ = (value: Json_): Json_ => {
  if (Array.isArray(value)) {
    const items = value.map(canonical_);

    return items.every((item) => !isContainer_(item)) ? [...items].sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b))) : items;
  }
  if (isObject_(value)) {
    return Object.fromEntries(
      Object.keys(value)
        .sort()
        .map((k) => [k, canonical_(value[k])])
    );
  }

  return value;
};

const sameContents_ = (a: Json_, b: Json_): boolean => same_(canonical_(a), canonical_(b));

/** True when `item` adds nothing to `held`: each of its lists is a subset of `held`'s and every other field matches. */
const isHeldBy_ = (item: Json_, held: Json_): boolean => {
  if (!isObject_(item) || !isObject_(held)) {
    return sameContents_(item, held);
  }

  return Object.entries(item).every(([field, value]) => {
    const other = held[field];

    if (Array.isArray(value) && Array.isArray(other)) {
      const heldItems = new Set(other.map((entry) => JSON.stringify(canonical_(entry))));

      return value.every((entry) => heldItems.has(JSON.stringify(canonical_(entry))));
    }

    return sameContents_(value, other);
  });
};

/** A name no item of `items` carries: `name (2)`, `name (3)`, ... in the user's language. */
const freeName_ = (name: string, items: Json_[]): string => {
  const taken = new Set(items.map((item) => (isObject_(item) && typeof item.name === 'string' ? item.name : null)));

  for (let n = 2; ; n++) {
    const candidate = t7e('errorMsgs.Persistence.duplicateListName', { name, number: String(n) });

    if (!taken.has(candidate)) {
      return candidate;
    }
  }
};

const mergeUnrelated_ = (edited: Json_, target: Json_): Json_ => {
  if (Array.isArray(edited) && Array.isArray(target)) {
    const result = [...target];

    for (const item of edited) {
      const id = itemId_(item);
      const index = result.findIndex((existing) => itemId_(existing) === id);

      if (index < 0) {
        result.push(item);
      } else if (!isHeldBy_(item, result[index]) && isObject_(item) && id.startsWith('name:') && typeof item.name === 'string') {
        // Same name, contents the server's item lacks: the server's item stays, the device's is kept beside it under a free name
        result.push({ ...item, name: freeName_(item.name, result) });
      }
    }

    return result;
  }
  if (isObject_(edited) && isObject_(target)) {
    const result: { [key: string]: Json_ } = { ...target };

    for (const [key, value] of Object.entries(edited)) {
      if (!(key in result)) {
        result[key] = value;
      } else if (isContainer_(value) && isContainer_(result[key])) {
        result[key] = mergeUnrelated_(value, result[key]);
      }
    }

    return result;
  }

  return target;
};

/**
 * A newer value made on nothing, onto the server's: each item or entry the edit holds replaces the server's of the same
 * id or key whole (a map of values below its map levels, any other value), the server's others are kept.
 */
const mergeNewer_ = (edited: Json_, target: Json_, levels: number): Json_ => {
  if (levels <= 0) {
    return edited;
  }
  if (Array.isArray(edited) && Array.isArray(target)) {
    const result = [...target];

    for (const item of edited) {
      const id = itemId_(item);
      const index = result.findIndex((existing) => itemId_(existing) === id);

      if (index < 0) {
        result.push(item);
      } else {
        result[index] = item;
      }
    }

    return result;
  }
  if (isObject_(edited) && isObject_(target)) {
    const result: { [key: string]: Json_ } = { ...target };

    for (const [key, value] of Object.entries(edited)) {
      result[key] = key in result && isContainer_(value) && isContainer_(result[key]) ? mergeNewer_(value, result[key], levels - 1) : value;
    }

    return result;
  }

  return edited;
};

/**
 * Carry a collection value made on nothing (no base: a list converted from v13 storage at start-up, or one written
 * before the device ever held the key) onto `onto`, the server's value. Its time says nothing about the server's items,
 * which the device never saw. For named lists (NAMED_LIST_KEYS_, converted from v13 at start-up) it never replaces one: an
 * item with the id of a server item is dropped when that item already holds every entry of it, and an item named like a
 * server item with entries it lacks is kept beside it under a free name. For every other collection key the edit is newer
 * than the server's value (the callers only use it then), so each of its items or entries replaces the server's of the
 * same id or key whole and the server's others are kept: never a mixed value. Items the server lacks are added. Scalar
 * keys, and values that do not parse, behave as {@link rebaseEdit}.
 */
export const mergeUnrelatedEdit = (key: StorageKey, edited: string | null, onto: string | null): string | null => {
  const editedValue = parse_(edited);
  const ontoValue = parse_(onto);

  if (!isCollectionKey(key) || !isContainer_(editedValue) || !isContainer_(ontoValue)) {
    return rebaseEdit(key, null, edited, onto);
  }

  return JSON.stringify(NAMED_LIST_KEYS_.has(key) ? mergeUnrelated_(editedValue, ontoValue) : mergeNewer_(editedValue, ontoValue, mapLevelsOf_(key)));
};
