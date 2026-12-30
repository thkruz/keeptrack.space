/** The report lines that say which data a report was made from. */
import { formatCatalogSourceName, lastBurnMs } from '@keeptrack/plugin-api';
import type { ConjunctionAnalysisState } from '@keeptrack/plugin-api/analysis';
import { getCatalogProvenance, getElsetReceivedAt } from '@keeptrack/plugin-api/catalog';
import { Satellite } from 'ootk';
import { doc, fillDoc } from './report-i18n';

type CatalogInfo = NonNullable<ConjunctionAnalysisState['catalog']>;

const isoOrNull = (ms: number | null): string | null => (ms === null ? null : new Date(ms).toISOString());

/** The loaded catalog as the analysis state stores it, or null before one is loaded. */
export const catalogInfo = (): CatalogInfo | null => {
  const p = getCatalogProvenance();

  return p && { loadedAtIso: new Date(p.loadedAtMs).toISOString(), snapshotId: p.snapshotId, updatedAtIso: isoOrNull(p.updatedAtMs), isBundledCopy: p.isBundledCopy };
};

/** "loaded 2026-12-30T14:24:00.000Z, snapshot 1a2b3c4d5e6f": the catalog in one line. */
export const catalogText = (c: CatalogInfo, tr: typeof doc = doc): string => {
  const text = fillDoc(tr(c.isBundledCopy ? 'header.catalogBundled' : 'header.catalogLoaded'), { time: c.loadedAtIso });

  return c.snapshotId ? `${text}, ${fillDoc(tr('header.catalogSnapshot'), { id: c.snapshotId })}` : text;
};

/** "CelesTrak, received 2026-12-30T13:00:00.000Z"; without the time when it is not known. */
export const dataSourceText = (source: string | null | undefined, receivedIso: string | null | undefined, tr: typeof doc = doc): string => {
  const name = formatCatalogSourceName(source ?? '');

  return receivedIso ? `${name}, ${fillDoc(tr('header.received'), { time: receivedIso })}` : name;
};

/** The header lines for a report on one object. Only catalog satellites have a feed; other targets get none. */
export const dataSourceHeaderLines = (target: unknown, tr: typeof doc = doc): string => {
  if (!(target instanceof Satellite)) {
    return '';
  }
  const catalog = catalogInfo();
  const burnMs = lastBurnMs(target.sccNum);

  return `${burnMs === null ? '' : `${tr('header.validFrom')}: ${new Date(burnMs).toISOString()}\n`}${tr('header.dataSource')}: ${dataSourceText(target.source, getElsetReceivedAt(target)?.toISOString(), tr)}\n${catalog ? `${tr('header.catalog')}: ${catalogText(catalog, tr)}\n` : ''}`;
};
