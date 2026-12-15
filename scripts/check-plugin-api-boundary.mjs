// Plugin API boundary count (Pro #671): first-party plugins should import only @keeptrack/plugin-api, ootk and
// their own folder. Counts every other import in src/plugins and src/plugins-pro, minus the reviewed exceptions in
// biome-plugins/first-party-plugin-api-exceptions.json. The Biome rule first-party-plugin-api-imports.grit warns
// on the same imports at lint time (but cannot resolve relative escapes or the exceptions).
// Exits 1 on any non-exempt violation (release gate, Pro #671 Q8) and on an exception entry without a reason.
// Plugin API 2.0 (Pro #594): a deep import of the settings, camera, time or viewport manager implementation is a
// violation no exception can cover, and so is plugin code (src/plugins-external included) that reads the
// `settingsManager` global or `window.settingsManager` instead of importing the read-only view from the facade.
// usage: node scripts/check-plugin-api-boundary.mjs [--summary] [--json] [--max N]
import { existsSync, readdirSync, readFileSync, realpathSync } from 'node:fs';
import path from 'node:path/posix';
import { fileURLToPath } from 'node:url';

const ROOTS = ['src/plugins', 'src/plugins-pro'];
const SKIP_FILE = /__tests__|node_modules|\.test\.ts$|\.spec\.ts$|\.d\.ts$/u;
const FACADE = /^@keeptrack\/plugin-api(?:\/[\w./-]+)?$/u;
const IMPORT_RE = /(?<![\w$.'"-])(?:\bfrom\s*|\bimport\s*\(?\s*|\brequire\(\s*)['"]([^'"\n]+)['"]/gu;
/** Manager implementations plugins reach only through the read-only views and commands of the facade. */
const MANAGER_MODULES = ['src/settings/settings', 'src/engine/camera/camera', 'src/engine/core/time-manager', 'src/engine/rendering/viewport-manager', 'src/engine/rendering/viewport'];
const GLOBAL_ROOTS = [...['src/plugins', 'src/plugins-pro'], 'src/plugins-external'];
const GLOBAL_SKIP = /^src\/plugins-pro\/(?:scripts|docs)\//u;
const FACADE_SETTINGS_IMPORT = /import\s*\{[^}]*\bsettingsManager\b[^}]*\}\s*from\s*['"]@keeptrack\/plugin-api['"]/u;
const ALIASES = [
  ['@app/', 'src/'],
  ['@plugins-pro/', 'src/plugins-pro/'],
  ['@plugins-external/', 'src/plugins-external/'],
];

/** Convert a path glob (** and *) to a RegExp. */
export function globToRegExp(glob) {
  const body = glob
    .replace(/[.+^${}()|[\]\\]/gu, '\\$&')
    .replace(/\*\*/gu, '\u0000')
    .replace(/\*/gu, '[^/]*')
    .replaceAll('\u0000', '.*');

  return new RegExp(`^${body}$`, 'u');
}

/** The plugin's own top-level folder, e.g. src/plugins/foo, or null for a file directly under the root. */
export function ownFolder(file) {
  const m = /^(src\/plugins(?:-pro)?\/[^/]+)\//u.exec(file);

  return m ? m[1] : null;
}

/** Resolve a specifier to a repo-relative path, or null when it is a bare (package or unknown alias) specifier. */
export function resolveSpecifier(file, spec) {
  if (spec.startsWith('.')) {
    return path.join(path.dirname(file), spec);
  }
  for (const [alias, dir] of ALIASES) {
    if (spec.startsWith(alias)) {
      return dir + spec.slice(alias.length);
    }
  }

  return null;
}

/** List exception entries that lack a non-empty reason (returns human-readable problems; empty when valid). */
export function validateExceptions(config) {
  const problems = [];
  const need = (label, entry) => {
    if (typeof entry?.reason !== 'string' || entry.reason.trim() === '') {
      problems.push(`${label} needs a non-empty "reason"`);
    }
  };

  (config.exemptPaths ?? []).forEach((e, i) => need(`exemptPaths[${i}] (${e.glob})`, e));
  (config.exemptSpecifiers ?? []).forEach((e, i) => need(`exemptSpecifiers[${i}] (${e.pattern})`, e));
  (config.exemptImports ?? []).forEach((e, i) => need(`exemptImports[${i}] (${e.file} ${e.pattern})`, e));
  for (const key of ['ossPairs', 'proToOss', 'proShared']) {
    if (config[key]) {
      need(key, config[key]);
    }
  }

  return problems;
}

/** Compile the exceptions config into matchers. */
export function loadExceptions(config) {
  return {
    paths: config.exemptPaths.map((e) => ({ re: globToRegExp(e.glob), reason: e.reason })),
    specifiers: config.exemptSpecifiers.map((e) => ({ re: new RegExp(e.pattern, 'u'), reason: e.reason })),
    imports: (config.exemptImports ?? []).map((e) => ({ file: globToRegExp(e.file), re: new RegExp(e.pattern, 'u'), reason: e.reason })),
    ossPairs: config.ossPairs?.pairs ?? {},
    ossPairsReason: config.ossPairs?.reason ?? 'OSS plugin pair',
    sameFeature: config.proToOss?.sameFeature ?? {},
    proToOssReason: config.proToOss?.reason ?? 'Pro to OSS same feature',
    sharedFolder: config.proShared?.folder ?? 'src/plugins-pro/shared',
    sharedReason: config.proShared?.reason ?? 'Pro shared',
  };
}

/** True when Pro folder `pro` may import OSS folder `oss` (same name, or an explicit pair in the exceptions map). */
function sameFeature(pro, oss, listed) {
  return pro === oss || (listed[pro] ?? []).includes(oss);
}

/**
 * Classify one import. Returns { status: 'ok' | 'exempt' | 'violation', reason }.
 * `ex` comes from loadExceptions.
 */
export function classify(file, spec, ex) {
  if (FACADE.test(spec) || spec === 'ootk') {
    return { status: 'ok', reason: 'facade' };
  }
  const pathExempt = ex.paths.find((p) => p.re.test(file));

  if (pathExempt) {
    return { status: 'exempt', reason: pathExempt.reason };
  }
  // Plugin code (not the exempt scripts/docs/e2e paths) never reaches a manager implementation, exception or not.
  if (isManagerModule(resolveSpecifier(file, spec))) {
    return { status: 'violation', reason: 'manager-implementation' };
  }
  const specExempt = ex.specifiers.find((s) => s.re.test(spec));

  if (specExempt) {
    return { status: 'exempt', reason: specExempt.reason };
  }
  const importExempt = ex.imports.find((e) => e.file.test(file) && e.re.test(spec));

  if (importExempt) {
    return { status: 'exempt', reason: importExempt.reason };
  }
  const target = resolveSpecifier(file, spec);

  if (target === null) {
    return { status: 'violation', reason: 'not-allowed' };
  }
  const own = ownFolder(file);

  if (own && (target === own || target.startsWith(`${own}/`))) {
    return { status: 'ok', reason: 'own-folder' };
  }
  if (own?.startsWith('src/plugins/')) {
    const sibling = /^src\/plugins\/([^/]+)/u.exec(target);

    if (sibling && (ex.ossPairs[own.split('/')[2]] ?? []).includes(sibling[1])) {
      return { status: 'exempt', reason: ex.ossPairsReason };
    }
  }
  if (own?.startsWith('src/plugins-pro/')) {
    if (target === ex.sharedFolder || target.startsWith(`${ex.sharedFolder}/`)) {
      return { status: 'exempt', reason: ex.sharedReason };
    }
    const oss = /^src\/plugins\/([^/]+)/u.exec(target);

    if (oss && sameFeature(own.split('/')[2], oss[1], ex.sameFeature)) {
      return { status: 'exempt', reason: ex.proToOssReason };
    }
  }

  return { status: 'violation', reason: spec.startsWith('.') ? 'escapes-plugin' : 'not-allowed' };
}

/** True when a resolved import target is one of the MANAGER_MODULES (with or without extension or /index). */
export function isManagerModule(target) {
  if (target === null) {
    return false;
  }
  const bare = path.normalize(target).replace(/\.(?:ts|js|mjs)$/u, '').replace(/\/index$/u, '');

  return MANAGER_MODULES.includes(bare);
}

/**
 * Lines (1-based) where plugin code uses the ambient `settingsManager` global: `window.settingsManager` or
 * `globalThis.settingsManager` anywhere, or a bare `settingsManager` in a file that does not import the read-only
 * view from '@keeptrack/plugin-api'. Comments and string literals are ignored.
 */
export function findGlobalSettingsUses(source) {
  const blanked = source
    .replace(/\/\*[\s\S]*?\*\//gu, (c) => c.replace(/[^\n]/gu, ' '))
    .replace(/\/\/.*$/gmu, '')
    .replace(/(['"])(?:\\.|(?!\1)[^\\\n])*\1/gu, (c) => (FACADE_SETTINGS_IMPORT.test(`import { settingsManager } from ${c}`) ? c : '""'));
  const imported = FACADE_SETTINGS_IMPORT.test(blanked);
  const re = imported ? /\b(?:window|globalThis|self)\s*\.\s*settingsManager\b/gu : /(?<![\w$])settingsManager\b/gu;
  const lines = new Set();

  for (const m of blanked.matchAll(re)) {
    lines.add(blanked.slice(0, m.index).split('\n').length);
  }

  return [...lines];
}

/** Extract import specifiers with 1-based lines; comments are blanked first (line count preserved). */
export function extractImports(source) {
  const blanked = source
    .replace(/\/\*[\s\S]*?\*\//gu, (c) => c.replace(/[^\n]/gu, ' '))
    .replace(/^\s*\/\/.*$/gmu, '');
  const out = [];

  for (const m of blanked.matchAll(IMPORT_RE)) {
    out.push({ spec: m[1], line: blanked.slice(0, m.index).split('\n').length });
  }

  return out;
}

function walk(root) {
  if (!existsSync(root)) {
    return [];
  }

  return readdirSync(root, { recursive: true })
    .map((f) => `${root}/${String(f).replaceAll('\\', '/')}`)
    .filter((f) => /\.ts$/u.test(f) && !SKIP_FILE.test(f));
}

function main() {
  const args = process.argv.slice(2);
  const maxIdx = args.indexOf('--max');
  const max = maxIdx >= 0 ? Number(args[maxIdx + 1]) : null;
  const config = JSON.parse(readFileSync('biome-plugins/first-party-plugin-api-exceptions.json', 'utf8'));
  const problems = validateExceptions(config);

  if (problems.length > 0) {
    process.stderr.write(`plugin api boundary: invalid exceptions file:\n  ${problems.join('\n  ')}\n`);
    process.exit(1);
  }
  const ex = loadExceptions(config);
  const violations = [];
  let exempt = 0;
  let files = 0;

  for (const root of ROOTS) {
    for (const f of walk(root)) {
      files++;
      for (const { spec, line } of extractImports(readFileSync(f, 'utf8'))) {
        const r = classify(f, spec, ex);

        if (r.status === 'violation') {
          violations.push({ file: f, line, spec, reason: r.reason, repo: root.endsWith('-pro') ? 'pro' : 'oss' });
        } else if (r.status === 'exempt') {
          exempt++;
        }
      }
    }
  }
  for (const root of GLOBAL_ROOTS) {
    for (const f of walk(root).filter((g) => !GLOBAL_SKIP.test(g))) {
      for (const line of findGlobalSettingsUses(readFileSync(f, 'utf8'))) {
        violations.push({ file: f, line, spec: 'settingsManager (global)', reason: 'global-settings', repo: root.endsWith('-pro') ? 'pro' : 'oss' });
      }
    }
  }
  const oss = violations.filter((v) => v.repo === 'oss').length;
  const pro = violations.length - oss;

  if (args.includes('--json')) {
    process.stdout.write(`${JSON.stringify({ total: violations.length, oss, pro, exempt, files, violations }, null, 2)}\n`);
  } else {
    process.stdout.write(`plugin api boundary: ${violations.length} violations (OSS ${oss}, Pro ${pro}), ${exempt} exempt, ${files} files\n`);
    if (args.includes('--summary')) {
      const byModule = new Map();

      for (const v of violations) {
        const key = `${v.repo}:${ownFolder(v.file)?.split('/')[2] ?? '(root)'}`;

        byModule.set(key, (byModule.get(key) ?? 0) + 1);
      }
      const top = [...byModule].sort((a, b) => b[1] - a[1]).slice(0, 30);

      process.stdout.write(`top ${top.length} modules:\n${top.map(([k, n]) => `${String(n).padStart(6)}  ${k}`).join('\n')}\n`);
    }
  }
  const limit = max ?? 0;

  if (violations.length > limit) {
    for (const v of violations.slice(0, 20)) {
      process.stderr.write(`  ${v.file}:${v.line} ${v.spec} (${v.reason})\n`);
    }
    process.stderr.write(`plugin api boundary: ${violations.length} violations exceed the limit of ${limit}. Import from @keeptrack/plugin-api or add a reviewed exception (docs/plugin-api.md).\n`);
    process.exit(1);
  }
}

// Compare real paths: node resolves the main module through junctions/symlinks (C:/code -> D:/code), argv[1] keeps the spelling it was given.
const isMain = process.argv[1] && realpathSync(process.argv[1]).replaceAll('\\', '/') === realpathSync(fileURLToPath(import.meta.url)).replaceAll('\\', '/');

if (isMain) {
  main();
}
