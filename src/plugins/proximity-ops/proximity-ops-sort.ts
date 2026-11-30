/**
 * Pure, DOM-free comparison/sort helpers for the Proximity Ops results table.
 *
 * Numeric columns (distance, the RIC components, relative velocity, Pc) compare
 * numerically, the date column by epoch, and the identity columns with a
 * numeric-aware locale compare (so sccNums order naturally and VIMPEL "JSC..."
 * ids still sort sensibly). Null/empty values always sort last. Extracted so the
 * ordering rules are unit-testable without the plugin.
 */

import { ProximityOpsEvent } from './proximity-ops-core';

/** Stable per-column sort keys (decoupled from the localized header text). */
export type RpoSortKey = 'target' | 'targetName' | 'chaser' | 'chaserName' | 'dist' | 'radial' | 'intrack' | 'crosstrack' | 'vel' | 'pc' | 'date';

/** Default column the results table sorts by (chronological). */
export const DEFAULT_SORT_KEY: RpoSortKey = 'date';
/** Default sort direction for the default column (earliest approach first). */
export const DEFAULT_SORT_ASC = true;

type SortValue = number | string | null;

/** Per-column value accessors; one entry per RpoSortKey. */
const SORT_VALUE_GETTERS = new Map<RpoSortKey, (event: ProximityOpsEvent) => SortValue>([
  ['target', (event) => event.sat1SccNum],
  ['targetName', (event) => event.sat1Name ?? ''],
  ['chaser', (event) => event.sat2SccNum],
  ['chaserName', (event) => event.sat2Name ?? ''],
  ['dist', (event) => event.dist],
  ['radial', (event) => event.ric.position.x],
  ['intrack', (event) => event.ric.position.y],
  ['crosstrack', (event) => event.ric.position.z],
  ['vel', (event) => event.vel],
  ['pc', (event) => event.pc],
  ['date', (event) => event.date.getTime()],
]);

/** The comparable value for a column; null when the column has no value for the row. */
function sortValue_(event: ProximityOpsEvent, key: RpoSortKey): number | string | null {
  const getter = SORT_VALUE_GETTERS.get(key);

  return getter ? getter(event) : null;
}

/** Numeric representation of a value, or null when it is not purely numeric. */
function toNumber_(val: number | string): number | null {
  if (typeof val === 'number') {
    return val;
  }
  if (/^-?\d+(?:\.\d+)?$/u.test(val.trim())) {
    return parseFloat(val);
  }

  return null;
}

/** Compares two non-empty values, numerically when both parse as numbers. */
function compareValues_(aVal: number | string, bVal: number | string): number {
  const aNum = toNumber_(aVal);
  const bNum = toNumber_(bVal);

  if (aNum !== null && bNum !== null) {
    return aNum - bNum;
  }

  return String(aVal).localeCompare(String(bVal), 'en', { numeric: true });
}

/**
 * Returns a new array of events ordered by `key`. Null/empty values always sort
 * last regardless of direction. The input array is not mutated.
 */
export function sortEvents(events: ProximityOpsEvent[], key: RpoSortKey, asc: boolean): ProximityOpsEvent[] {
  const dir = asc ? 1 : -1;

  return [...events].sort((a, b) => {
    const aVal = sortValue_(a, key);
    const bVal = sortValue_(b, key);
    const aEmpty = aVal === null || aVal === '';
    const bEmpty = bVal === null || bVal === '';

    if (aEmpty && bEmpty) {
      return 0;
    }
    if (aEmpty) {
      return 1;
    }
    if (bEmpty) {
      return -1;
    }

    return compareValues_(aVal, bVal) * dir;
  });
}
