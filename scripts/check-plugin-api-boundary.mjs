// Plugin API boundary count (Pro #671): first-party plugins should import only @keeptrack/plugin-api, ootk and
// their own folder. Counts every other import in src/plugins and src/plugins-pro, minus the reviewed exceptions in
// biome-plugins/first-party-plugin-api-exceptions.json. The Biome rule first-party-plugin-api-imports.grit warns
// on the same imports at lint time (but cannot resolve relative escapes or the exceptions).
// Exits 1 on any non-exempt violation (release gate, Pro #671 Q8) and on an exception entry without a reason.
// Plugin API 2.0 (Pro #594): a deep import of the settings, camera, time or viewport manager implementation is a
// violation no exception can cover, and so is plugin code (src/plugins-external included) that reads the
// `settingsManager` global or `window.settingsManager` instead of importing the read-only view from the facade.
// Composition rules (decided 2026-12-16, permanent, no review date):
// - `@keeptrack/plugin-api/internal` is first-party only and allowed solely as exact (file, symbol) pairs listed in
//   `internalImports` of the exceptions file. `firstParty` entries are permanent first-party commands; ServiceLocator,
//   PluginRegistry and keepTrackApi are never first-party and may not be listed at all. There is no migration list: a
//   `migrationDebt` key in the exceptions file fails the gate. A listed pair the file no longer imports is stale and fails the gate.
// - Pro shared/ is a library: it never imports a plugin folder (OSS or Pro); no exception can cover that.
// - A Pro plugin may extend an OSS plugin only as an exact pair in `proToOss.sameFeature` (no implicit same-name rule).
// - An OSS plugin never imports another OSS plugin's folder. It may import the OSS shared helper folder
//   (`ossShared.folder`, a library like Pro shared/ that never imports a plugin folder) or the other plugin's public
//   index `src/plugins/<plugin>/public-api.ts`, the one file where a plugin declares what other plugins may use.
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
const INTERNAL_SPEC = '@keeptrack/plugin-api/internal';
/**
 * The closed list of reasons a plugin file may import `@keeptrack/plugin-api/internal` (decided 2026-12-16): earth shader,
 * cloud and graphics hooks for first-party graphics plugins, the Pro shared folder, and the composition root (the one
 * host wiring a first-party feature owns). Every internalImports.firstParty entry carries one of these as `kind`; an entry with a
 * missing or unknown kind fails the gate, so a new pair cannot hide under "other".
 */
export const INTERNAL_PAIR_KINDS = Object.freeze([
  'earth-shader',
  'cloud',
  'graphics-hook',
  'pro-shared',
  'pro-extends-oss',
  'composition-root',
  'store-owner',
  'scene-reset',
  'account-host',
  'host-control',
  'worker-protocol',
]);

/**
 * Kind meanings. `composition-root`: host wiring a first-party feature installs (a sink, a slot, the app object), not a
 * plugin reaching a store. `store-owner`: the first-party plugin that owns a host store or loader (watchlist, selection,
 * shortcuts, tooltips, notification history, scenario window, the catalog loader) and reads or writes it directly.
 * `scene-reset`: wholesale clears of the line and orbit overlays that act on every plugin.
 * `store-owner` takes only STORE_OWNER_SYMBOLS: the host stores and loaders a first-party plugin owns, not plugin-to-plugin reach.
 */
export const STORE_OWNER_SYMBOLS = Object.freeze([
  'CatalogLoader',
  'NotificationHistoryStore',
  'PersistenceManager',
  'SatSelection',
  'ScenarioWindow',
  'ShortcutOverrides',
  'SimulationCleaners',
  'Tooltips',
  'WatchlistStore',
  'HostEventBus',
]);

export const SCENE_RESET_SYMBOLS = Object.freeze(['clearAllLines', 'clearSelectOrbit', 'clearInViewOrbit', 'clearInViewOrbitColors']);

