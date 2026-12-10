// Codemod (Pro #671, package Q1): rewrite first-party plugin imports to the public facade.
// For each non-test .ts file under the given roots (src/plugins, src/plugins-pro):
//   - named imports whose source module + original name is re-exported by @keeptrack/plugin-api move into
//     one merged `import ... from '@keeptrack/plugin-api'` (mixed statements are split);
//   - '@ootk/src/main' and '@app/engine/ootk/src/main' become 'ootk' (same file in tsconfig/vitest/webpack);
//   - '@app/plugin-api' becomes '@keeptrack/plugin-api'.
// Type-only facade exports move only when the import is type-only. Statements with default or namespace
// bindings are left alone. Run biome afterwards (it sorts and formats).
// Uses @babel/parser (TypeScript 7 ships no JS API).
// usage: node scripts/codemods/plugin-api-imports.mjs [--dry] [--list out.txt] <root...>
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path/posix';

import { declaresOnlyType } from './type-decl.mjs';

const { parse } = createRequire(import.meta.url)('@babel/parser');

const parseTs = (code) => parse(code, { sourceType: 'module', plugins: ['typescript', 'decorators-legacy'] }).program.body;

const args = process.argv.slice(2);
const dry = args.includes('--dry');
const listIdx = args.indexOf('--list');
const listOut = listIdx >= 0 ? args[listIdx + 1] : null;
// --with-mocks: also convert imports of modules a same-feature test vi.mock()s, and add a facade overlay to that test
// (see addFacadeOverlays) so the mock still reaches the plugin code through the facade.
const withMocks = args.includes('--with-mocks');
const roots = args.filter((a, i) => !a.startsWith('--') && i !== listIdx + 1);
const FACADE = '@keeptrack/plugin-api';
/** Render one merged import; all-type lists become `import type`. */
const render = (list, mod) => {
  const uniq = [...new Set(list)];
  const allType = uniq.every((x) => x.startsWith('type '));

  return `import ${allType ? 'type ' : ''}{ ${uniq.map((x) => (allType ? x.slice(5) : x)).join(', ')} } from '${mod}';
`;
};
const FACADE_ENTRY = 'src/plugin-api/index.ts';
// Facade subpaths: specifier -> entry file. Names they export import from the subpath, not the root.
const SUBPATHS = new Map([
  ['@keeptrack/plugin-api/storage', 'src/plugin-api/storage.ts'],
  ['@keeptrack/plugin-api/catalog', 'src/plugin-api/catalog.ts'],
  ['@keeptrack/plugin-api/analysis', 'src/plugin-api/analysis.ts'],
  ['@keeptrack/plugin-api/rendering', 'src/plugin-api/rendering.ts'],
]);
// Old re-export shims: [file, name] -> canonical [file, name] the facade lists.
const CANON = new Map([
  ['src/engine/utils/persistence-manager.ts#PersistenceManager', 'src/engine/persistence/persistence-manager.ts#PersistenceManager'],
  ['src/engine/utils/persistence-manager.ts#StorageKey', 'src/engine/persistence/storage-key.ts#StorageKey'],
  ['src/engine/persistence/index.ts#PersistenceManager', 'src/engine/persistence/persistence-manager.ts#PersistenceManager'],
  ['src/engine/persistence/index.ts#StorageKey', 'src/engine/persistence/storage-key.ts#StorageKey'],
]);
const OOTK_MAIN = 'src/engine/ootk/src/main.ts';
const OOTK_SPECS = new Set(['@ootk/src/main', '@app/engine/ootk/src/main', 'ootk']);
const FACADE_SPECS = new Set([FACADE, '@app/plugin-api']);
const ALIASES = [
  ['@app/', 'src/'],
  ['@ootk/', 'src/engine/ootk/'],
  ['@plugins-pro/', 'src/plugins-pro/'],
  ['@plugins-external/', 'src/plugins-external/'],
];

