/**
 * Refresh public/tle/vimpel.json, the JSC Vimpel catalog used offline and when the API cannot be reached.
 * build/release-prep.ts does the same for every release.
 *
 * Usage:
 *   npx tsx scripts/fetch-vimpel.ts
 */
import { writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { downloadVimpel, OFFLINE_VIMPEL_PATH, serialize } from '../build/lib/offline-vimpel';

const entries = await downloadVimpel();

writeFileSync(resolve(dirname(fileURLToPath(import.meta.url)), '..', OFFLINE_VIMPEL_PATH), serialize(entries), 'utf8');
console.log(`Saved ${entries.length} objects to ${OFFLINE_VIMPEL_PATH}`);