/**
 * `host-control`: first-party debug, performance-counter, login-gate and persistence-purge switches that change host behaviour for every plugin.
 * A closed symbol list: a pair of this kind may name only these.
 */
export const HOST_CONTROL_SYMBOLS = Object.freeze(['setDebugMobilePicking', 'setDebugPickingOverlay', 'resetFrameTimeHistory', 'enforceLoginGatesAfterNextUpdate', 'PersistenceManager']);

/**
 * `worker-protocol`: the type-only import of the message protocol of a host web worker by the first-party plugin that drives
 * that worker. A closed name list, enforced as type-only: a value import of one of these names under this kind fails. The
 * protocol modules stay beside the host workers that import them, so the names are exported from `/internal` as types only.
 */
export const WORKER_PROTOCOL_SYMBOLS = Object.freeze(["AzRangeMsgCancel","AzRangeMsgStart","AzRangeMsgType","AzRangeOutError","AzRangeOutMsgType","AzRangeOutPartial","AzRangeOutResult","AzRangeTleEntry","AzRangeWorkerInMsg","AzRangeWorkerOutMsg","BpMsgCancel","BpMsgStart","BpOutChunk","BpOutComplete","BpOutError","BpOutProgress","BpSatData","BpWorkerInMsg","BpWorkerMsgType","BpWorkerOutMsg","BpWorkerOutMsgType","CoMsgCancel","CoMsgStartSearch","CoOutComplete","CoOutError","CoOutTcaChunk","CoOutVerified","CoResultRow","CoSatelliteData","CoSearchParams","CoTcaUpdate","CoWorkerInMsg","CoWorkerMsgType","CoWorkerOutMsg","CoWorkerOutMsgType","DsMsgCancel","DsMsgStartScreening","DsOutChunk","DsOutComplete","DsOutError","DsOutProgress","DsResultRow","DsSatelliteData","DsSecondaryData","DsWorkerInMsg","DsWorkerMsgType","DsWorkerOutMsg","DsWorkerOutMsgType","FovPredCancelMsg","FovPredInitMsg","FovPredInMsg","FovPredMsgType","FovPredOutMsg","FovPredOutMsgType","FovPredOutProgressMsg","FovPredOutSweepMsg","FovPredTimeMsg"]);

/** Account host commands that live only on `/internal`: a public import of one (a third-party plugin could unlock menus or swap the account key) is a violation. */
export const HOST_ONLY_SYMBOLS = Object.freeze(['setLoginGateBypass', 'setAccountApiKey', 'getAccountIdentity', 'setAccountIdentityReader', 'ACCOUNT_API_KEY_MAX_LENGTH', 'installLoginGateHost', 'setLoginGateToken', 'hasLoginGateToken', 'enforceLoginGates', 'enforceLoginGatesAfterNextUpdate', 'isProContentAllowed']);

/**
 * Symbol to kind: each sensitive symbol may be listed only under the kinds named here, so a pair cannot hide a login-gate,
 * account, host-control, worker-protocol or scene-reset symbol under a broader kind. A closed list per kind (host-control,
 * worker-protocol, scene-reset, store-owner) also limits what a row of that kind may name.
 */
export const SYMBOL_KINDS = Object.freeze({
  ...Object.fromEntries(HOST_ONLY_SYMBOLS.map((x) => [x, ['account-host']])),
  enforceLoginGatesAfterNextUpdate: ['host-control'],
  // PersistenceManager is also a store-owner and account-host symbol, so it is closed by kind list only, not by symbol
  ...Object.fromEntries(HOST_CONTROL_SYMBOLS.filter((x) => x !== 'PersistenceManager').map((x) => [x, ['host-control']])),
  ...Object.fromEntries(WORKER_PROTOCOL_SYMBOLS.map((x) => [x, ['worker-protocol']])),
  ...Object.fromEntries(SCENE_RESET_SYMBOLS.map((x) => [x, ['scene-reset']])),
  CatalogLoader: ['store-owner'],
});