/** Resolve a specifier from `fromFile` to an existing repo-relative file, or null. */
function resolveFile(fromFile, spec) {
  if (spec === FACADE || spec === '@app/plugin-api') {
    return FACADE_ENTRY;
  }
  if (spec === 'ootk') {
    return OOTK_MAIN;
  }
  let base = null;

  if (spec.startsWith('.')) {
    base = path.join(path.dirname(fromFile), spec);
  } else {
    for (const [alias, dir] of ALIASES) {
      if (spec.startsWith(alias)) {
        base = dir + spec.slice(alias.length);
        break;
      }
    }
  }
  if (base === null) {
    return null;
  }
  for (const c of [base, `${base}.ts`, `${base}.tsx`, `${base}/index.ts`]) {
    if (existsSync(c) && statSync(c).isFile()) {
      return c;
    }
  }

  return null;
}

/** Map of facade exported name -> { file, orig, type }. Follows `export *`. */
function loadFacade(entry, seen = new Set()) {
  const map = new Map();

  if (seen.has(entry)) {
    return map;
  }
  seen.add(entry);
  for (const st of parseTs(readFileSync(entry, 'utf8'))) {
    if (!st.source || (st.type !== 'ExportNamedDeclaration' && st.type !== 'ExportAllDeclaration')) {
      continue;
    }
    const file = resolveFile(entry, st.source.value);

    if (!file) {
      continue;
    }
    if (st.type === 'ExportAllDeclaration') {
      for (const [k, v] of loadFacade(file, seen)) {
        map.set(k, v);
      }
      continue;
    }
    for (const el of st.specifiers) {
      map.set(el.exported.name, {
        file,
        orig: el.local.name,
        type: st.exportKind === 'type' || el.exportKind === 'type',
      });
    }
  }

  return map;
}

function walk(dir, out) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = `${dir}/${e.name}`;

    if (e.isDirectory()) {
      // offline-scenario-creator is a standalone tsx/bun CLI whose tsconfig has no @keeptrack/plugin-api path: leave it alone.
      if (e.name !== 'node_modules' && e.name !== '__tests__' && e.name !== 'offline-scenario-creator') {
        walk(p, out);
      }
    } else if (/\.ts$/u.test(e.name) && !/\.(?:test|spec|d)\.ts$/u.test(e.name)) {
      out.push(p);
    }
  }
}

/** The plugin's own top-level folder (src/plugins/x), or undefined. */
function ownFolder(file) {
  return /^(src\/plugins(?:-pro)?\/[^/]+)\//u.exec(file)?.[1];
}

/** Range to delete for a whole statement, including its line break. */
function stmtRange(text, st) {
  let end = st.end;

  if (text[end] === '\r') {
    end++;
  }
  if (text[end] === '\n') {
    end++;
  }

  return { start: st.start, end };
}

const declCache = new Map();

const sameFeatureMap = JSON.parse(readFileSync('biome-plugins/first-party-plugin-api-exceptions.json', 'utf8')).proToOss?.sameFeature ?? {};

/** True when plugin folders a and b (base names) are the same feature: equal, or an explicit Pro -> OSS pair (either order). */
const sameFeatureFolders = (a, b) => a === b || (sameFeatureMap[a] ?? []).includes(b) || (sameFeatureMap[b] ?? []).includes(a);


/** True when `file` declares `name` only as an interface or type alias, so a plain import of it is type-only. */
function isTypeDecl(file, name) {
  const key = `${file}#${name}`;

  if (!declCache.has(key)) {
    declCache.set(key, declaresOnlyType(readFileSync(file, 'utf8'), name));
  }

  return declCache.get(key);
}

const facade = loadFacade(FACADE_ENTRY);
const reverse = new Map(); // "file#orig" -> [{ name, type }]

for (const [name, v] of facade) {
  if (v.file === OOTK_MAIN) {
    continue; // ootk-origin names go to 'ootk' instead
  }
  const key = `${v.file}#${v.orig}`;

  reverse.set(key, [...(reverse.get(key) ?? []), { name, type: v.type, mod: FACADE }]);
}
for (const [mod, entry] of SUBPATHS) {
  for (const [name, v] of loadFacade(entry)) {
    const key = `${v.file}#${v.orig}`;

    reverse.set(key, [{ name, type: v.type, mod }, ...(reverse.get(key) ?? [])]);
  }
}

