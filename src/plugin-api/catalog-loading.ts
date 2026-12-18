/**
 * Plugin API 2.0 catalog loading: parse TLE text, and replace the whole object catalog from a plugin that owns a catalog
 * source (catalog import, the catalog browser, historic catalogs, scenario restore).
 *
 * The parsers are pure and open to every plugin; they return new arrays and never touch the live catalog. Replacing the
 * catalog acts on every plugin (ids, selection, orbits and buffers are rebuilt), so {@link replaceCatalog} takes the
 * caller's scope and accepts only a scope the host minted for a loaded first-party plugin; a community plugin's scope, a
 * hand-made scope and a destroyed plugin's scope are refused with {@link PluginApiUnavailableError}. Nothing here hands
 * out the loader. Progress is observable through the public `catalogReloaded` event.
 */
import { type AsciiTleSat, CatalogLoader, type JsSat, type KeepTrackTLEFile } from '@app/app/data/catalog-loader';
import type { PluginScope } from '@app/engine/plugins/plugin-scope';
import { PluginApiUnavailableError } from './catalog-commands';
import { COMMAND_OWNER_TABLE, isCommandOwnerScope } from './command-owners';

export type { AsciiTleSat };

/**
 * The most characters a TLE text may hold for {@link parseTleText}, {@link tryParseTleText}, {@link isTleText} and
 * {@link replaceCatalog}: 64 Mi, several times a full public catalog in 3LE form.
 */
export const MAX_TLE_TEXT_LENGTH = 64 * 1024 * 1024;

/** The most records, or JSC Vimpel objects, one {@link replaceCatalog} source may hold. */
export const MAX_CATALOG_OBJECTS = 500_000;

/** The longest catalog number string {@link canonicalSccKey} reads; longer input is not a catalog number. */
const MAX_SCC_LENGTH_ = 16;

/**
 * Parses 2-line (`.tce`) or 3-line (3LE) TLE text into new records. Pure: it reads only `text` and returns a new array.
 * Throws on a layout the parser cannot read; use {@link tryParseTleText} for user-supplied files.
 *
 * @throws TypeError when `text` is not a string.
 * @throws RangeError when `text` is longer than {@link MAX_TLE_TEXT_LENGTH}.
 */
export function parseTleText(text: string): AsciiTleSat[] {
  if (typeof text !== 'string') {
    throw new TypeError('parseTleText: text must be a string');
  }
  if (text.length > MAX_TLE_TEXT_LENGTH) {
    throw new RangeError(`parseTleText: text is longer than ${MAX_TLE_TEXT_LENGTH} characters`);
  }

  return CatalogLoader.parseTceContent(text);
}

/**
 * {@link parseTleText} that returns null instead of throwing, and null when the text holds no element set or is longer
 * than {@link MAX_TLE_TEXT_LENGTH}.
 */
export function tryParseTleText(text: string): AsciiTleSat[] | null {
  return typeof text === 'string' && text.length <= MAX_TLE_TEXT_LENGTH ? CatalogLoader.tryParseTceContent(text) : null;
}

/**
 * True when the first or second line of `text` is a TLE line 1 (a quick check before parsing a fetched body). False for
 * text longer than {@link MAX_TLE_TEXT_LENGTH}.
 */
export function isTleText(text: string): boolean {
  return typeof text === 'string' && text.length <= MAX_TLE_TEXT_LENGTH && CatalogLoader.isTleContent(text);
}

/**
 * The key the catalog uses for a catalog number: alpha-5 (`T0001`) becomes its 6-digit numeric form and leading zeros are
 * stripped, so every ingestion path agrees. Null when the input is not a catalog number (including a string longer than
 * 16 characters).
 */
export function canonicalSccKey(scc: string | number): string | null {
  if ((typeof scc !== 'string' && typeof scc !== 'number') || (typeof scc === 'string' && scc.length > MAX_SCC_LENGTH_)) {
    return null;
  }

  return CatalogLoader.canonicalSccKey(scc);
}

/**
 * What {@link replaceCatalog} loads. Arrays are copied before the load starts, so later edits by the caller do not leak in.
 * Text is at most {@link MAX_TLE_TEXT_LENGTH} characters, and each array at most {@link MAX_CATALOG_OBJECTS} entries; every
 * record needs string `tle1` and `tle2`, and every JSC Vimpel object string `TLE1` and `TLE2` (and a numeric `vmag` if set).
 *
 * - `default`: the app's default catalog sources, as at boot.
 * - `tle`: TLE text (2-line or 3LE). The text may be empty only when `vimpel` is not (a catalog of JSC Vimpel objects
 *   only, such as a saved scenario). `merge: true` keeps the metadata of objects already in the catalog and drops objects
 *   the text does not list; it cannot be combined with `vimpel`. `vimpel` adds JSC Vimpel objects that have no NORAD number.
 * - `records`: records that already carry full metadata (merged by the caller), plus optional JSC Vimpel objects.
 * - `vimpel`: JSC Vimpel data only.
 */