/** Names from HOST_ONLY_SYMBOLS imported or re-exported from the public entry or a public subpath (anything but `/internal`). */
export function findHostOnlyPublicImports(source) {
  const blanked = source.replace(/\/\*[\s\S]*?\*\//gu, (c) => c.replace(/[^\n]/gu, ' ')).replace(/^\s*\/\/.*$/gmu, '');
  const out = [];

  for (const m of blanked.matchAll(/\b(?:import|export)\s+(?:type\s+)?\{([^}]*)\}\s*from\s*['"]@keeptrack\/plugin-api(?:\/(?!internal['"])[\w-]+)?['"]/gu)) {
    const names = m[1].split(',').map((p) => p.trim().replace(/^type\s+/u, '').split(/\s+as\s+/u)[0].trim());

    for (const sym of names.filter((n) => HOST_ONLY_SYMBOLS.includes(n))) {
      out.push({ line: blanked.slice(0, m.index).split('\n').length, sym });
    }
  }

  return out;
}

/** Host services that are never a first-party command: listing one under internalImports.firstParty is invalid. */
export const NEVER_FIRST_PARTY = ['ServiceLocator', 'PluginRegistry', 'keepTrackApi', 'KeepTrackApi', '*'];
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
  for (const key of ['ossShared', 'proToOss', 'proShared']) {
    if (config[key]) {
      need(key, config[key]);
    }
  }
  if (config.internalImports && 'migrationDebt' in config.internalImports) {
    problems.push('internalImports.migrationDebt is no longer allowed: a plugin reaches another plugin through a capability, or the pair gets a kind from the closed list');
  }
  for (const kind of ['firstParty']) {
    (config.internalImports?.[kind] ?? []).forEach((e, i) => {
      const label = `internalImports.${kind}[${i}] (${e.file})`;

      need(label, e);
      if (kind === 'firstParty' && !INTERNAL_PAIR_KINDS.includes(e.kind)) {
        problems.push(`${label} needs a "kind" from ${INTERNAL_PAIR_KINDS.join(', ')} (got ${JSON.stringify(e.kind ?? null)})`);
      } else if (Array.isArray(e.symbols) && e.symbols.some((x) => SYMBOL_KINDS[x] && !SYMBOL_KINDS[x].includes(e.kind))) {
        const bad = e.symbols.filter((x) => SYMBOL_KINDS[x] && !SYMBOL_KINDS[x].includes(e.kind));

        problems.push(`${label}: ${bad.join(', ')} may be listed only under ${[...new Set(bad.flatMap((x) => SYMBOL_KINDS[x]))].join(' or ')}, not ${e.kind}`);
      } else if (e.kind === 'host-control' && Array.isArray(e.symbols) && e.symbols.some((x) => !HOST_CONTROL_SYMBOLS.includes(x))) {
        problems.push(`${label}: kind host-control covers only ${HOST_CONTROL_SYMBOLS.join(', ')}`);
      } else if (e.kind === 'worker-protocol' && Array.isArray(e.symbols) && e.symbols.some((x) => !WORKER_PROTOCOL_SYMBOLS.includes(x))) {
        problems.push(`${label}: kind worker-protocol covers only the worker protocol type names (WORKER_PROTOCOL_SYMBOLS)`);
      } else if (e.kind === 'scene-reset' && Array.isArray(e.symbols) && e.symbols.some((x) => !SCENE_RESET_SYMBOLS.includes(x))) {
        problems.push(`${label}: kind scene-reset covers only ${SCENE_RESET_SYMBOLS.join(', ')}`);
      } else if (e.kind === 'store-owner' && Array.isArray(e.symbols) && e.symbols.some((x) => !STORE_OWNER_SYMBOLS.includes(x))) {
        problems.push(`${label}: kind store-owner covers only ${STORE_OWNER_SYMBOLS.join(', ')}`);
      } else if (e.kind === 'pro-shared' && !String(e.file).startsWith(`${config.proShared?.folder ?? 'src/plugins-pro/shared'}/`)) {
        problems.push(`${label}: kind pro-shared is only for files in the Pro shared folder`);
      }
      if (typeof e.file !== 'string' || /[*?]/u.test(e.file)) {
        problems.push(`${label} needs an exact file path, no globs`);
      }
      if (!Array.isArray(e.symbols) || e.symbols.length === 0) {
        problems.push(`${label} needs a non-empty "symbols" list`);
      } else if (kind === 'firstParty') {
        for (const sym of e.symbols.filter((x) => NEVER_FIRST_PARTY.includes(x))) {
          problems.push(`${label}: ${sym} is never a first-party command; move the use to a facade command`);
        }
      }
    });
  }
  for (const [pro, list] of Object.entries(config.proToOss?.sameFeature ?? {})) {
    if (!Array.isArray(list) || list.some((x) => typeof x !== 'string' || /[*?]/u.test(x))) {
      problems.push(`proToOss.sameFeature.${pro} needs an exact list of OSS plugin folders`);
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
    ossSharedFolder: config.ossShared?.folder ?? 'src/plugins/shared',
    ossSharedReason: config.ossShared?.reason ?? 'OSS shared',
    sameFeature: config.proToOss?.sameFeature ?? {},
    proToOssReason: config.proToOss?.reason ?? 'Pro to OSS same feature',
    sharedFolder: config.proShared?.folder ?? 'src/plugins-pro/shared',
    sharedReason: config.proShared?.reason ?? 'Pro shared',
    internal: internalAllowList(config),
  };
}

