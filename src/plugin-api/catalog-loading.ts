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
 * Parses 2-line (`.tce`) or 3-line (3LE) TLE text into new records. Throws on a layout the parser cannot read; use
 * {@link tryParseTleText} for user-supplied files.
 */
export function parseTleText(text: string): AsciiTleSat[] {
  if (typeof text !== 'string') {
    throw new TypeError('parseTleText: text must be a string');
  }

  return CatalogLoader.parseTceContent(text);
}

/** {@link parseTleText} that returns null instead of throwing, and null when the text holds no element set. */
export function tryParseTleText(text: string): AsciiTleSat[] | null {
  return typeof text === 'string' ? CatalogLoader.tryParseTceContent(text) : null;
}

/** True when the first or second line of `text` is a TLE line 1 (a quick check before parsing a fetched body). */
export function isTleText(text: string): boolean {
  return typeof text === 'string' && CatalogLoader.isTleContent(text);
}

/**
 * The key the catalog uses for a catalog number: alpha-5 (`T0001`) becomes its 6-digit numeric form and leading zeros are
 * stripped, so every ingestion path agrees. Null when the input is not a catalog number.
 */
export function canonicalSccKey(scc: string | number): string | null {
  if (typeof scc !== 'string' && typeof scc !== 'number') {
    return null;
  }

  return CatalogLoader.canonicalSccKey(scc);
}

/**
 * What {@link replaceCatalog} loads. Arrays are copied before the load starts, so later edits by the caller do not leak in.
 *
 * - `default`: the app's default catalog sources, as at boot.
 * - `tle`: TLE text (2-line or 3LE). `merge: true` keeps the metadata of objects already in the catalog and drops objects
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

const copyArray_ = <T>(value: unknown, name: string): T[] => {
  if (value === undefined) {
    return [];
  }
  if (!Array.isArray(value)) {
    throw new TypeError(`${FN}: ${name} must be an array`);
  }

  return [...(value as T[])];
};

/**
 * Replaces the whole object catalog. Resolves once the loader finished (the `catalogReloaded` event fires when the new
 * positions exist) and rejects when the source holds no usable object.
 *
 * @param scope - the calling plugin's scope (`this.scope_`); only a loaded first-party plugin may replace the catalog.
 * @throws PluginApiUnavailableError when the scope is not the loaded owner's scope (the command owner table).
 * @throws TypeError when `source` is malformed.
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
        const { text, merge } = source as { text: unknown; merge?: unknown };
        const vimpel = copyArray_<JsSat>((source as { vimpel?: unknown }).vimpel, 'vimpel');

        if (typeof text !== 'string' || text.length === 0) {
          throw new TypeError(`${FN}: text must be a non-empty string`);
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
        const records = copyArray_<KeepTrackTLEFile>((source as { records?: unknown }).records ?? null, 'records');

        return CatalogLoader.reloadCatalogFromData(records, copyArray_<JsSat>((source as { vimpel?: unknown }).vimpel, 'vimpel'));
      }
      case 'vimpel':
        return CatalogLoader.reloadVimpelCatalog(copyArray_<JsSat>((source as { vimpel?: unknown }).vimpel ?? null, 'vimpel'));
      default:
        throw new TypeError(`${FN}: source.kind must be 'default', 'tle', 'records' or 'vimpel'`);
    }
  } catch (error) {
    return Promise.reject(error as Error);
  }
}
