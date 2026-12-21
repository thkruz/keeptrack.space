// Codemod (plugin API 2.0.0 boundary): move first-party-only names from '@keeptrack/plugin-api' to
// '@keeptrack/plugin-api/internal'.
//
// The public facade no longer exports PluginRegistry or ServiceLocator, and its keepTrackApi omits the registry
// administration members (getPluginByName, getPluginList, unregisterAllPlugins). This script rewrites every import of
// those names in first-party plugin code (source and tests):
//   - PluginRegistry, ServiceLocator: always move to '@keeptrack/plugin-api/internal'.
//   - keepTrackApi, KeepTrackApi: move only when the file calls an administration member on keepTrackApi.
// Every other specifier stays on the facade. Merges into an existing '/internal' import, keeps `type` modifiers, and
// drops a facade import left empty. Re-runnable: a second run changes nothing. Run `biome check --write` afterwards
// to sort the imports.
//
// usage: node scripts/codemods/plugin-api-internal.mjs [--dry] [root...]   (default roots: src/plugins src/plugins-pro)
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const { parse } = createRequire(import.meta.url)('@babel/parser');
const args = process.argv.slice(2);
const dry = args.includes('--dry');
const roots = args.filter((a) => !a.startsWith('--'));

if (roots.length === 0) {
  roots.push('src/plugins', 'src/plugins-pro');
}
const FACADE = '@keeptrack/plugin-api';
const INTERNAL = '@keeptrack/plugin-api/internal';
const ALWAYS = new Set(['PluginRegistry', 'ServiceLocator']);
const ADMIN_ONLY = new Set(['keepTrackApi', 'KeepTrackApi']);
const ADMIN_USE = /\bkeepTrackApi\s*\.\s*(?:getPluginByName|getPluginList|unregisterAllPlugins)\b/u;

function walk(dir, out) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = `${dir}/${e.name}`;

    if (e.isDirectory()) {
      if (e.name !== 'node_modules' && e.name !== 'dist' && !e.name.startsWith('.')) {
        walk(p, out);
      }
    } else if (/\.tsx?$/u.test(e.name) && !e.name.endsWith('.d.ts')) {
      out.push(p);
    }
  }
}

/** Source text of one specifier, with an inline `type ` prefix when the declaration is `import type`. */
function specText(text, decl, sp) {
  const raw = text.slice(sp.start, sp.end);

  return decl.importKind === 'type' && sp.importKind !== 'type' ? `type ${raw}` : raw;
}

const files = [];

for (const r of roots) {
  walk(r, files);
}
const moved = new Map();
let changedFiles = 0;

for (const file of files) {
  const text = readFileSync(file, 'utf8');

  if (!text.includes(`'${FACADE}'`)) {
    continue;
  }
  const body = parse(text, { sourceType: 'module', plugins: ['typescript', 'decorators-legacy'] }).program.body;
  const imports = body.filter((s) => s.type === 'ImportDeclaration');
  const adminUse = ADMIN_USE.test(text);
  const shouldMove = (name) => ALWAYS.has(name) || (adminUse && ADMIN_ONLY.has(name));
  const edits = [];
  const toInternal = [];

  for (const decl of imports) {
    if (decl.source.value !== FACADE) {
      continue;
    }
    const named = decl.specifiers.filter((sp) => sp.type === 'ImportSpecifier');
    const move = named.filter((sp) => shouldMove(sp.imported.name ?? sp.imported.value));

    if (move.length === 0) {
      continue;
    }
    for (const sp of move) {
      const name = sp.imported.name ?? sp.imported.value;

      moved.set(name, (moved.get(name) ?? 0) + 1);
      toInternal.push(specText(text, decl, sp));
    }
    const keep = decl.specifiers.filter((sp) => !move.includes(sp));

    if (keep.length === 0) {
      // Remove the whole declaration (and its trailing newline).
      const end = text[decl.end] === '\n' ? decl.end + 1 : text.slice(decl.end, decl.end + 2) === '\r\n' ? decl.end + 2 : decl.end;

      edits.push({ start: decl.start, end, insert: '' });
    } else {
      const typeKw = decl.importKind === 'type' ? 'type ' : '';
      const list = keep.map((sp) => text.slice(sp.start, sp.end)).join(', ');

      edits.push({ start: decl.start, end: decl.end, insert: `import ${typeKw}{ ${list} } from '${FACADE}';` });
    }
  }
  if (toInternal.length === 0) {
    continue;
  }
  const existing = imports.find((d) => d.source.value === INTERNAL && d.importKind !== 'type' && d.specifiers.every((sp) => sp.type === 'ImportSpecifier'));

  if (existing) {
    const have = existing.specifiers.map((sp) => text.slice(sp.start, sp.end));
    const all = [...new Set([...have, ...toInternal])];

    edits.push({ start: existing.start, end: existing.end, insert: `import { ${all.join(', ')} } from '${INTERNAL}';` });
  } else {
    const allType = toInternal.every((x) => x.startsWith('type '));
    const list = allType ? toInternal.map((x) => x.slice(5)) : toInternal;
    const line = `import ${allType ? 'type ' : ''}{ ${[...new Set(list)].join(', ')} } from '${INTERNAL}';\n`;
    // Insert after the last import so the result parses; biome sorts it afterwards.
    const last = imports[imports.length - 1];
    const at = text[last.end] === '\n' ? last.end + 1 : text.slice(last.end, last.end + 2) === '\r\n' ? last.end + 2 : last.end;
    const lastEdit = edits.find((e) => e.start === last.start);

    if (lastEdit && lastEdit.insert === '') {
      lastEdit.insert = line;
    } else {
      edits.push({ start: at, end: at, insert: line });
    }
  }
  edits.sort((a, b) => b.start - a.start || b.end - a.end);
  let out = text;

  for (const e of edits) {
    out = out.slice(0, e.start) + e.insert + out.slice(e.end);
  }
  if (out !== text) {
    changedFiles++;
    if (!dry) {
      writeFileSync(file, out);
    }
  }
}

const counts = [...moved].map(([n, c]) => `${n}=${c}`).join(' ') || 'none';

process.stdout.write(`plugin-api-internal: scanned ${files.length} files, ${dry ? 'would change' : 'changed'} ${changedFiles}; specifiers moved: ${counts}\n`);