export type CatalogReplacement =
  | { readonly kind: 'default' }
  | { readonly kind: 'tle'; readonly text: string; readonly merge?: boolean; readonly vimpel?: readonly JsSat[] }
  | { readonly kind: 'records'; readonly records: readonly KeepTrackTLEFile[]; readonly vimpel?: readonly JsSat[] }
  | { readonly kind: 'vimpel'; readonly vimpel: readonly JsSat[] };

const FN = 'replaceCatalog' as const;

const isRecord_ = (value: unknown): value is Readonly<Record<string, unknown>> => typeof value === 'object' && value !== null;

const isTleRecord_ = (value: unknown): boolean => isRecord_(value) && typeof value.tle1 === 'string' && typeof value.tle2 === 'string';

const isVimpelObject_ = (value: unknown): boolean =>
  isRecord_(value) && typeof value.TLE1 === 'string' && typeof value.TLE2 === 'string' && (value.vmag === undefined || typeof value.vmag === 'number');

/** Copies a source array after checking its length and the shape of every entry; `undefined` is an empty array. */
const copyArray_ = <T>(value: unknown, name: string, isEntry: (entry: unknown) => boolean): T[] => {
  if (value === undefined) {
    return [];
  }
  if (!Array.isArray(value)) {
    throw new TypeError(`${FN}: ${name} must be an array`);
  }
  if (value.length > MAX_CATALOG_OBJECTS) {
    throw new RangeError(`${FN}: ${name} holds more than ${MAX_CATALOG_OBJECTS} entries`);
  }
  const copy = [...(value as T[])];

  if (!copy.every(isEntry)) {
    throw new TypeError(`${FN}: every entry of ${name} must be an object with the TLE line strings`);
  }

  return copy;
};

const requireText_ = (text: unknown): string => {
  if (typeof text !== 'string') {
    throw new TypeError(`${FN}: text must be a string`);
  }
  if (text.length > MAX_TLE_TEXT_LENGTH) {
    throw new RangeError(`${FN}: text is longer than ${MAX_TLE_TEXT_LENGTH} characters`);
  }

  return text;
};

/**
 * Replaces the whole object catalog. Resolves once the loader finished (the `catalogReloaded` event fires when the new
 * positions exist) and rejects when the source holds no usable object.
 *
 * @param scope - the calling plugin's scope (`this.scope_`); only a loaded first-party plugin may replace the catalog.
 * @throws PluginApiUnavailableError when the scope is not the loaded owner's scope (the command owner table).
 * @throws TypeError when `source` is malformed.
 * @throws RangeError when `source` is larger than {@link MAX_TLE_TEXT_LENGTH} or {@link MAX_CATALOG_OBJECTS} allow.
 */
export function replaceCatalog(scope: PluginScope, source: CatalogReplacement): Promise<void> {
  if (!isCommandOwnerScope(scope, FN)) {
    return Promise.reject(new PluginApiUnavailableError(`${FN}: only ${COMMAND_OWNER_TABLE[FN].join(', ')} may replace the catalog, with its own scope`));
  }
  const kind = (source as { kind?: unknown } | null | undefined)?.kind;

  try {
    switch (kind) {
      case 'default':
        return CatalogLoader.load();
      case 'tle': {
        const { merge } = source as { merge?: unknown };
        const text = requireText_((source as { text?: unknown }).text);
        const vimpel = copyArray_<JsSat>((source as { vimpel?: unknown }).vimpel, 'vimpel', isVimpelObject_);

        if (text.length === 0 && vimpel.length === 0) {
          throw new TypeError(`${FN}: text must be a non-empty string unless vimpel holds objects`);
        }
        if (merge !== undefined && typeof merge !== 'boolean') {
          throw new TypeError(`${FN}: merge must be a boolean`);
        }
        if (merge && vimpel.length > 0) {
          throw new TypeError(`${FN}: merge cannot be combined with vimpel`);
        }

        return merge ? CatalogLoader.mergeAndReloadCatalog(text) : CatalogLoader.reloadCatalog(text, vimpel);
      }
      case 'records': {
        const records = copyArray_<KeepTrackTLEFile>((source as { records?: unknown }).records ?? null, 'records', isTleRecord_);

        return CatalogLoader.reloadCatalogFromData(records, copyArray_<JsSat>((source as { vimpel?: unknown }).vimpel, 'vimpel', isVimpelObject_));
      }
      case 'vimpel':
        return CatalogLoader.reloadVimpelCatalog(copyArray_<JsSat>((source as { vimpel?: unknown }).vimpel ?? null, 'vimpel', isVimpelObject_));
      default:
        throw new TypeError(`${FN}: source.kind must be 'default', 'tle', 'records' or 'vimpel'`);
    }
  } catch (error) {
    return Promise.reject(error as Error);
  }
}