// Modules a plugin folder's tests replace with vi.mock: the facade re-export would bypass the mock (the facade
// is already loaded by test setup), so names from those modules stay as direct imports in that folder.
// Web worker bundles must not pull the facade (tipAndCueWorker grew to 6.2 MB when it imported it).
const WORKER_KEEP = /(?:tip-and-cue\/(?:tipAndCueWorker|tip-and-cue-prefilter)|eclipse-solar-analysis\/eclipseWorker|overflight\/overflightWorker|site-access-search\/siteAccessWorker|transit-finder\/transitFinderWorker|best-pass\/best-pass-calculator|proximity-ops\/proximity-ops-core|toca-poca-plugin\/toca-poca-core)\.ts$/u;

/** True when a test of the same feature (OSS folder x, Pro folder x or x-*) mocks `target`. */
function isMockedFor(file, target) {
  const base = (p) => p.split('/').pop();
  const mine = base(ownFolder(file) ?? '');

  for (const [folder, set] of mocked) {
    const other = base(folder);

    if (set.has(target) && sameFeatureFolders(other, mine)) {
      return true;
    }
  }

  return false;
}
const mocked = new Map(); // plugin folder -> Set of resolved files
const mockCalls = []; // { testFile, own, target, spec }
const overlays = new Map(); // testFile -> Map(spec -> Map(facadeName -> originalName))
const testFiles = [];

