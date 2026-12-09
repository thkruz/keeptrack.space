// Codemod (Pro #671, package Q2a): `ServiceLocator.getX(` -> `keepTrackApi.getX(` in plugin source files.
// keepTrackApi's getters are lazy wrappers over ServiceLocator, so spyOn(ServiceLocator, ...) in tests still applies.
// Drops the ServiceLocator import when nothing else uses it and adds `keepTrackApi` from '@app/keepTrackApi' when it
// is not imported yet; run plugin-api-imports.mjs afterwards to move that import onto the facade, then biome.
// usage: node scripts/codemods/plugin-service-locator.mjs [--dry] <root...>
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const { parse } = createRequire(import.meta.url)('@babel/parser');
const args = process.argv.slice(2);
const dry = args.includes('--dry');
const roots = args.filter((a) => !a.startsWith('--'));
// Getters keepTrackApi exposes (src/keepTrackApi.ts).
const GETTERS = [
  'SoundManager',
  'Renderer',
  'Scene',
  'CatalogManager',
  'SensorManager',
  'UiManager',
  'InputManager',
  'GroupsManager',
  'TimeManager',
  'OrbitManager',
  'ColorSchemeManager',
  'DotsManager',
  'LineManager',
  'HoverManager',
  'MainCamera',
  'SatLabelManager',
  'MeshManager',
  'ViewportManager',
].map((n) => `get${n}`);
const CALL_RE = new RegExp(`\\bServiceLocator\\.(${GETTERS.join('|')})\\(`, 'gu');

function walk(dir, out) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = `${dir}/${e.name}`;

    if (e.isDirectory()) {
      if (e.name !== 'node_modules' && e.name !== '__tests__' && e.name !== 'offline-scenario-creator') {
        walk(p, out);
      }
    } else if (/\.ts$/u.test(e.name) && !/\.(?:test|spec|d)\.ts$/u.test(e.name)) {
      out.push(p);
    }
  }
}

/** True when a test beside the file vi.mocks service-locator: the file must keep calling ServiceLocator directly. */
function mocksServiceLocator(file) {
  const dir = `${file.slice(0, file.lastIndexOf('/'))}/__tests__`;

  return existsSync(dir) && readdirSync(dir).some((n) => /\.test\.ts$/u.test(n)
    && /vi\.mock\(\s*['"][^'"]*service-locator['"]/u.test(readFileSync(`${dir}/${n}`, 'utf8')));
}

const files = [];

for (const r of roots) {
  walk(r, files);
}
let changed = 0;

for (const file of files) {
  const text = readFileSync(file, 'utf8');

  if (!text.includes('ServiceLocator.get') || mocksServiceLocator(file)) {
    continue;
  }
  const body = parse(text, { sourceType: 'module', plugins: ['typescript', 'decorators-legacy'] }).program.body;
  const imports = body.filter((s) => s.type === 'ImportDeclaration');
  const slImport = imports.find((s) => /service-locator'$/u.test(`${s.source.value}'`) && s.specifiers.some((sp) => sp.local.name === 'ServiceLocator'));

  if (!slImport || slImport.specifiers.some((sp) => sp.type !== 'ImportSpecifier')) {
    continue;
  }
  const hasApi = imports.some((s) => s.specifiers.some((sp) => sp.local.name === 'keepTrackApi'));

  if (!hasApi && /\bkeepTrackApi\b/u.test(text)) {
    continue; // a non-import binding of that name
  }
  const before = text.slice(0, slImport.start);
  const after = text.slice(slImport.end);
  const rewrite = (s) => s.replace(CALL_RE, 'keepTrackApi.$1(');
  const newBefore = rewrite(before);
  const newAfter = rewrite(after);
  const rest = `${newBefore}${newAfter}`;
  const stillUsed = /\bServiceLocator\b/u.test(rest);
  const keep = slImport.specifiers.filter((sp) => sp.local.name !== 'ServiceLocator' || stillUsed).map((sp) => text.slice(sp.start, sp.end));
  const lines = [];

  if (keep.length > 0) {
    lines.push(`import { ${keep.join(', ')} } from '${slImport.source.value}';`);
  }
  if (!hasApi) {
    lines.push("import { keepTrackApi } from '@app/keepTrackApi';");
  }
  let end = slImport.end;

  if (lines.length === 0 && text[end] === '\r') {
    end++;
  }
  if (lines.length === 0 && text[end] === '\n') {
    end++;
  }
  const out = newBefore + lines.join('\n') + text.slice(end).replace(CALL_RE, 'keepTrackApi.$1(');

  if (out !== text) {
    changed++;
    if (!dry) {
      writeFileSync(file, out);
    }
  }
}
console.log(`${dry ? '[dry] ' : ''}files changed: ${changed}`);
