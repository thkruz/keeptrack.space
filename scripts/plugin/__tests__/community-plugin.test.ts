import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { addCommand } from '../commands/add';
import { doctorCommand } from '../commands/doctor';
import { runSync } from '../commands/sync';
import { classifyCompat, classifyPluginApi, PLUGIN_API_VERSION, setHostVersionForTests } from '../lib/host-version';
import { enforceEngineCompat, enforcePluginApiCompat } from '../lib/install-helpers';
import { readLockfile } from '../lib/lockfile';
import { CliError } from '../lib/log';
import { GENERATED_MANIFEST_PATH, REPO_ROOT, useHostRoot } from '../lib/paths';

/**
 * Community plugin registration and manifest compatibility, end to end through the CLI code paths
 * (add, sync, doctor) against a staged v14 host in a temp folder. The real src/plugins-external,
 * external-plugins.json and generated manifest are never touched. package.json stays at the
 * semantic-release version until v14 ships, so the staged host reports its version explicitly.
 */
/** The install folder name must equal the manifest name. */
const NAME = 'keeptrack-plugin-pass-timeline';
/** The real checkout, captured before any test points the CLI at a staged host. */
const REAL_ROOT = REPO_ROOT;
const FIXTURE = resolve(REAL_ROOT, 'test', 'fixtures', 'community-plugins', 'pass-timeline');
const MANIFEST = 'keeptrack-plugin.json';

let host: string;
let scratch: string;

const stageHost = (version: string): void => {
  rmSync(host, { recursive: true, force: true });
  mkdirSync(join(host, 'src', 'plugins', ''), { recursive: true });
  mkdirSync(join(host, 'src', 'plugins-external'), { recursive: true });
  writeFileSync(join(host, 'package.json'), JSON.stringify({ name: 'keeptrack.space', version }));
  writeFileSync(join(host, 'src', 'plugins', 'plugin-manifest.ts'), "export const x = [{ configKey: 'SelectSatManager' }];\n");
  setHostVersionForTests(version);
};

/** Copy the fixture to scratch, optionally editing its manifest. */
const variant = (name: string, edit: (manifest: Record<string, unknown>) => void = () => {}): string => {
  const dir = join(scratch, name, NAME);

  cpSync(FIXTURE, dir, { recursive: true });
  const manifest = JSON.parse(readFileSync(join(dir, MANIFEST), 'utf8')) as Record<string, unknown>;

  edit(manifest);
  writeFileSync(join(dir, MANIFEST), JSON.stringify(manifest, null, 2));

  return dir;
};

/** Run with console output silenced; resolves to everything that was passed to console.warn. */
const quiet = async (fn: () => unknown): Promise<string> => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  const spies = [vi.spyOn(console, 'log'), vi.spyOn(console, 'error')].map((spy) => spy.mockImplementation(() => {}));

  try {
    await fn();

    return warn.mock.calls.map((c) => String(c[0])).join('\n');
  } finally {
    warn.mockRestore();
    spies.forEach((spy) => spy.mockRestore());
  }
};

beforeEach(() => {
  scratch = mkdtempSync(join(tmpdir(), 'kt-community-'));
  host = join(scratch, 'host');
  useHostRoot(host);
});

afterEach(() => {
  useHostRoot(null);
  setHostVersionForTests(null);
  rmSync(scratch, { recursive: true, force: true });
  vi.restoreAllMocks();
});

