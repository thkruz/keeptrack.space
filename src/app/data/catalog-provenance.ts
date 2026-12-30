/**
 * Where the loaded catalog came from: which version of it, when the app loaded it, and when each element set was
 * received from its feed. The info box and the reports show these, so a result can be traced back to its data.
 */
import type { Satellite } from '@ootk/src/main';

export interface CatalogProvenance {
  /** When this app loaded the catalog (epoch ms) */
  loadedAtMs: number;
  /** Short id of the exact catalog the server sent; the same id means the same data. Null when the server gave none */
  snapshotId: string | null;
  /** When the server last changed the data (epoch ms), null when it did not say */
  updatedAtMs: number | null;
  /** The copy shipped with the app was loaded, not the one on the server */
  isBundledCopy: boolean;
}

const SNAPSHOT_ID_LENGTH = 12;

let current: CatalogProvenance | null = null;

/** The received time belongs to one element set, so its epoch is kept to notice when the satellite gets another. */
let receivedTimes = new WeakMap<Satellite, { epoch: string; ms: number }>();

const epochOf = (sat: Satellite): string => sat.tle1?.substring(18, 32) ?? '';

const timeOf = (header: string | null | undefined): number | null => {
  const ms = header ? Date.parse(header) : Number.NaN;

  return Number.isFinite(ms) ? ms : null;
};

export const getCatalogProvenance = (): CatalogProvenance | null => current;

export const setCatalogProvenance = (next: CatalogProvenance | null): void => {
  current = next;
};

/** Reads the catalog version from the response headers. A plain file server's own ETag says nothing about the catalog, so it is only used next to the data time that the catalog server sends. */
export const provenanceOf = (response: Pick<Response, 'headers'>, isBundledCopy: boolean, nowMs = Date.now()): CatalogProvenance => {
  const updatedAtMs = isBundledCopy ? null : timeOf(response.headers?.get('X-Data-Updated-At'));
  const tag = updatedAtMs === null ? '' : (response.headers.get('ETag') ?? '').replace(/^W\//u, '').replaceAll('"', '');

  return { loadedAtMs: nowMs, snapshotId: tag.slice(0, SNAPSHOT_ID_LENGTH) || null, updatedAtMs, isBundledCopy };
};

/** Keeps when the satellite's current element set was received, in Unix seconds as the catalog server sends it. */
export const setElsetReceivedAt = (sat: Satellite, unixSeconds: unknown): void => {
  if (typeof unixSeconds === 'number' && Number.isFinite(unixSeconds) && unixSeconds > 0) {
    receivedTimes.set(sat, { epoch: epochOf(sat), ms: unixSeconds * 1000 });
  }
};

/** When the satellite's element set was received from its feed, or null when that is not known or the elements were changed since. */
export const getElsetReceivedAt = (sat: Satellite): Date | null => {
  const received = receivedTimes.get(sat);

  return received && received.epoch === epochOf(sat) ? new Date(received.ms) : null;
};

/** Forgets everything; for tests. */
export const resetCatalogProvenance = (): void => {
  current = null;
  receivedTimes = new WeakMap();
};