function walkTests(dir) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = `${dir}/${e.name}`;

    if (e.isDirectory()) {
      if (e.name !== 'node_modules') {
        walkTests(p);
      }
    } else if (/\.(?:test|spec)\.ts$/u.test(e.name)) {
      testFiles.push(p);
    }
  }
}
for (const r of ['src/plugins', 'src/plugins-pro']) {
  walkTests(r);
}
for (const tf of testFiles) {
  const own = ownFolder(tf);

  for (const m of readFileSync(tf, 'utf8').matchAll(/vi\.(?:mock|doMock)\(\s*['"]([^'"]+)['"]/gu)) {
    const target = resolveFile(tf, m[1]);

    if (own && target) {
      mocked.set(own, (mocked.get(own) ?? new Set()).add(target));
      mockCalls.push({ testFile: tf, own, target, spec: m[1] });
    }
  }
}

// Source files reached from the node-test / bun-test lists keep `@ootk/src/main`: bun does not read the tsconfig `ootk`
// path. The facade itself imports without a DOM (lazy draggabilly, guarded material-select), so they may use it.
const nodeProtected = new Set();
const listed = (list) => [
  ...JSON.parse(readFileSync(`test/${list}`, 'utf8')),
  ...(existsSync(`src/plugins-pro/${list}`) ? JSON.parse(readFileSync(`src/plugins-pro/${list}`, 'utf8')).map((f) => `src/plugins-pro/${f}`) : []),
];
const nodeTests = [...listed('node-test-files.json'), ...listed('bun-test-files.json')].filter((f) => f.startsWith('src/') && existsSync(f));
const seenNode = new Set();
const queue = [...nodeTests];
// Static imports and re-exports only: dynamic import() is not evaluated when the test loads.
const IMPORT_SPEC_RE = /\bfrom\s*['"]([^'"\n]+)['"]/gu;

while (queue.length > 0) {
  const f = queue.pop();

  for (const m of readFileSync(f, 'utf8').matchAll(IMPORT_SPEC_RE)) {
    const t = resolveFile(f, m[1]);

    if (t?.startsWith('src/') && !seenNode.has(t) && !nodeTests.includes(t)) {
      seenNode.add(t);
      if (t.startsWith('src/plugins/') || t.startsWith('src/plugins-pro/')) {
        nodeProtected.add(t);
      }
      queue.push(t);
    }
  }
}

/** Remember that every same-feature test mocking `target` must overlay `facadeName` -> `orig` on the facade. */
function noteOverlay(file, target, facadeName, orig, mod) {
  const mine = ownFolder(file)?.split('/').pop() ?? '';

  for (const c of mockCalls) {
    const other = c.own.split('/').pop();

    if (c.target === target && sameFeatureFolders(other, mine)) {
      const byMod = overlays.get(c.testFile) ?? new Map();
      const bySpec = byMod.get(mod) ?? new Map();
      const names = bySpec.get(c.spec) ?? new Map();

      names.set(facadeName, orig);
      bySpec.set(c.spec, names);
      byMod.set(mod, bySpec);
      overlays.set(c.testFile, byMod);
    }
  }
}

const files = [];

for (const r of roots) {
  walk(r, files);
}
const touched = [];

for (const file of files) {
  const text = readFileSync(file, 'utf8');
  let body;

  try {
    body = parseTs(text);
  } catch {
    console.error(`parse failed, skipped: ${file}`);
    continue;
  }
  const edits = [];
  const facadeSpecs = [];
  const ootkSpecs = [];
  let facadeAt = -1;
  let ootkAt = -1;
  let facadeTouched = false;
  let ootkTouched = false;
  const facadeDrops = [];
  const subSpecs = new Map(); // subpath module -> specifiers
  const subDrops = [];
  let subAt = -1;
  let subTouched = false;
  const ootkDrops = [];
  // Bun does not read the tsconfig `ootk` path (bare 'ootk' is not found), so bun/node-test files keep the alias.
  const ootkMod = nodeProtected.has(file) ? '@ootk/src/main' : 'ootk';

  for (const st of body) {
    if (st.type !== 'ImportDeclaration') {
      continue;
    }
    const spec = st.source.value;
    const simple = st.specifiers.length > 0 && st.specifiers.every((s) => s.type === 'ImportSpecifier');

    if (!simple) {
      continue;
    }
    const stmtType = st.importKind === 'type';
    const fmt = (el, nameOverride) => {
      const orig = nameOverride ?? el.imported.name ?? el.imported.value;
      const local = el.local.name;
      const t = stmtType || el.importKind === 'type' ? 'type ' : '';

      return `${t}${orig === local ? orig : `${orig} as ${local}`}`;
    };

    if (OOTK_SPECS.has(spec)) {
      ootkAt = ootkAt < 0 ? st.start : ootkAt;
      ootkTouched ||= spec !== ootkMod;
      ootkSpecs.push(...st.specifiers.map((el) => fmt(el)));
      ootkDrops.push(stmtRange(text, st));
      continue;
    }
    if (SUBPATHS.has(spec)) {
      subAt = subAt < 0 ? st.start : subAt;
      subSpecs.set(spec, [...(subSpecs.get(spec) ?? []), ...st.specifiers.map((el) => fmt(el))]);
      subDrops.push(stmtRange(text, st));
      continue;
    }
    if (FACADE_SPECS.has(spec)) {
      facadeAt = facadeAt < 0 ? st.start : facadeAt;
      facadeTouched ||= spec !== FACADE;
      facadeSpecs.push(...st.specifiers.map((el) => fmt(el)));
      facadeDrops.push(stmtRange(text, st));
      continue;
    }
    const target = resolveFile(file, spec);

    const mockedHere = Boolean(target) && isMockedFor(file, target);

    if (!target || WORKER_KEEP.test(file) || (mockedHere && !withMocks)) {
      continue;
    }
    const keep = [];
    const take = [];
    let subTaken = 0;

    for (const el of st.specifiers) {
      const orig = el.imported.name ?? el.imported.value;
      const isType = stmtType || el.importKind === 'type';
      const canon = CANON.get(`${target}#${orig}`) ?? `${target}#${orig}`;
      const pick = reverse.get(canon)?.find((c) => !c.type || isType || isTypeDecl(target, orig));
      const forceType = pick?.type && !isType;

      if (pick) {
        if (mockedHere && !pick.type && !isType && !isTypeDecl(target, orig)) {
          noteOverlay(file, target, pick.name, orig, pick.mod);
        }
        const one = forceType ? `type ${fmt(el, pick.name)}` : fmt(el, pick.name);

        if (pick.mod === FACADE) {
          take.push(one);
        } else {
          subSpecs.set(pick.mod, [...(subSpecs.get(pick.mod) ?? []), one]);
          subTouched = true;
          subAt = subAt < 0 ? st.start : subAt;
          subTaken++;
        }
      } else {
        keep.push(el);
      }
    }
    if (take.length === 0 && subTaken === 0) {
      continue;
    }
    if (take.length > 0) {
      facadeAt = facadeAt < 0 ? st.start : facadeAt;
      facadeTouched = true;
      facadeSpecs.push(...take);
    }
    if (keep.length === 0) {
      edits.push({ ...stmtRange(text, st), text: '' });
    } else {
      const names = keep.map((el) => text.slice(el.start, el.end)).join(', ');

      edits.push({ start: st.start, end: st.end, text: `import ${stmtType ? 'type ' : ''}{ ${names} } from '${spec}';` });
    }
  }
  if (ootkTouched) {
    edits.push(...ootkDrops.map((r) => ({ ...r, text: '' })));
    edits.push({ start: ootkAt, end: ootkAt, text: render(ootkSpecs, ootkMod) });
  }
  if (subTouched) {
    edits.push(...subDrops.map((r) => ({ ...r, text: '' })));
    for (const [mod, list] of subSpecs) {
      edits.push({ start: subAt, end: subAt, text: render(list, mod) });
    }
  }
  if (facadeTouched) {
    edits.push(...facadeDrops.map((r) => ({ ...r, text: '' })));
    edits.push({ start: facadeAt, end: facadeAt, text: render(facadeSpecs, FACADE) });
  }
  if (edits.length === 0) {
    continue;
  }
  // Apply back to front; inserts (start === end) go before a deletion that starts at the same offset.
  edits.sort((a, b) => b.start - a.start || (b.end - b.start) - (a.end - a.start));
  let out = text;

  for (const e of edits) {
    out = out.slice(0, e.start) + e.text + out.slice(e.end);
  }
  if (out !== text) {
    touched.push(file);
    if (!dry) {
      writeFileSync(file, out);
    }
  }
}

/** Add one vi.mock per facade module (root or subpath) to each test whose mocked module's names now flow through it. */
function addFacadeOverlays() {
  const done = [];

  for (const [testFile, byMod] of overlays) {
    let text = readFileSync(testFile, 'utf8');
    let wrote = false;

    for (const [mod, bySpec] of byMod) {
      if (text.includes(`vi.mock('${mod}'`)) {
        console.error(`overlay skipped (${mod} already mocked): ${testFile}`);
        continue;
      }
      const body = parseTs(text);
      let at = -1;

      for (const st of body) {
        const call = st.type === 'ExpressionStatement' ? st.expression : null;
        const lit = call?.type === 'CallExpression' ? call.arguments[0] : null;

        if (lit && /^vi.(?:mock|doMock)$/u.test(text.slice(call.callee.start, call.callee.end))) {
          if (bySpec.has(lit.value) || lit.value === FACADE) {
            at = Math.max(at, st.end);
          }
        }
      }
      if (at < 0) {
        console.error(`overlay: mock statement not found at top level: ${testFile}`);
        continue;
      }
      const items = [...bySpec].map(([spec, names]) => {
        const map = [...names].map(([k, v]) => `${k}: '${v}'`).join(', ');

        return `    [await import('${spec}'), { ${map} }],`;
      });
      const block = `

// The facade re-exports these from the mocked module; overlay the mock so plugin code importing through
// '${mod}' still sees it (test/environment/facade-overlay.ts).
vi.mock('${mod}', async (importOriginal) => {
  const { overlayFacade } = await import('@test/environment/facade-overlay');

  return overlayFacade(await importOriginal<object>(), [
${items.join('\n')}
  ]);
});`;

      text = text.slice(0, at) + block + text.slice(at);
      wrote = true;
    }
    if (wrote) {
      done.push(testFile);
      if (!dry) {
        writeFileSync(testFile, text);
      }
    }
  }
  console.log(`${dry ? '[dry] ' : ''}tests with facade overlay: ${done.length}`);
}
if (withMocks) {
  addFacadeOverlays();
}

if (listOut) {
  writeFileSync(listOut, `${touched.join('\n')}\n`);
}
console.log(`${dry ? '[dry] ' : ''}files changed: ${touched.length}`);
