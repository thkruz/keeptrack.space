// Codemod (Pro #671, package Q7b): two mechanical rewrites the Q1 codemod does not do.
//   - `import i18next from 'i18next'` becomes `import { i18next } from '@keeptrack/plugin-api'`;
//   - named imports from deep ootk modules ('@ootk/src/<dir>/<File>' or '@app/engine/ootk/src/...') become
//     '@ootk/src/main' (the barrel exports them); run plugin-api-imports.mjs afterwards, which turns main into 'ootk'
//     everywhere except node/bun-test-reachable files.
// usage: node scripts/codemods/plugin-api-q7b.mjs [--dry] <root...>
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path/posix';

const args = process.argv.slice(2);
const dry = args.includes('--dry');
const roots = args.filter((a) => !a.startsWith('--'));
const DEEP = /(import\s+(?:type\s+)?\{[^}]*\}\s+from\s+)'(?:@ootk\/src|@app\/engine\/ootk\/src)\/(?!main')[^']+'/gu;
const I18 = /import\s+i18next\s+from\s+'i18next';/gu;

const walk = (dir, out = []) => {
  for (const n of readdirSync(dir)) {
    if (n === 'node_modules' || n.startsWith('.')) {
      continue;
    }
    const p = path.join(dir, n);

    if (statSync(p).isDirectory()) {
      walk(p, out);
    } else if (/\.ts$/u.test(p) && !/\.d\.ts$|\.test\.ts$|__tests__/u.test(p)) {
      out.push(p);
    }
  }

  return out;
};
let changed = 0;

for (const f of roots.flatMap((r) => walk(r))) {
  const src = readFileSync(f, 'utf8');
  const out = src.replace(DEEP, "$1'@ootk/src/main'").replace(I18, "import { i18next } from '@keeptrack/plugin-api';");

  if (out !== src) {
    changed++;
    if (!dry) {
      writeFileSync(f, out);
    }
  }
}
console.log(`${dry ? '[dry] ' : ''}files changed: ${changed}`);
