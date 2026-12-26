/**
 * The bundled JSC Vimpel catalog (public/tle/vimpel.json): what offline builds load, and what the app falls back to
 * when the API cannot be reached. It is a snapshot, so every release refreshes it from the published file.
 */
export const OFFLINE_VIMPEL_PATH = 'public/tle/vimpel.json';
export const VIMPEL_URL = 'https://r2.keeptrack.space/vimpel.json';

/** The source publishes weekly, two to three weeks late, so a fresh snapshot is already about 20 days old. */
export const MAX_SNAPSHOT_AGE_DAYS = 60;
const MIN_OBJECTS = 10_000;
const DAY_MS = 86_400_000;

export interface VimpelEntry {
  TLE1: string;
  TLE2: string;
  vmag?: number;
}

/** Epoch of a TLE line 1 (columns 19-32) in ms, or NaN. */
export function epochMs(tle1: string): number {
  const field = tle1.slice(18, 32);

  if (!/^\d{5}\.\d{8}$/u.test(field)) {
    return NaN;
  }

  const year = Number(field.slice(0, 2));

  return Date.UTC(year < 57 ? 2000 + year : 1900 + year, 0, 1) + (Number(field.slice(2)) - 1) * DAY_MS;
}

/** Reasons this catalog should not ship. Empty when it is complete and recent. */
export function findProblems(entries: unknown, nowMs = Date.now()): string[] {
  if (!Array.isArray(entries)) {
    return ['it is not a JSON array'];
  }

  const problems: string[] = [];
  const epochs = (entries as Partial<VimpelEntry>[]).map((entry) => (entry?.TLE1 && entry.TLE2 ? epochMs(entry.TLE1) : NaN));
  const invalid = epochs.filter(Number.isNaN).length;
  const newest = epochs.reduce((max, epoch) => (epoch > max ? epoch : max), -Infinity);

  if (entries.length < MIN_OBJECTS) {
    problems.push(`it has ${entries.length} objects, expected at least ${MIN_OBJECTS}`);
  }
  if (invalid > 0) {
    problems.push(`${invalid} objects have no readable TLE epoch`);
  }
  if (nowMs - newest > MAX_SNAPSHOT_AGE_DAYS * DAY_MS) {
    const newestText = Number.isFinite(newest) ? new Date(newest).toISOString().slice(0, 10) : 'missing';

    problems.push(`its newest epoch is ${newestText}, more than ${MAX_SNAPSHOT_AGE_DAYS} days old`);
  }

  return problems;
}

/** One object per line, so a refresh gives a readable diff. */
export const serialize = (entries: VimpelEntry[]): string => `[\n${entries.map((entry) => JSON.stringify(entry)).join(',\n')}\n]\n`;

/** Downloads the published catalog. Throws rather than return one that should not ship. */
export async function downloadVimpel(url = VIMPEL_URL): Promise<VimpelEntry[]> {
  const response = await fetch(url, { signal: AbortSignal.timeout(60_000) });

  if (!response.ok) {
    throw new Error(`Vimpel catalog download failed: HTTP ${response.status}`);
  }

  const entries = (await response.json()) as VimpelEntry[];
  const problems = findProblems(entries);

  if (problems.length > 0) {
    throw new Error(`The published Vimpel catalog was not used: ${problems.join('; ')}`);
  }

  return entries;
}
