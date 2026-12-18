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

const rebaseArray_ = (base: Json_[], edited: Json_[], target: Json_ | undefined): Json_[] => {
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
      const rebased = rebase_(before, item, index >= 0 ? kept[index] : skeleton_(item));

      if (index >= 0) {
        kept[index] = rebased;
      } else {
        kept.push(rebased);
      }
    }
  }

  return kept;
};

const rebaseObject_ = (base: { [key: string]: Json_ }, edited: { [key: string]: Json_ }, target: Json_ | undefined): { [key: string]: Json_ } => {
  const result: { [key: string]: Json_ } = isObject_(target) ? { ...target } : {};

  for (const key of Object.keys(base)) {
    if (!(key in edited)) {
      delete result[key];
    }
  }
  for (const [key, value] of Object.entries(edited)) {
    if (!(key in base)) {
      result[key] = value;
    } else if (!same_(base[key], value)) {
      result[key] = rebase_(base[key], value, key in result ? result[key] : skeleton_(value));
    }
  }

  return result;
};

/** Applies the change from `base` to `edited` onto `target`. */
const rebase_ = (base: Json_, edited: Json_, target: Json_ | undefined): Json_ => {
  if (same_(base, edited)) {
    return typeof target === 'undefined' ? edited : target;
  }
  if (Array.isArray(base) && Array.isArray(edited)) {
    return rebaseArray_(base, edited, target);
  }
  if (isObject_(base) && isObject_(edited)) {
    return rebaseObject_(base, edited, target);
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
export const applyHeldEdit = (key: StorageKey, held: HeldEdit, merged: string | null): string | null => {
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

  // A key created by the edit adds everything it holds; a key removed by the edit removes everything it held
  const from = isContainer_(base) ? base : skeleton_(edited as Json_);
  const to = isContainer_(edited) ? edited : skeleton_(from);
  const mergedValue = parse_(merged);
  const target = isContainer_(mergedValue) ? mergedValue : skeleton_(to);

  return JSON.stringify(rebase_(from, to, target));
};

/**
 * Carry an unsent edit of `key` (from `base`, the value the edit was made on, to `edited`) onto `onto`, a newer value
 * from the server. Scalar keys: the edit wins. Collection keys: only the edit's additions, removals and item changes move.
 */
export const rebaseEdit = (key: StorageKey, base: string | null, edited: string | null, onto: string | null): string | null =>
  applyHeldEdit(key, { baseV: base, baseT: 0, v: edited, t: 0 }, onto);
