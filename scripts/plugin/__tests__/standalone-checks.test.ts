import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { doctorCommand } from '../commands/doctor';
import { setHostVersionForTests } from '../lib/host-version';
import { inject } from 'vitest';
import { REPO_ROOT, useHostRoot } from '../lib/paths';
import { emitFacadeDeclarations } from '../lib/api-declarations';
import { buildVars, type PluginKind, renderPlugin } from '../lib/render-template';

/**
 * A freshly scaffolded plugin, and the community fixture, checked the way an author runs them:
 * `doctor` on a staged v14 host, and `tsc` with the plugin's own tsconfig.json (the one the scaffold
 * generates, mapped onto a host checkout through `.keeptrack-space/`). Complements
 * scaffold-plugin.test.ts, which compiles with the host config.
 */
const REAL_ROOT = REPO_ROOT;
const FIXTURE = resolve(REAL_ROOT, 'test', 'fixtures', 'community-plugins', 'pass-timeline');
// typescript-api is TypeScript 5.x, what the generated package.json installs; the host's own `typescript` is 7.x.
const TSC = resolve(REAL_ROOT, 'node_modules', 'typescript-api', 'bin', 'tsc');

// renderPlugin only writes inside the workspace that contains this repo, so the scratch folder lives in node_modules/.cache.
const SCRATCH_PARENT = join(REAL_ROOT, 'node_modules', '.cache');

let scratch: string;

beforeAll(() => {
  // The generated tsconfig resolves the public specifiers to the emitted declarations, so they must exist.
  const emit = inject('facade') ?? emitFacadeDeclarations();

  expect(emit.diagnostics).toEqual([]);
}, 170_000);

beforeEach(() => {
  mkdirSync(SCRATCH_PARENT, { recursive: true });
  scratch = mkdtempSync(join(SCRATCH_PARENT, 'kt-standalone-'));
});

afterEach(() => {
  useHostRoot(null);
  setHostVersionForTests(null);
  // Remove the links first so the recursive delete can never follow them into the real checkout.
  for (const link of ['.keeptrack-space', 'node_modules']) {
    for (const plugin of ['scaffold-menu-own', 'scaffold-overlay-own', 'fixture-own', 'broken']) {
      const path = join(scratch, plugin, link);

      if (existsSync(path)) {
        unlinkSync(path);
      }
    }
  }
  rmSync(scratch, { recursive: true, force: true });
  vi.restoreAllMocks();
});

/** Run tsc with the plugin's own tsconfig.json and return the diagnostics that point into the plugin itself. */
const compileOwnTsconfig = (pluginDir: string): { own: string[]; configErrors: string[]; ran: boolean } => {
  // The generated tsconfig expects a host checkout in `.keeptrack-space/` (or beside the plugin) and the plugin's own node_modules.
  symlinkSync(REAL_ROOT, join(pluginDir, '.keeptrack-space'), 'junction');
  symlinkSync(join(REAL_ROOT, 'node_modules'), join(pluginDir, 'node_modules'), 'junction');

  const res = spawnSync(process.execPath, [TSC, '--noEmit', '-p', 'tsconfig.json'], { cwd: pluginDir, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  const lines = `${res.stdout}${res.stderr}`.split(/\r?\n/u).filter((l) => /error TS\d+/u.test(l));

  return {
    own: lines.filter((l) => /^(?:src|__tests__)[\\/]/u.test(l)),
    configErrors: lines.filter((l) => /^tsconfig\.json|error TS(?:5\d{3}|18003)/u.test(l)),
    ran: res.status !== null,
  };
};

describe('plugin tsconfig as generated', () => {
  const KINDS: PluginKind[] = ['menu', 'overlay'];

  it.each(KINDS)('compiles a fresh %s scaffold with its own tsconfig (no diagnostics in the plugin)', (kind) => {
    const dir = join(scratch, `scaffold-${kind}-own`);

    renderPlugin(dir, kind, buildVars(`scaffold-${kind}-own`, '14.0.0', { description: 'Scaffold test plugin', author: 'Test Author' }));

    const { own, configErrors, ran } = compileOwnTsconfig(dir);

    expect(ran).toBe(true);
    expect(configErrors).toEqual([]);
    expect(own).toEqual([]);
  }, 120_000);

  it('compiles the community fixture with its own tsconfig (no diagnostics in the plugin)', () => {
    const dir = join(scratch, 'fixture-own');

    cpSync(FIXTURE, dir, { recursive: true });

    const { own, configErrors, ran } = compileOwnTsconfig(dir);

    expect(ran).toBe(true);
    expect(configErrors).toEqual([]);
    expect(own).toEqual([]);
  }, 120_000);

  it('does not type window.keepTrack or window.settingsManager for plugin code, and resolves no app path', () => {
    const dir = join(scratch, 'broken');

    cpSync(FIXTURE, dir, { recursive: true });
    writeFileSync(join(dir, 'src', 'planted-global.ts'), ['export const kt = window.keepTrack.api;', 'export const sm = window.settingsManager.isDisableLoginGate;', ''].join('\n'));
    writeFileSync(join(dir, 'src', 'planted-app-import.ts'), ["import { Engine } from '@app/engine/engine';", 'export const e: typeof Engine = Engine;', ''].join('\n'));

    const own = compileOwnTsconfig(dir).own.join('\n');

    expect(own).toMatch(/planted-global\.ts.*TS(?:2339|2551).*keepTrack/u);
    expect(own).toMatch(/planted-global\.ts.*TS(?:2339|2551).*settingsManager/u);
    expect(own).toMatch(/planted-app-import\.ts.*TS2307/u);
  }, 120_000);

  it('catches a type error in the plugin (the check is live)', () => {
    const dir = join(scratch, 'broken');

    cpSync(FIXTURE, dir, { recursive: true });
    writeFileSync(join(dir, 'src', 'broken.ts'), "import { KeepTrackPlugin } from '@keeptrack/plugin-api';\nexport const n: number = KeepTrackPlugin;\n");

    expect(compileOwnTsconfig(dir).own.join('\n')).toContain('src/broken.ts');
  }, 120_000);
});

describe('doctor on a fresh scaffold, staged v14 host', () => {
  it.each<PluginKind>(['menu', 'overlay'])('passes for a %s scaffold with no edits', (kind) => {
    const host = join(scratch, 'host');
    const vars = buildVars(`scaffold-${kind}-doctor`, '14.0.0', { description: 'Scaffold test plugin', author: 'Test Author' });
    const name = vars.PLUGIN_PKG; // doctor requires the install folder to carry the manifest name

    mkdirSync(join(host, 'src', 'plugins'), { recursive: true });
    writeFileSync(join(host, 'package.json'), JSON.stringify({ name: 'keeptrack.space', version: '14.0.0' }));
    writeFileSync(join(host, 'src', 'plugins', 'plugin-manifest.ts'), "export const x = [{ configKey: 'SelectSatManager' }];\n");
    renderPlugin(join(host, 'src', 'plugins-external', name), kind, vars);

    useHostRoot(host);
    setHostVersionForTests('14.0.0');

    const out: string[] = [];

    vi.spyOn(console, 'log').mockImplementation((m: unknown) => void out.push(String(m)));
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});

    const code = doctorCommand([name]);

    expect(code, out.join('\n')).toBe(0);
    expect(out.join('\n')).not.toContain('FAIL');
  }, 60_000);
});