/** True when Pro folder `pro` may import OSS folder `oss`: only an exact pair listed in proToOss.sameFeature. */
function sameFeature(pro, oss, listed) {
  return (listed[pro] ?? []).includes(oss);
}

/** Map of file -> Map(symbol -> kind) built from internalImports.firstParty. */
export function internalAllowList(config) {
  const out = new Map();

  for (const kind of ['firstParty']) {
    for (const e of config.internalImports?.[kind] ?? []) {
      const syms = out.get(e.file) ?? new Map();

      for (const sym of e.symbols ?? []) {
        syms.set(sym, e.kind ?? kind);
      }
      out.set(e.file, syms);
    }
  }

  return out;
}

/**
 * Symbols imported or re-exported from the internal subpath, with 1-based lines. A namespace import, a dynamic import
 * or `export *` yields the symbol '*'; a default import yields 'default'. Type-only imports count.
 */
export function extractInternalImports(source) {
  const blanked = source
    .replace(/\/\*[\s\S]*?\*\//gu, (c) => c.replace(/[^\n]/gu, ' '))
    .replace(/^\s*\/\/.*$/gmu, '');
  const out = [];
  const lineOf = (idx) => blanked.slice(0, idx).split('\n').length;
  const staticRe = /\b(?:import|export)\s+(type\s+)?([^;'"]*?)\s*\bfrom\s*['"]@keeptrack\/plugin-api\/internal['"]/gu;

  for (const m of blanked.matchAll(staticRe)) {
    const clause = m[2].trim();
    const symbols = [];
    const valueSymbols = [];
    const braces = /\{([^}]*)\}/u.exec(clause);

    if (braces) {
      for (const part of braces[1].split(',')) {
        const name = part.trim().replace(/^type\s+/u, '').split(/\s+as\s+/u)[0].trim();

        if (name) {
          symbols.push(name);
          if (!m[1] && !/^type\s/u.test(part.trim())) {
            valueSymbols.push(name);
          }
        }
      }
    }
    const outside = clause.replace(/\{[^}]*\}/u, '').replace(/,/gu, ' ').trim();

    if (/\*/u.test(outside)) {
      symbols.push('*');
      valueSymbols.push('*');
    } else if (outside !== '') {
      symbols.push('default');
      valueSymbols.push('default');
    }
    out.push({ line: lineOf(m.index + m[0].length - 1), symbols, valueSymbols });
  }
  for (const m of blanked.matchAll(/\bimport\s*\(\s*['"]@keeptrack\/plugin-api\/internal['"]/gu)) {
    out.push({ line: lineOf(m.index), symbols: ['*'], valueSymbols: ['*'] });
  }

  return out;
}

/** Violations for one file's internal-subpath uses against the allow list (exact file and symbol pairs). */
export function checkInternalUses(file, uses, allow) {
  const listed = allow.get(file) ?? new Map();
  const violations = [];
  // Community plugin source never uses the internal subpath, even when a row lists it.
  const community = file.startsWith('src/plugins-external/');

  for (const { line, symbols, valueSymbols = [] } of uses) {
    for (const sym of symbols) {
      if (community || !listed.has(sym)) {
        violations.push({ file, line, spec: `${INTERNAL_SPEC} { ${sym} }`, reason: 'internal-not-listed' });
      } else if (listed.get(sym) === 'worker-protocol' && valueSymbols.includes(sym)) {
        violations.push({ file, line, spec: `${INTERNAL_SPEC} { ${sym} }`, reason: 'worker-protocol-value-import' });
      }
    }
  }

  return violations;
}

/**
 * Classify one import. Returns { status: 'ok' | 'exempt' | 'violation', reason }.
 * `ex` comes from loadExceptions.
 */
export function classify(file, spec, ex) {
  // The test kit builds first-party instances for tests: plugin source (walk skips test files) never imports it.
  if (spec === '@keeptrack/plugin-api/testing' && !ex.paths.some((p) => p.re.test(file))) {
    return { status: 'violation', reason: 'testing-kit-outside-tests' };
  }
  if (FACADE.test(spec) || spec === 'ootk') {
    return { status: 'ok', reason: 'facade' };
  }
  const pathExempt = ex.paths.find((p) => p.re.test(file));

  if (pathExempt) {
    return { status: 'exempt', reason: pathExempt.reason };
  }
  // Pro shared/ is a library: it never reaches into a plugin folder, exception or not.
  if (isSharedImportingPlugin(file, resolveSpecifier(file, spec), ex.sharedFolder) || isSharedImportingPlugin(file, resolveSpecifier(file, spec), ex.ossSharedFolder)) {
    return { status: 'violation', reason: 'shared-imports-plugin' };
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
    if (target === ex.ossSharedFolder || target.startsWith(`${ex.ossSharedFolder}/`)) {
      return { status: 'exempt', reason: ex.ossSharedReason };
    }
    if (isPublicIndex(target)) {
      return { status: 'ok', reason: 'public-index' };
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

/** True when a resolved target is an OSS plugin's public index, `src/plugins/<plugin>/public-api` (with or without .ts/.js). */
export function isPublicIndex(target) {
  return target !== null && /^src\/plugins\/[^/]+\/public-api(?:\.(?:ts|js))?$/u.test(path.normalize(target));
}

/** True when a file in the Pro shared folder imports an OSS or Pro plugin folder (anything but shared itself). */
export function isSharedImportingPlugin(file, target, sharedFolder = 'src/plugins-pro/shared') {
  if (target === null || !file.startsWith(`${sharedFolder}/`)) {
    return false;
  }
  const t = path.normalize(target);

  if (t === sharedFolder || t.startsWith(`${sharedFolder}/`)) {
    return false;
  }

  return /^src\/plugins(?:-pro|-external)?\/[^/]+\//u.test(t);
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
 * Lines (1-based) where plugin code reaches the app object or the settings object through a window-like root:
 * `window.keepTrack`, `globalThis.keepTrack`, `self.keepTrack`, `top.keepTrack`, `parent.keepTrack`, the same for
 * `settingsManager`, bracket access (`window['keepTrack']`) and a cast root (`(window as any).keepTrack`).
 * Keep in sync with APP_GLOBAL_PATTERN in scripts/plugin/lib/import-policy.ts. Comments are ignored.
 */
export const APP_GLOBAL_PATTERN = /\b(?:window|globalThis|self|top|parent)\b(?:\s+as\s+[^)\n]*\))?\)?\s*(?:\?\.\s*|\.\s*|\??\.?\s*\[\s*['"`])(?:keepTrack|settingsManager)\b/gu;

export function findAppGlobalUses(source) {
  const blanked = source.replace(/\/\*[\s\S]*?\*\//gu, (c) => c.replace(/[^\n]/gu, ' ')).replace(/\/\/.*$/gmu, '');
  const lines = new Set();

  for (const m of blanked.matchAll(APP_GLOBAL_PATTERN)) {
    lines.add(blanked.slice(0, m.index).split('\n').length);
  }

  return [...lines].sort((a, b) => a - b);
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
  const internalSeen = new Map();
  let exempt = 0;
  let files = 0;

  for (const root of ROOTS) {
    for (const f of walk(root)) {
      files++;
      const source = readFileSync(f, 'utf8');
      const isPathExempt = ex.paths.some((p) => p.re.test(f));
      const internalUses = isPathExempt ? [] : extractInternalImports(source);

      for (const v of checkInternalUses(f, internalUses, ex.internal)) {
        violations.push({ ...v, repo: root.endsWith('-pro') ? 'pro' : 'oss' });
      }
      for (const { line, sym } of isPathExempt ? [] : findHostOnlyPublicImports(source)) {
        violations.push({ file: f, line, spec: `@keeptrack/plugin-api { ${sym} }`, reason: 'host-only-public-import', repo: root.endsWith('-pro') ? 'pro' : 'oss' });
      }
      internalSeen.set(f, new Set(internalUses.flatMap((u) => u.symbols)));
      for (const { spec, line } of extractImports(source)) {
        const r = classify(f, spec, ex);

        if (r.status === 'violation') {
          violations.push({ file: f, line, spec, reason: r.reason, repo: root.endsWith('-pro') ? 'pro' : 'oss' });
        } else if (r.status === 'exempt') {
          exempt++;
        }
      }
    }
  }
  // A listed internal pair whose file exists but no longer imports the symbol is stale: delete it from the list.
  let internalFirstParty = 0;

  for (const [file, syms] of ex.internal) {
    for (const [sym] of syms) {
      internalFirstParty++;
      if (existsSync(file) && !internalSeen.get(file)?.has(sym)) {
        violations.push({ file, line: 0, spec: `${INTERNAL_SPEC} { ${sym} }`, reason: 'stale-internal-entry', repo: file.startsWith('src/plugins-pro/') ? 'pro' : 'oss' });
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
  for (const root of GLOBAL_ROOTS) {
    for (const f of walk(root).filter((g) => !GLOBAL_SKIP.test(g))) {
      for (const line of findAppGlobalUses(readFileSync(f, 'utf8'))) {
        violations.push({ file: f, line, spec: 'window.keepTrack / window.settingsManager (global)', reason: 'app-global', repo: root.endsWith('-pro') ? 'pro' : 'oss' });
      }
    }
  }
  const oss = violations.filter((v) => v.repo === 'oss').length;
  const pro = violations.length - oss;

  if (args.includes('--json')) {
    process.stdout.write(`${JSON.stringify({ total: violations.length, oss, pro, exempt, files, internal: { firstParty: internalFirstParty }, violations }, null, 2)}\n`);
  } else {
    process.stdout.write(`plugin api boundary: ${violations.length} violations (OSS ${oss}, Pro ${pro}), ${exempt} exempt, ${files} files; internal pairs: ${internalFirstParty} first-party\n`);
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
