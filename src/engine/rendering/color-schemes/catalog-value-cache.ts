import { BaseObject } from '@ootk/src/main';

/** The part of the catalog manager the cache reads to tell whether the catalog changed. */
export interface CatalogIdentity {
  objectCache?: readonly BaseObject[];
  numSatellites?: number;
}

/**
 * Per-object values that depend only on static catalog data (RCS, standard
 * magnitude), computed in one catalog scan and reused by every recolor.
 *
 * The colour scheme manager recolors a window of dots on every frame and asks
 * the scheme for its params before each window, so a scheme that scans the
 * whole catalog in `calculateParams` pays for that scan on every frame. This
 * cache lets the scan run once per catalog: it is fresh until `invalidate()`
 * is called (scheme reselect, catalog reload, objects changed in place) or the
 * catalog manager swaps its object array or satellite count.
 *
 * Values are keyed by object id and remember the object they were computed
 * for, so an object replaced at the same id is recomputed on its next lookup.
 */
export class CatalogValueCache {
  private values_ = new Float64Array(0);
  /** 1 where the computed value was null. */
  private isNull_ = new Uint8Array(0);
  private objects_: (BaseObject | null)[] = [];
  private objectCacheRef_: readonly BaseObject[] | null = null;
  private numSatellites_ = -1;
  private isValid_ = false;

  /** Drops the cached scan and releases the catalog and object references; the next `isFresh` returns false. */
  invalidate(): void {
    this.isValid_ = false;
    this.values_ = new Float64Array(0);
    this.isNull_ = new Uint8Array(0);
    this.objects_ = [];
    this.objectCacheRef_ = null;
    this.numSatellites_ = -1;
  }

  /**
   * True when the last scan was taken from this catalog and nothing invalidated it.
   * A catalog without an object array cannot be identified, so it is never fresh.
   */
  isFresh(catalog: CatalogIdentity | null | undefined): boolean {
    return this.isValid_ && Array.isArray(catalog?.objectCache) && catalog.objectCache === this.objectCacheRef_ && (catalog.numSatellites ?? -1) === this.numSatellites_;
  }

  /**
   * Scans `objects` with `compute`, stores every value by object id and marks the
   * cache fresh for `catalog`. Returns the non-null values in scan order.
   */
  rebuild<T extends BaseObject>(catalog: CatalogIdentity | null | undefined, objects: readonly T[], compute: (obj: T) => number | null): number[] {
    let maxId = -1;

    for (const obj of objects) {
      if (typeof obj.id === 'number' && obj.id > maxId) {
        maxId = obj.id;
      }
    }

    const size = maxId + 1;

    this.values_ = new Float64Array(size);
    this.isNull_ = new Uint8Array(size);
    this.objects_ = new Array<BaseObject | null>(size).fill(null);

    const found: number[] = [];

    for (const obj of objects) {
      const value = compute(obj);

      if (value !== null) {
        found.push(value);
      }
      if (typeof obj.id !== 'number' || obj.id < 0) {
        continue;
      }
      this.objects_[obj.id] = obj;
      this.values_[obj.id] = value ?? 0;
      this.isNull_[obj.id] = value === null ? 1 : 0;
    }

    const hasIdentity = Array.isArray(catalog?.objectCache);

    this.objectCacheRef_ = hasIdentity ? (catalog?.objectCache ?? null) : null;
    this.numSatellites_ = catalog?.numSatellites ?? -1;
    this.isValid_ = hasIdentity;

    return found;
  }

  /** The cached value for `obj`, or `compute(obj)` when `obj` was not part of the last scan. */
  get<T extends BaseObject>(obj: T, compute: (obj: T) => number | null): number | null {
    const id = obj.id;

    if (this.isValid_ && typeof id === 'number' && id >= 0 && id < this.objects_.length && this.objects_[id] === obj) {
      return this.isNull_[id] === 1 ? null : this.values_[id];
    }

    return compute(obj);
  }
}
