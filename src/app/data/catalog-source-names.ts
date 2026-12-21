import { t7e } from '@app/engine/locales/keys';
import { CatalogSource } from '@ootk/src/main';

const SOURCE_DISPLAY_NAMES: Readonly<Record<string, string>> = Object.freeze({
  [CatalogSource.USSF]: 'USSF',
  [CatalogSource.CELESTRAK]: 'CelesTrak',
  [CatalogSource.CELESTRAK_SUP]: 'CelesTrak Supplemental',
  [CatalogSource.UNIV_OF_MICH]: 'University of Michigan',
  [CatalogSource.CALPOLY]: 'Cal Poly',
  [CatalogSource.NUSPACE]: 'NuSpace',
  [CatalogSource.VIMPEL]: 'Vimpel',
  [CatalogSource.SATNOGS]: 'SatNOGS',
  [CatalogSource.TLE_TXT]: 'TLE.txt',
  [CatalogSource.EXTRA_JSON]: 'extra.json',
});

/** Display name for a catalog source id; empty or `unknown` sources give the localized "not recorded" text. */
export function catalogSourceDisplayName(source: string): string {
  if (!source || source.trim().toLowerCase() === 'unknown') {
    return t7e('satInfoBox.Source.notRecorded' as Parameters<typeof t7e>[0]);
  }

  return SOURCE_DISPLAY_NAMES[source] ?? source;
}
