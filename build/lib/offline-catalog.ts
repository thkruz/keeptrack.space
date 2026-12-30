/**
 * The bundled satellite catalog (public/tle/tle.json): what offline builds load, and what the app falls back to when
 * the API cannot be reached. It is a snapshot, so every release refreshes it from the API.
 */
import { epochMs } from './offline-vimpel';

export const OFFLINE_CATALOG_PATH = 'public/tle/tle.json';
export const CATALOG_URL = 'https://api.keeptrack.space/v4/sats';
export const API_KEY_VAR = 'KEEPTRACK_API_KEY';

/** A release refreshes the file, so an older one means that step was skipped. */
export const MAX_CATALOG_AGE_DAYS = 14;
const MIN_OBJECTS = 25_000;
const DAY_MS = 86_400_000;

export interface CatalogEntry {
  tle1: string;
  tle2: string;
  source?: string;
  [key: string]: unknown;
}

/** Reasons this catalog should not ship. Empty when it is complete and recent. */
export function findCatalogProblems(entries: unknown, nowMs = Date.now()): string[] {
  if (!Array.isArray(entries)) {
    return ['it is not a JSON array'];
  }

  const problems: string[] = [];
  const epochs = (entries as Partial<CatalogEntry>[]).map((entry) => (entry?.tle1 && entry.tle2 ? epochMs(entry.tle1) : NaN));
  const valid = epochs.filter((epoch) => !Number.isNaN(epoch)).sort((a, b) => a - b);
  // The newest epoch can lie in the future (planned maneuvers), so the median says how old the snapshot is.
  const median = valid[Math.floor(valid.length / 2)] ?? -Infinity;

  if (entries.length < MIN_OBJECTS) {
    problems.push(`it has ${entries.length} objects, expected at least ${MIN_OBJECTS}`);
  }
  if (valid.length < entries.length) {
    problems.push(`${entries.length - valid.length} objects have no readable TLE epoch`);
  }
  if (nowMs - median > MAX_CATALOG_AGE_DAYS * DAY_MS) {
    const medianText = Number.isFinite(median) ? new Date(median).toISOString().slice(0, 10) : 'missing';

    problems.push(`its median epoch is ${medianText}, more than ${MAX_CATALOG_AGE_DAYS} days old`);
  }

  return problems;
}

/** JSC Vimpel objects ship in their own file (offline-vimpel.ts); here they would only push the file toward the 25 MiB deploy limit. */
export const withoutVimpel = (entries: CatalogEntry[]): CatalogEntry[] => entries.filter((entry) => entry.source !== 'vimpel');

/** Downloads the full catalog. Throws rather than return one that should not ship. */
export async function downloadCatalog(apiKey: string, url = CATALOG_URL): Promise<CatalogEntry[]> {
  if (!apiKey) {
    throw new Error(`The catalog API needs a key: set ${API_KEY_VAR} in the environment or in .env`);
  }
  const response = await fetch(url, { headers: { 'x-api-key': apiKey }, signal: AbortSignal.timeout(120_000) });

  if (!response.ok) {
    throw new Error(`Satellite catalog download failed: HTTP ${response.status}`);
  }

  const entries = withoutVimpel((await response.json()) as CatalogEntry[]);
  const problems = findCatalogProblems(entries);

  if (problems.length > 0) {
    throw new Error(`The published satellite catalog was not used: ${problems.join('; ')}`);
  }

  return entries;
}
