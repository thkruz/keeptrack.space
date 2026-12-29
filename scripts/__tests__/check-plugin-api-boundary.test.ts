import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
// @ts-expect-error plain .mjs script without type declarations
import {
  checkInternalUses,
  classify,
  extractImports,
  extractInternalImports,
  findAppGlobalUses,
  findGlobalSettingsUses,
  internalAllowList,
  isSharedImportingPlugin,
  loadExceptions,
  validateExceptions,
  WORKER_PROTOCOL_SYMBOLS,
  workerProtocolSymbolsFrom,
} from '../check-plugin-api-boundary.mjs';

const ex = loadExceptions(JSON.parse(readFileSync('biome-plugins/first-party-plugin-api-exceptions.json', 'utf8')));
const status = (file: string, spec: string) => classify(file, spec, ex).status;

describe('check-plugin-api-boundary classify', () => {
  const oss = 'src/plugins/foo/foo.ts';

  it('allows the facade, its subpaths and ootk', () => {
    expect(status(oss, '@keeptrack/plugin-api')).toBe('ok');
    expect(status(oss, '@keeptrack/plugin-api/catalog')).toBe('ok');
    expect(status(oss, 'ootk')).toBe('ok');
    expect(status('src/plugins-pro/foo/foo.ts', '@klgs/passes/conflicts')).toBe('ok');
    expect(status(oss, '@klgs/passes/conflicts')).toBe('violation');
  });

  it('allows relative imports inside the own folder and flags escapes', () => {
    expect(status('src/plugins/foo/a/b.ts', '../c')).toBe('ok');
    expect(status(oss, './sub/x')).toBe('ok');
    expect(classify('src/plugins/foo/a/b.ts', '../../bar/x', ex)).toEqual({ status: 'violation', reason: 'escapes-plugin' });
    expect(status(oss, '../../engine/plugins/base-plugin')).toBe('violation');
  });

  it('resolves @app aliases that point into the own folder', () => {
    expect(status(oss, '@app/plugins/foo/helper')).toBe('ok');
    expect(status(oss, '@app/engine/core/x')).toBe('violation');
  });

  it('applies the reviewed exceptions', () => {
    expect(status(oss, '@public/img/icons/a.png')).toBe('exempt');
    expect(status(oss, '@public/img/a.svg')).toBe('violation');
    expect(status(oss, 'echarts/core')).toBe('exempt');
    expect(status(oss, 'file-saver')).toBe('exempt');
    expect(status(oss, 'i18next')).toBe('violation');
    expect(status('src/plugins/plugins.ts', '@app/engine/x')).toBe('exempt');
    expect(status('src/plugins-pro/docs/best-pass/x.ts', '@app/engine/x')).toBe('exempt');
  });

  it('allows Pro to extend the OSS plugin of the same feature and use Pro shared', () => {
    const pro = 'src/plugins-pro/sat-info-box-doppler/a.ts';

    expect(status(pro, '@app/plugins/sat-info-box/sat-info-box')).toBe('exempt');
    expect(status(pro, '@app/plugins/sensor/x')).toBe('violation');
    expect(status(pro, '@app/plugins-pro/shared/sensor-chip-selector')).toBe('exempt');
    expect(status(oss, '@app/plugins-pro/shared/x')).toBe('violation');
  });

  it('does not treat a shared name prefix as the same feature', () => {
    // breakup-analysis-pro extends breakup-analysis (listed), not breakup; satellite-interceptor is not breakup-*
    expect(status('src/plugins-pro/breakup-analysis-pro/a.ts', '@app/plugins/breakup-analysis/x')).toBe('exempt');
    expect(status('src/plugins-pro/breakup-analysis-pro/a.ts', '@app/plugins/breakup/x')).toBe('violation');
    expect(status('src/plugins-pro/unlisted-pro/a.ts', '@app/plugins/unlisted/x')).toBe('violation');
    expect(status('src/plugins-pro/sat-info-box-sensor/a.ts', '@app/plugins/sat-info-box/x')).toBe('violation');
  });
});

