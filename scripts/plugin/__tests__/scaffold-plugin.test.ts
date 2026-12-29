import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { PLUGIN_API_VERSION } from '../lib/host-version';
import { checkPluginImports } from '../lib/import-policy';
import { EXTERNAL_DIR, REPO_ROOT } from '../lib/paths';
import { buildVars, type PluginKind, renderPlugin } from '../lib/render-template';

/**
 * Proves the public plugin contract end to end: a plugin scaffolded by `plugin create`
 * (so, built only on `@keeptrack/plugin-api`) passes the import rule, compiles with the
 * host type-checker, registers with the host, runs its lifecycle, and passes its own tests.
 *
 * The scaffold is rendered into src/plugins-external/ (ignored by git) so the host
 * aliases resolve, and removed afterwards.
 */
const KINDS: PluginKind[] = ['menu', 'overlay'];
const dirFor = (kind: PluginKind): string => join(EXTERNAL_DIR, `zz-scaffold-${kind}-probe`);

describe.each(KINDS)('scaffolded %s plugin', (kind) => {
  const dir = dirFor(kind);
  const base = `scaffold-${kind}-probe`;
  const vars = buildVars(base, '14.0.0', { description: 'Scaffold test plugin', author: 'Test Author' });

  beforeAll(() => {
    rmSync(dir, { recursive: true, force: true });
    renderPlugin(dir, kind, vars);
  });

  afterAll(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it('writes the manifest, source, locales and tests', () => {
    for (const file of ['keeptrack-plugin.json', 'src/plugin.ts', 'locales/en.src.json', '__tests__/plugin.test.ts']) {
      expect(existsSync(join(dir, file)), file).toBe(true);
    }

    const manifest = JSON.parse(readFileSync(join(dir, 'keeptrack-plugin.json'), 'utf8'));

    expect(manifest.pluginApi).toBe(`^${PLUGIN_API_VERSION}`);
  });

  it('imports only from the public facade (import rule: 0 violations)', () => {
    const result = checkPluginImports(dir);

    expect(result.violations).toEqual([]);
  });

  it('compiles with the host type-checker', () => {
    const tsconfig = join(REPO_ROOT, `tsconfig.scaffold-${kind}.tmp.json`);

    writeFileSync(
      tsconfig,
      JSON.stringify({
        extends: join(REPO_ROOT, 'tsconfig.build.json').replaceAll('\\', '/'),
        compilerOptions: { noEmit: true },
      }),
    );

    // Inherits the build config's include, which covers src/plugins-external/<plugin>/src.
    const res = spawnSync(process.execPath, [join(REPO_ROOT, 'node_modules/@typescript/native-preview/bin/tsgo'), '--noEmit', '-p', tsconfig], { cwd: REPO_ROOT, encoding: 'utf8' });
    rmSync(tsconfig, { force: true });

    expect(`${res.stdout}${res.stderr}`.trim()).toBe('');
    expect(res.status).toBe(0);
  }, 240_000);

  it('registers with the host and runs its lifecycle', async () => {
    const { EventBusEvent } = await import('@keeptrack/plugin-api');
    // Host-side harness: registering a plugin is first-party only.
    const { PluginRegistry } = await import('@keeptrack/plugin-api/internal');
    const { emitHostEventForTest, setupStandardEnvironment } = await import('@keeptrack/plugin-api/testing');

    setupStandardEnvironment();

    const mod = await import(/* @vite-ignore */ pathToFileURL(join(dir, 'src/plugin.ts')).href);
    const PluginClass = mod[vars.CLASS_NAME];

    expect(PluginClass, `export ${vars.CLASS_NAME}`).toBeTypeOf('function');

    const plugin = new PluginClass();

    expect(plugin.id).toBe(vars.CONFIG_KEY);

    plugin.init();
    PluginRegistry.getPluginById(vars.CONFIG_KEY) ?? PluginRegistry.addPlugin(plugin);
    expect(PluginRegistry.getPluginById(vars.CONFIG_KEY)).not.toBeNull();

    emitHostEventForTest(EventBusEvent.uiManagerInit);
    emitHostEventForTest(EventBusEvent.uiManagerFinal);

    expect(plugin.getBottomIconConfig().elementName).toBe(`${base}-bottom-icon`);

    if (kind === 'menu') {
      expect(plugin.getSideMenuConfig().html).toContain(`id="${base}-menu"`);
    }
  });

  it('passes its own generated tests with the host harness', () => {
    const dirFilter = dir.replaceAll('\\', '/').replace(`${REPO_ROOT.replaceAll('\\', '/')}/`, '');
    const res = spawnSync(process.execPath, [join(REPO_ROOT, 'node_modules/vitest/vitest.mjs'), 'run', '--config', 'vitest.external.config.ts', dirFilter], {
      cwd: REPO_ROOT,
      encoding: 'utf8',
    });

    expect(res.status, `${res.stdout}\n${res.stderr}`.slice(-3000)).toBe(0);
  }, 480_000);
});

describe('reference community plugin (Most Tracked)', () => {
  it('imports only from the public facade, in its code and its tests', () => {
    const result = checkPluginImports(join(REPO_ROOT, 'src', 'plugins', 'most-tracked'));

    // The Playwright spec uses the e2e fixtures, which have no facade equivalent.
    expect(result.violations.filter((v) => !v.file.endsWith('.spec.ts'))).toEqual([]);
  });
});
