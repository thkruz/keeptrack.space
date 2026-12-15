import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
// @ts-expect-error plain .mjs script without type declarations
import { classify, extractImports, findGlobalSettingsUses, loadExceptions, validateExceptions } from '../check-plugin-api-boundary.mjs';

const ex = loadExceptions(JSON.parse(readFileSync('biome-plugins/first-party-plugin-api-exceptions.json', 'utf8')));
const status = (file: string, spec: string) => classify(file, spec, ex).status;

describe('check-plugin-api-boundary classify', () => {
  const oss = 'src/plugins/foo/foo.ts';

  it('allows the facade, its subpaths and ootk', () => {
    expect(status(oss, '@keeptrack/plugin-api')).toBe('ok');
    expect(status(oss, '@keeptrack/plugin-api/catalog')).toBe('ok');
    expect(status(oss, '@keeptrack/plugin-api/testing')).toBe('ok');
    expect(status(oss, 'ootk')).toBe('ok');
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

describe('check-plugin-api-boundary gate (fixture tree)', () => {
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

  it('fails when an exception entry has no reason', () => {
    const config = JSON.parse(exceptionsSrc);

    config.exemptSpecifiers[0].reason = '  ';
    writeFixture('biome-plugins/first-party-plugin-api-exceptions.json', JSON.stringify(config));
    const r = run();

    expect(r.status).toBe(1);
    expect(r.stderr).toContain('non-empty "reason"');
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
});