describe('check-plugin-api-boundary composition rules (decided 2026-12-16)', () => {
  it('requires an exact Pro-to-OSS pair: no implicit same-name rule', () => {
    expect(status('src/plugins-pro/zz-unlisted/a.ts', '@app/plugins/zz-unlisted/x')).toBe('violation');
    expect(status('src/plugins-pro/create-sat/a.ts', '@app/plugins/create-sat/create-sat-orbits')).toBe('exempt');
  });

  it('fails Pro shared importing any plugin folder, even one an exception names', () => {
    expect(classify('src/plugins-pro/shared/a.ts', '@app/plugins/sat-info-box/sat-info-box', ex)).toEqual({ status: 'violation', reason: 'shared-imports-plugin' });
    expect(status('src/plugins-pro/shared/a.ts', '../watchlist/watchlist')).toBe('violation');
    expect(status('src/plugins-pro/shared/oem/a.ts', '../satellite-chip-input')).toBe('ok');
    expect(isSharedImportingPlugin('src/plugins-pro/shared/a.ts', 'src/plugins-pro/shared/b.ts')).toBe(false);
    expect(isSharedImportingPlugin('src/plugins-pro/foo/a.ts', 'src/plugins/bar/b.ts')).toBe(false);
  });

  it('keeps no review-date wording in the committed exceptions file', () => {
    expect(readFileSync('biome-plugins/first-party-plugin-api-exceptions.json', 'utf8')).not.toMatch(/v15/u);
  });

  it('extracts the symbols imported from the internal subpath', () => {
    const src = [
      "import { ServiceLocator, type PluginRegistry as PR } from '@keeptrack/plugin-api/internal';",
      "import type { KeepTrackApi } from '@keeptrack/plugin-api/internal';",
      "import * as internal from '@keeptrack/plugin-api/internal';",
      "export { setAccountApiKey } from '@keeptrack/plugin-api/internal';",
      "const m = await import('@keeptrack/plugin-api/internal');",
      "import { toast } from '@keeptrack/plugin-api';",
      "// import { ServiceLocator } from '@keeptrack/plugin-api/internal';",
    ].join('\n');

    expect(extractInternalImports(src)).toEqual([
      { line: 1, symbols: ['ServiceLocator', 'PluginRegistry'], valueSymbols: ['ServiceLocator'] },
      { line: 2, symbols: ['KeepTrackApi'], valueSymbols: [] },
      { line: 3, symbols: ['*'], valueSymbols: ['*'] },
      { line: 4, symbols: ['setAccountApiKey'], valueSymbols: ['setAccountApiKey'] },
      { line: 5, symbols: ['*'], valueSymbols: ['*'] },
    ]);
  });

  it('refuses the internal subpath in community plugin source even when a row lists it', () => {
    const allow = internalAllowList({ internalImports: { firstParty: [{ file: 'src/plugins-external/x/x.ts', symbols: ['setAccountApiKey'], reason: 'r' }] } });
    const uses = [{ line: 1, symbols: ['setAccountApiKey'] }];

    expect(checkInternalUses('src/plugins-external/x/x.ts', uses, allow).map((v: { spec: string }) => v.spec)).toEqual(['@keeptrack/plugin-api/internal { setAccountApiKey }']);
    expect(checkInternalUses('src/plugins/a/a.ts', uses, new Map())).toHaveLength(1);
  });

  it('allows internal symbols only as listed (file, symbol) pairs', () => {
    const allow = internalAllowList({ internalImports: { firstParty: [{ file: 'src/plugins/a/a.ts', symbols: ['setAccountApiKey'], reason: 'r' }] } });
    const uses = [{ line: 3, symbols: ['setAccountApiKey', 'ServiceLocator'] }];

    expect(checkInternalUses('src/plugins/a/a.ts', uses, allow).map((v: { spec: string }) => v.spec)).toEqual(['@keeptrack/plugin-api/internal { ServiceLocator }']);
    expect(checkInternalUses('src/plugins/b/b.ts', uses, allow)).toHaveLength(2);
  });

  it('rejects host services, wildcards and globs on the first-party list', () => {
    const problems = validateExceptions({
      exemptPaths: [],
      exemptSpecifiers: [],
      internalImports: {
        firstParty: [
          { file: 'src/plugins/a/a.ts', symbols: ['ServiceLocator'], reason: 'r' },
          { file: 'src/plugins/b/*.ts', symbols: ['x'], reason: 'r' },
          { file: 'src/plugins/c/c.ts', symbols: ['*'], reason: 'r' },
          { file: 'src/plugins/d/d.ts', symbols: [], reason: 'r' },
        ],
        migrationDebt: [{ file: 'src/plugins/e/e.ts', symbols: ['x'], reason: 'r' }],
      },
      proToOss: { reason: 'r', sameFeature: { foo: ['ba*'] } },
    });

    expect(problems.join('\n')).toMatch(/ServiceLocator is never a first-party command/u);
    expect(problems.join('\n')).toMatch(/b\/\*\.ts\) needs an exact file path/u);
    expect(problems.join('\n')).toMatch(/\* is never a first-party command/u);
    expect(problems.join('\n')).toMatch(/d\.ts\) needs a non-empty "symbols" list/u);
    expect(problems.join('\n')).toMatch(/migrationDebt is no longer allowed/u);
    expect(problems.join('\n')).toMatch(/sameFeature\.foo needs an exact list/u);
  });
});

