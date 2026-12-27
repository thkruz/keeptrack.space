import { Tle, type TleLine1 } from '@ootk/src/main';

/** Orbit data older than this no longer counts as live: the "ok" limit of the epoch-age badge. */
export const CATALOG_LIVE_MAX_AGE_MS = 3 * 24 * 60 * 60 * 1000;

export interface CatalogFreshness {
  /** Median element epoch of the loaded catalog (epoch ms) */
  epochMs: number;
  /** The catalog server did not answer, so the copy shipped with the app was loaded */
  isFallback: boolean;
  /** The settings ask for the shipped copy (offline mode), so its use is not a failure */
  isChosenOffline: boolean;
}

/** Enough rows for a stable median; the whole catalog is about 50,000. */
const SAMPLE_SIZE = 1000;

let current: CatalogFreshness | null = null;
const listeners = new Set<() => void>();

/**
 * Median element epoch of the catalog rows, or null when no row has a readable one. The newest epoch would mislead:
 * it can lie days ahead, for a planned maneuver.
 */
export const medianEpochMs = (rows: unknown): number | null => {
  if (!Array.isArray(rows)) {
    return null;
  }
  const step = Math.max(1, Math.floor(rows.length / SAMPLE_SIZE));
  const epochs: number[] = [];

  for (let i = 0; i < rows.length; i += step) {
    const tle1 = (rows[i] as { tle1?: unknown } | null)?.tle1;

    if (typeof tle1 === 'string' && /^\d{5}\.\d+$/u.test(tle1.substring(18, 32).trim())) {
      epochs.push(-Tle.calcElsetAge(tle1 as TleLine1, new Date(0), 'seconds') * 1000);
    }
  }
  epochs.sort((a, b) => a - b);

  return epochs.length > 0 ? epochs[Math.floor(epochs.length / 2)] : null;
};

export const getCatalogFreshness = (): CatalogFreshness | null => current;

export const setCatalogFreshness = (next: CatalogFreshness | null): void => {
  current = next;
  listeners.forEach((listener) => {
    listener();
  });
};

/** Calls the listener after each change; returns a function that stops it. */
export const onCatalogFreshnessChange = (listener: () => void): (() => void) => {
  listeners.add(listener);

  return () => listeners.delete(listener);
};

/** True when the loaded catalog is too old for "now" on the clock to mean live positions. */
export const isCatalogOld = (nowMs = Date.now()): boolean => current !== null && nowMs - current.epochMs > CATALOG_LIVE_MAX_AGE_MS;