describe('community plugin registration on a staged v14 host', () => {
  it('installs the fixture through add, lists it in the generated manifest and passes doctor', async () => {
    stageHost('14.2.0');
    const src = variant('v14');

    await quiet(async () => {
      expect(await addCommand([src], { yes: true })).toBe(0);
    });

    // add copied the plugin into the staged host and wrote the lockfile there
    expect(existsSync(join(host, 'src', 'plugins-external', NAME, 'src', 'plugin.ts'))).toBe(true);
    expect(Object.keys(readLockfile().plugins)).toEqual([NAME]);
    expect(GENERATED_MANIFEST_PATH.startsWith(host)).toBe(true);

    // codegen lists it, compatible with the host
    const generated = readFileSync(GENERATED_MANIFEST_PATH, 'utf8');

    expect(generated).toContain(`@plugins-external/${NAME}/src/plugin`);
    expect(generated).toContain("'PassTimelinePlugin'");
    expect(generated).toMatch(/"compatible":\s*true/u);

    // sync is idempotent and the manifest stays in sync
    await quiet(() => runSync({ skipT7e: true, skipRestore: true }));
    expect(readFileSync(GENERATED_MANIFEST_PATH, 'utf8')).toBe(generated);
    await quiet(() => expect(runSync({ check: true })).toBe(0));

    // doctor passes with no blocking finding
    let code = -1;

    await quiet(() => {
      code = doctorCommand([NAME]);
    });
    expect(code).toBe(0);

    // the real repo was not touched
    expect(existsSync(join(REAL_ROOT, 'src', 'plugins-external', NAME))).toBe(false);
  }, 60_000);

  it('does not register a plugin the host refuses (nothing copied, nothing in the manifest)', async () => {
    stageHost('13.17.0');
    const src = variant('v14');

    await quiet(async () => {
      await expect(addCommand([src], { yes: true })).rejects.toThrow(/incompatible with host 13\.17\.0/u);
    });
    expect(existsSync(join(host, 'src', 'plugins-external', NAME))).toBe(false);
    expect(Object.keys(readLockfile().plugins)).toEqual([]);
  });
});

describe('manifest compatibility', () => {
  const ENGINE_V14 = '>=14.0.0 <15.0.0';

  it('accepts v14 ranges on any 14.x host', () => {
    for (const host14 of ['14.0.0', '14.3.2', '14.99.0']) {
      expect(classifyCompat(ENGINE_V14, host14)).toBe('ok');
    }
    expect(classifyPluginApi('^2.0.0')).toBe('ok');
    expect(classifyPluginApi(`^${PLUGIN_API_VERSION}`)).toBe('ok');
  });

  it('refuses engine ">=13.0.0 <14.0.0" on a 14.x host', () => {
    expect(classifyCompat('>=13.0.0 <14.0.0', '14.2.0')).toBe('incompatible');

    setHostVersionForTests('14.2.0');
    expect(() => enforceEngineCompat('>=13.0.0 <14.0.0', false)).toThrow(CliError);
    expect(() => enforceEngineCompat('>=13.0.0 <14.0.0', false)).toThrow(/incompatible with host 14\.2\.0/u);
  });

  it('refuses the v14 fixture on a 13.17.0 host, in add and in doctor', async () => {
    expect(classifyCompat(ENGINE_V14, '13.17.0')).toBe('incompatible');
    expect(classifyCompat(ENGINE_V14, '15.0.0')).toBe('incompatible');

    stageHost('13.17.0');
    cpSync(variant('v14'), join(host, 'src', 'plugins-external', NAME), { recursive: true });
    writeFileSync(join(host, 'external-plugins.json'), JSON.stringify({ formatVersion: 1, plugins: { [NAME]: { url: 'x', ref: 'local', commit: 'local', installedAt: '2026-12-13T00:00:00.000Z', local: true } } }));

    let code = -1;

    await quiet(() => {
      code = doctorCommand([NAME]);
    });
    expect(code).toBe(1);
    expect(() => enforceEngineCompat(ENGINE_V14, false)).toThrow(/incompatible with host 13\.17\.0/u);
  });

  it('refuses pluginApi "^1.0.0" against 2.0.0, in the classifier and in add', async () => {
    expect(PLUGIN_API_VERSION).toBe('2.0.0');
    expect(classifyPluginApi('^1.0.0')).toBe('unsatisfied');
    expect(() => enforcePluginApiCompat('^1.0.0', false)).toThrow(/needs @keeptrack\/plugin-api \^1\.0\.0/u);

    stageHost('14.2.0');
    const src = variant('old-api', (m) => {
      m.pluginApi = '^1.0.0';
    });

    await quiet(async () => {
      await expect(addCommand([src], { yes: true })).rejects.toThrow(/needs @keeptrack\/plugin-api/u);
    });
    expect(existsSync(join(host, 'src', 'plugins-external', NAME))).toBe(false);
  });

  it('warns, without failing, when pluginApi is missing', async () => {
    expect(classifyPluginApi(undefined)).toBe('missing');

    stageHost('14.2.0');
    const src = variant('no-api', (m) => {
      delete m.pluginApi;
    });

    const warned = await quiet(async () => {
      expect(await addCommand([src], { yes: true })).toBe(0);
    });

    expect(warned).toMatch(/declares no "pluginApi" range/u);
    expect(existsSync(join(host, 'src', 'plugins-external', NAME))).toBe(true);
  });
});