describe('check-plugin-api-boundary extractImports', () => {
  it('finds multi-line, side-effect, export-from and dynamic imports with lines', () => {
    const src = ["import {", '  a,', "  b,", "} from '@app/x';", "import './side';", "export * from '../y';", "const m = await import('z');", "// import 'commented';"].join('\n');

    expect(extractImports(src)).toEqual([
      { spec: '@app/x', line: 4 },
      { spec: './side', line: 5 },
      { spec: '../y', line: 6 },
      { spec: 'z', line: 7 },
    ]);
  });
});

// Each case runs the whole check on a folder of its own.
describe('check-plugin-api-boundary gate (fixture tree)', { timeout: 60_000 }, () => {
  const script = path.resolve('scripts/check-plugin-api-boundary.mjs');
  const exceptionsSrc = readFileSync('biome-plugins/first-party-plugin-api-exceptions.json', 'utf8');
  let dir = '';

  const writeFixture = (file: string, body: string) => {
    mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
    writeFileSync(path.join(dir, file), body);
  };
  const run = () => spawnSync(process.execPath, [script], { cwd: dir, encoding: 'utf8' });

  beforeEach(() => {
    dir = mkdtempSync(path.join(tmpdir(), 'plugin-api-gate-'));
    writeFixture('biome-plugins/first-party-plugin-api-exceptions.json', exceptionsSrc);
    writeFixture('src/plugins/foo/foo.ts', "import { x } from '@keeptrack/plugin-api';\nimport './own';\n");
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it('passes a tree with only facade and own-folder imports', () => {
    const r = run();

    expect(r.status).toBe(0);
    expect(r.stdout).toContain('0 violations');
  });

  it('fails when a new plugin file imports an engine path', () => {
    writeFixture('src/plugins/foo/bad.ts', "import { Scene } from '@app/engine/rendering/scene';\n");
    const r = run();

    expect(r.status).toBe(1);
    expect(r.stderr).toContain('src/plugins/foo/bad.ts:1');
  });

  it('fails when a Pro plugin climbs into a sibling folder', () => {
    writeFixture('src/plugins-pro/bar/bar.ts', "import { y } from '../other/y';\n");

    expect(run().status).toBe(1);
  });

  it('fails when a plugin imports ServiceLocator from the internal subpath without a listed pair', () => {
    writeFixture('src/plugins/foo/bad.ts', "import { ServiceLocator } from '@keeptrack/plugin-api/internal';\n");
    const r = run();

    expect(r.status).toBe(1);
    expect(r.stderr).toContain('src/plugins/foo/bad.ts:1 @keeptrack/plugin-api/internal { ServiceLocator } (internal-not-listed)');
  });

  it('fails a planted worker thread manager or advice import from the internal subpath', () => {
    writeFixture('src/plugins/foo/worker-host.ts', "import { WebWorkerThreadManager } from '@keeptrack/plugin-api/internal';\n");
    writeFixture('src/plugins-pro/bar/bar.ts', "import { BestPassThreadManager, adviceManagerInstance } from '@keeptrack/plugin-api/internal';\n");
    const r = run();

    expect(r.status).toBe(1);
    expect(r.stderr).toContain('src/plugins/foo/worker-host.ts:1 @keeptrack/plugin-api/internal { WebWorkerThreadManager } (internal-not-listed)');
    expect(r.stderr).toContain('src/plugins-pro/bar/bar.ts:1 @keeptrack/plugin-api/internal { BestPassThreadManager } (internal-not-listed)');
    expect(r.stderr).toContain('src/plugins-pro/bar/bar.ts:1 @keeptrack/plugin-api/internal { adviceManagerInstance } (internal-not-listed)');
  });

  it('lists no worker thread manager or advice pair in the committed exceptions', () => {
    const symbols = (JSON.parse(exceptionsSrc).internalImports.firstParty as { symbols: string[] }[]).flatMap((e) => e.symbols);

    expect(symbols.filter((n) => /ThreadManager$|^adviceManager/u.test(n))).toEqual([]);
  });

  it('fails a listed internal pair that the file no longer imports', () => {
    const config = JSON.parse(exceptionsSrc);

    config.internalImports.firstParty.push({ file: 'src/plugins/foo/foo.ts', kind: 'composition-root', symbols: ['getLoadedPluginInstances'], reason: 'fixture' });
    writeFixture('biome-plugins/first-party-plugin-api-exceptions.json', JSON.stringify(config));
    const r = run();

    expect(r.status).toBe(1);
    expect(r.stderr).toContain('stale-internal-entry');
  });

  it('fails when an exception entry has no reason', () => {
    const config = JSON.parse(exceptionsSrc);

    config.exemptSpecifiers[0].reason = '  ';
    writeFixture('biome-plugins/first-party-plugin-api-exceptions.json', JSON.stringify(config));
    const r = run();

    expect(r.status).toBe(1);
    expect(r.stderr).toContain('non-empty "reason"');
  });

  it.each([
    ['an unknown kind', 'other'],
    ['no kind', undefined],
  ])('fails a planted internal pair with %s', (_label, kind) => {
    const config = JSON.parse(exceptionsSrc);

    config.internalImports.firstParty.push({ file: 'src/plugins/foo/hook.ts', kind, symbols: ['reinitEarth'], reason: 'planted' });
    writeFixture('biome-plugins/first-party-plugin-api-exceptions.json', JSON.stringify(config));
    writeFixture('src/plugins/foo/hook.ts', "import { reinitEarth } from '@keeptrack/plugin-api/internal';\n");
    const r = run();

    expect(r.status).toBe(1);
    expect(r.stderr).toContain('src/plugins/foo/hook.ts) needs a "kind" from earth-shader, cloud, graphics-hook, pro-shared, pro-extends-oss, composition-root, store-owner, account-host, host-control');
  });

  it.each(['setLoginGateBypass', 'setAccountApiKey'])('fails a planted public import of the host-only %s', (name) => {
    writeFixture('src/plugins/foo/bad.ts', `import { ${name} } from '@keeptrack/plugin-api';\n`);
    writeFixture('src/plugins-external/ext/bad.ts', `export { ${name} } from '@keeptrack/plugin-api';\n`);
    const r = run();

    expect(r.status).toBe(1);
    expect(r.stderr).toContain(`src/plugins/foo/bad.ts:1 @keeptrack/plugin-api { ${name} } (host-only-public-import)`);
  });

  it.each([
    ['setLoginGateBypass', 'graphics-hook', 'account-host'],
    ['setAccountApiKey', 'composition-root', 'account-host'],
    ['getAccountIdentity', 'store-owner', 'account-host'],
    ['isProContentAllowed', 'graphics-hook', 'account-host'],
    ['enforceLoginGates', 'host-control', 'account-host'],
  ])('fails a planted pair that lists the sensitive symbol %s under %s', (symbol, kind, home) => {
    const config = JSON.parse(exceptionsSrc);

    config.internalImports.firstParty.push({ file: 'src/plugins/foo/hook.ts', kind, symbols: [symbol], reason: 'planted' });
    writeFixture('biome-plugins/first-party-plugin-api-exceptions.json', JSON.stringify(config));
    writeFixture('src/plugins/foo/hook.ts', `import { ${symbol} } from '@keeptrack/plugin-api/internal';\n`);
    const r = run();

    expect(r.status).toBe(1);
    expect(r.stderr).toContain(`${symbol} may be listed only under `);
    expect(r.stderr).toContain(home);
  });

  /*
   * Probe: symbols whose operations moved to owner-bound public commands (or into the scene) stay out of every kind,
   * including the kind their old row used, so re-adding one of those internal imports in a first-party plugin fails.
   */
  it.each([
    ['CatalogLoader', 'store-owner'],
    ['NotificationHistoryStore', 'store-owner'],
    ['ShortcutOverrides', 'store-owner'],
    ['SimulationCleaners', 'store-owner'],
    ['Tooltips', 'store-owner'],
    ['setDebugMobilePicking', 'host-control'],
    ['setDebugPickingOverlay', 'host-control'],
    ['resetFrameTimeHistory', 'host-control'],
    ['enforceLoginGatesAfterNextUpdate', 'host-control'],
    ['CatalogLoader', 'composition-root'],
    ['enforceLoginGatesAfterNextUpdate', 'account-host'],
    ['resetFrameTimeHistory', 'graphics-hook'],
  ])('fails a planted pair that re-adds the retired symbol %s under %s', (symbol, kind) => {
    const config = JSON.parse(exceptionsSrc);

    config.internalImports.firstParty.push({ file: 'src/plugins/foo/hook.ts', kind, symbols: [symbol], reason: 'planted' });
    writeFixture('biome-plugins/first-party-plugin-api-exceptions.json', JSON.stringify(config));
    writeFixture('src/plugins/foo/hook.ts', `import { ${symbol} } from '@keeptrack/plugin-api/internal';\n`);
    const r = run();

    expect(r.status).toBe(1);
    expect(r.stderr).toContain(`${symbol} is retired from the internal subpath`);
  });

  it('fails a first-party import of a retired symbol that has no row', () => {
    writeFixture('src/plugins/foo/hook.ts', "import { CatalogLoader } from '@keeptrack/plugin-api/internal';\n");
    const r = run();

    expect(r.status).toBe(1);
    expect(r.stderr).toContain('src/plugins/foo/hook.ts');
  });

  it('fails a planted host-control pair that names a symbol outside the closed list', () => {
    const config = JSON.parse(exceptionsSrc);

    config.internalImports.firstParty.push({ file: 'src/plugins/foo/hook.ts', kind: 'host-control', symbols: ['reinitEarth'], reason: 'planted' });
    writeFixture('biome-plugins/first-party-plugin-api-exceptions.json', JSON.stringify(config));
    writeFixture('src/plugins/foo/hook.ts', "import { reinitEarth } from '@keeptrack/plugin-api/internal';\n");
    const r = run();

    expect(r.status).toBe(1);
    expect(r.stderr).toContain('kind host-control covers only no symbol');
  });

  it('fails a planted store-owner pair that names a symbol outside the closed list', () => {
    const config = JSON.parse(exceptionsSrc);

    config.internalImports.firstParty.push({ file: 'src/plugins/foo/hook.ts', kind: 'store-owner', symbols: ['requireMainGl'], reason: 'planted' });
    writeFixture('biome-plugins/first-party-plugin-api-exceptions.json', JSON.stringify(config));
    writeFixture('src/plugins/foo/hook.ts', "import { requireMainGl } from '@keeptrack/plugin-api/internal';\n");
    const r = run();

    expect(r.status).toBe(1);
    expect(r.stderr).toContain('kind store-owner covers only HostEventBus, SatSelection, ScenarioWindow, WatchlistStore');
  });

  it('allows a first-party type-only import of worker protocol names with no row, and fails a value import', () => {
    writeFixture('src/plugins/foo/driver.ts', "import { BpWorkerMsgType, type BpSatData } from '@keeptrack/plugin-api/internal';\nexport const x = BpWorkerMsgType;\n");
    const r = run();

    expect(r.status).toBe(1);
    expect(r.stderr).toContain('src/plugins/foo/driver.ts:1 @keeptrack/plugin-api/internal { BpWorkerMsgType } (worker-protocol-value-import)');
    expect(r.stderr).not.toContain('{ BpSatData }');
    writeFixture('src/plugins/foo/driver.ts', "import type { BpSatData, BpWorkerMsgType } from '@keeptrack/plugin-api/internal';\nexport type X = [BpSatData, BpWorkerMsgType];\n");
    expect(run().status).toBe(0);
    writeFixture('src/plugins/foo/driver.ts', "import { type BpSatData } from '@keeptrack/plugin-api/internal';\nexport type X = BpSatData;\n");
    expect(run().status).toBe(0);
    writeFixture('src/plugins/foo/driver.ts', "export { BpSatData } from '@keeptrack/plugin-api/internal';\n");
    expect(run().status).toBe(1);
    writeFixture('src/plugins/foo/driver.ts', "export type { BpSatData } from '@keeptrack/plugin-api/internal';\n");
    expect(run().status).toBe(0);
  });

  it('reads type-only from the syntax tree: a type keyword inside a comment or string does not make an import type-only', () => {
    const src = "import { BpSatData } from '@keeptrack/plugin-api/internal'; // import type { BpSatData }\nconst s = \"import type { BpSatData } from '@keeptrack/plugin-api/internal'\";\n";

    expect(extractInternalImports(src)).toEqual([{ line: 1, symbols: ['BpSatData'], valueSymbols: ['BpSatData'] }]);
    expect(extractInternalImports("import type { BpSatData } from '@keeptrack/plugin-api/internal';")[0].valueSymbols).toEqual([]);
    expect(extractInternalImports("import { type BpSatData, reinitEarth } from '@keeptrack/plugin-api/internal';")[0].valueSymbols).toEqual(['reinitEarth']);
  });

  it('never gives community plugin source the worker protocol rule', () => {
    const uses = [{ line: 1, symbols: ['BpSatData'], valueSymbols: [] as string[] }];

    expect(checkInternalUses('src/plugins-external/x/x.ts', uses, new Map())).toHaveLength(1);
    expect(checkInternalUses('src/plugins/x/x.ts', uses, new Map())).toHaveLength(0);
  });

  it('fails a planted row that names a worker protocol type: the rule covers it', () => {
    const config = JSON.parse(exceptionsSrc);

    config.internalImports.firstParty.push({ file: 'src/plugins/foo/driver.ts', kind: 'graphics-hook', symbols: ['BpSatData'], reason: 'planted' });
    writeFixture('biome-plugins/first-party-plugin-api-exceptions.json', JSON.stringify(config));
    writeFixture('src/plugins/foo/driver.ts', "import type { BpSatData } from '@keeptrack/plugin-api/internal';\n");
    const r = run();

    expect(r.status).toBe(1);
    expect(r.stderr).toContain('is a worker protocol type');
  });

  it('derives the closed protocol name list from the type-only exports of /internal', () => {
    expect(WORKER_PROTOCOL_SYMBOLS.length).toBeGreaterThan(40);
    expect(workerProtocolSymbolsFrom("export type { A, B as C } from '@app/webworker/x-messages';\nexport { D } from '@app/webworker/x-messages';\nexport type { E } from '@app/other';\n")).toEqual(['A', 'C']);
  });

  it('exports the worker protocol names from /internal as types only and not from /analysis', () => {
    const internalSrc = readFileSync('src/plugin-api/internal.ts', 'utf8');
    const analysisSrc = readFileSync('src/plugin-api/analysis.ts', 'utf8');

    expect(internalSrc).not.toMatch(/export \{[^}]*\} from '@app\/webworker\/[a-z-]+-messages'/u);
    for (const name of WORKER_PROTOCOL_SYMBOLS as string[]) {
      expect(internalSrc, name).toMatch(new RegExp(`export type \\{[^}]*\\b${name}\\b[^}]*\\} from '@app/webworker/`, 'u'));
      expect(analysisSrc, name).not.toMatch(new RegExp(`\\b${name}\\b`, 'u'));
    }
  });

  it('needs no exception for the debug persistence purge: it uses the first-party clearAllPersistedSettings command', () => {
    const rows = JSON.parse(exceptionsSrc).internalImports.firstParty as { file: string; kind: string; symbols: string[] }[];

    expect(rows.filter((e) => e.file.endsWith('/debug/debug.ts'))).toEqual([]);
    expect(rows.filter((e) => ['host-control', 'store-owner'].includes(e.kind) && e.symbols.includes('PersistenceManager'))).toEqual([]);
  });

  it('gives every committed internal pair a kind from the closed list', () => {
    const kinds = (JSON.parse(exceptionsSrc).internalImports.firstParty as { kind: string }[]).map((e) => e.kind);

    expect(kinds.filter((k) => !['earth-shader', 'cloud', 'graphics-hook', 'pro-shared', 'pro-extends-oss', 'composition-root', 'store-owner', 'account-host', 'host-control'].includes(k))).toEqual([]);
  });

  it('fails a planted OSS plugin importing another OSS plugin folder, and has no ossPairs category', () => {
    expect(JSON.parse(exceptionsSrc).ossPairs).toBeUndefined();
    writeFixture('src/plugins/foo/bad.ts', "import { missileManager } from '../missile/missile-manager';\nimport { wireInlineValidation } from '@app/plugins/create-sat/create-sat-validation';\n");
    const r = run();

    expect(r.status).toBe(1);
    expect(r.stderr).toContain('src/plugins/foo/bad.ts:1');
    expect(r.stderr).toContain('src/plugins/foo/bad.ts:2');
  });

  it('allows the OSS shared folder and a public-api index, and fails OSS shared importing a plugin', () => {
    writeFixture('src/plugins/foo/ok.ts', "import { a } from '@app/plugins/shared/helper';\nimport { missileManager } from '../missile/public-api';\nimport { b } from '@app/plugins/sensor/public-api.ts';\n");
    expect(run().status).toBe(0);

    writeFixture('src/plugins/shared/helper.ts', "import { missileManager } from '@app/plugins/missile/public-api';\n");
    const r = run();

    expect(r.status).toBe(1);
    expect(r.stderr).toContain('src/plugins/shared/helper.ts:1');
    expect(r.stderr).toContain('shared-imports-plugin');
  });
});

describe('check-plugin-api-boundary validateExceptions', () => {
  it('accepts the committed exceptions file', () => {
    expect(validateExceptions(JSON.parse(readFileSync('biome-plugins/first-party-plugin-api-exceptions.json', 'utf8')))).toEqual([]);
  });

  it('reports entries with a missing or blank reason', () => {
    const problems = validateExceptions({ exemptPaths: [{ glob: 'a/**' }], exemptSpecifiers: [{ pattern: 'x', reason: '' }], exemptImports: [] });

    expect(problems).toHaveLength(2);
  });
});

describe('check-plugin-api-boundary manager implementations (Plugin API 2.0)', () => {
  it('rejects deep imports of the settings, camera, time and viewport managers even where a pair exception applies', () => {
    expect(classify('src/plugins/vcr/vcr.ts', '@app/engine/core/time-manager', ex)).toEqual({ status: 'violation', reason: 'manager-implementation' });
    expect(classify('src/plugins-pro/stars/stars-plugin.ts', '../../engine/camera/camera.ts', ex).reason).toBe('manager-implementation');
    expect(classify('src/plugins/vcr/vcr.ts', '@app/settings/settings', ex).reason).toBe('manager-implementation');
    expect(classify('src/plugins/vcr/vcr.ts', '@app/engine/rendering/viewport-manager', ex).reason).toBe('manager-implementation');
  });

  it('leaves neighbouring modules and the exempt script paths alone', () => {
    expect(classify('src/plugins/vcr/vcr.ts', '@app/engine/camera/camera-type', ex).reason).not.toBe('manager-implementation');
    expect(classify('src/plugins-pro/scripts/x.ts', '@app/engine/core/time-manager', ex).status).toBe('exempt');
  });

  it('finds the settingsManager global unless the facade view is imported', () => {
    expect(findGlobalSettingsUses('const a = settingsManager.isDrawOrbits;\n')).toEqual([1]);
    expect(findGlobalSettingsUses("import { settingsManager } from '@keeptrack/plugin-api';\nconst a = settingsManager.isDrawOrbits;\n")).toEqual([]);
    expect(findGlobalSettingsUses("import { settingsManager } from '@keeptrack/plugin-api';\nconst a = window.settingsManager.x;\n")).toEqual([2]);
    expect(findGlobalSettingsUses("// settingsManager in a comment\nconst s = 'settingsManager';\n")).toEqual([]);
  });

  it('finds window, globalThis, self and top reads of keepTrack and settingsManager, including bracket and cast forms', () => {
    expect(findAppGlobalUses('const k = window.keepTrack;\n')).toEqual([1]);
    expect(findAppGlobalUses("const k = globalThis['keepTrack'];\nconst s = self.settingsManager;\n")).toEqual([1, 2]);
    expect(findAppGlobalUses('const k = (window as any).keepTrack;\n')).toEqual([1]);
    expect(findAppGlobalUses('const k = top?.keepTrack;\n')).toEqual([1]);
    expect(findAppGlobalUses('// window.keepTrack in a comment\nconst a = { keepTrack: 1 };\n')).toEqual([]);
  });
});

describe('check-plugin-api-boundary test kit (community and first-party plugin source)', () => {
  it('refuses the testing subpath in plugin source that is not a test file, community code included', () => {
    for (const file of ['src/plugins-external/my-plugin/index.ts', 'src/plugins/vcr/vcr.ts', 'src/plugins-pro/stars/stars-plugin.ts']) {
      expect(classify(file, '@keeptrack/plugin-api/testing', ex)).toEqual({ status: 'violation', reason: 'testing-kit-outside-tests' });
    }
    expect(classify('src/plugins/vcr/vcr.ts', '@keeptrack/plugin-api', ex).status).toBe('ok');
  });

});
