/**
 * Refresh public/tle/tle.json, the satellite catalog used offline and when the API cannot be reached.
 * build/release-prep.ts does the same for every release. Needs KEEPTRACK_API_KEY in the environment or in .env.
 *
 * Usage:
 *   npx tsx scripts/fetch-tle.ts
 */
import { writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readEnvFileVar } from '../build/lib/dev-api-key';
import { API_KEY_VAR, downloadCatalog, OFFLINE_CATALOG_PATH } from '../build/lib/offline-catalog';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const entries = await downloadCatalog(process.env[API_KEY_VAR] || readEnvFileVar(resolve(root, '.env'), API_KEY_VAR));

writeFileSync(resolve(root, OFFLINE_CATALOG_PATH), JSON.stringify(entries), 'utf8');
console.log(`Saved ${OFFLINE_CATALOG_PATH} (${entries.length} objects)`);
