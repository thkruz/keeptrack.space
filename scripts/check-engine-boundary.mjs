// Engine boundary gate: no file under src/engine may import app code (Pro #672).
// The Biome rule biome-plugins/engine-no-app-imports.grit reports the same at lint time; this script is the
// standalone check that release:check runs. Exit 1 and list the offending imports if any are found.
// usage: node scripts/check-engine-boundary.mjs
import { execSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path/posix';

const files = execSync('git ls-files src/engine', { maxBuffer: 1e8 }).toString().split('\n')
  .filter((f) => /\.ts$/u.test(f) && existsSync(f) && !/__tests__|\.test\.ts|\.spec\.ts|\/ootk\//u.test(f));
const re = /(?:from|import)\s*\(?\s*['"]([^'"]+)['"]/gu;
const appAliases = /^@(?:plugins-pro|plugins-external|wallpapers|keeptrack\/plugin-api)(?:\/|$)/u;
const offenders = [];

for (const f of files) {
  for (const m of readFileSync(f, 'utf8').matchAll(re)) {
    const spec = m[1];
    let target;

    if (spec.startsWith('@app/')) {
      target = `src/${spec.slice(5)}`;
    } else if (spec.startsWith('.')) {
      target = path.join(path.dirname(f), spec);
    } else if (appAliases.test(spec)) {
      target = spec;
    } else {
      continue;
    }
    if (!target.startsWith('src/engine/')) {
      offenders.push(`${f}: ${spec}`);
    }
  }
}
if (offenders.length > 0) {
  process.stderr.write(`Engine imports app code (${offenders.length}):\n${offenders.join('\n')}\n`);
  process.exit(1);
}
process.stdout.write(`engine boundary ok (${files.length} files)\n`);
