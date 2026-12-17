import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import ts from 'typescript-api';
import { FACADE_ENTRIES, type FacadeSpecifier, publicProgram } from '../lib/api-surface';
import { findForbiddenTypeReach, findUnlistedClassReach, listReachableClasses } from '../lib/api-type-reach';
import { REPO_ROOT } from '../lib/paths';

/**
 * The public entry and its supported subpaths must not hand out the app root, the engine or the plugin manager
 * through any exported TYPE either (type-only exports count: `currentKeepTrack: KeepTrack | undefined` was one).
 * `/internal` is first-party only and unsupported, so it is not checked.
 */
const SUPPORTED = (Object.keys(FACADE_ENTRIES) as FacadeSpecifier[]).filter((s) => s !== '@keeptrack/plugin-api/internal');

const fixtureProgram = (files: Record<string, string>): { checker: ts.TypeChecker; source: ts.SourceFile } => {
  const options: ts.CompilerOptions = { strict: true, noEmit: true, target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler };
  const host = ts.createCompilerHost(options);
  const original = host.getSourceFile.bind(host);

  host.getSourceFile = (name, lang) => (name in files ? ts.createSourceFile(name, files[name], lang) : original(name, lang));
  host.fileExists = (name) => name in files || ts.sys.fileExists(name);
  host.readFile = (name) => files[name] ?? ts.sys.readFile(name);
  host.directoryExists = (dir) => dir.startsWith('/fx') || ts.sys.directoryExists(dir);
  host.realpath = (name) => name;
  const program = ts.createProgram({ rootNames: ['/fx/src/plugin-api/index.ts'], options, host });

  return { checker: program.getTypeChecker(), source: program.getSourceFile('/fx/src/plugin-api/index.ts') as ts.SourceFile };
};

describe('public facade types do not reach the app root, engine or plugin manager', () => {
  it('detects type-only exports, members, return types and type arguments that reach a forbidden class', () => {
    const files = {
      '/fx/src/keeptrack.ts': 'export class KeepTrack { isInitialized = false; }',
      '/fx/src/engine/engine.ts': 'export class Engine { tick() {} }',
      '/fx/src/app/holder.ts': "import type { Engine } from '../engine/engine';\nexport class Holder { private hidden_?: Engine; readonly items: ReadonlyArray<{ e: () => Engine }> = []; }",
      '/fx/src/plugin-api/index.ts': [
        "import type { KeepTrack } from '../keeptrack';",
        "export type { Holder } from '../app/holder';",
        'export declare const current: KeepTrack | undefined;',
        'export declare function safe(): { isInitialized: boolean };',
        'export interface Private { visible: number }',
      ].join('\n'),
    };
    const { checker, source } = fixtureProgram(files);

    expect(findForbiddenTypeReach(checker, source).sort()).toEqual(['Holder.prototype.items<>.e() -> Engine', 'current -> KeepTrack']);
  });

  // One program for every subpath: building it takes seconds, longer under a full parallel suite.
  let built: ReturnType<typeof publicProgram>;

  beforeAll(() => {
    built = publicProgram();
  }, 120_000);

  it.each(SUPPORTED)('%s', (specifier) => {
    const { program, checker } = built;
    const source = program.getSourceFile(resolve(REPO_ROOT, FACADE_ENTRIES[specifier])) as ts.SourceFile;

    expect(findForbiddenTypeReach(checker, source)).toEqual([]);
  });

  /**
   * Allow-list sweep. Every app class a plugin author can reach through any exported type of the main entry or a
   * supported subpath, public and protected members included, must be named in `api-type-reach.allowlist.txt`. A new
   * reachable class fails until it is reviewed and listed; a listed class that is no longer reachable fails until it
   * is removed (regenerate with `UPDATE_API_REACH=1`, which refuses to add entries). The list only shrinks.
   */
  const ALLOWLIST_FILE = resolve(REPO_ROOT, 'scripts/plugin/__tests__/api-type-reach.allowlist.txt');
  const readAllowed = (): Set<string> =>
    new Set(
      (existsSync(ALLOWLIST_FILE) ? readFileSync(ALLOWLIST_FILE, 'utf8') : '')
        .split('\n')
        .map((l) => l.trim())
        .filter((l) => l && !l.startsWith('#')),
    );

  /** Classes that must never be reachable, whatever the allow-list says: the app root and every manager. */
  const NEVER_ALLOWED = [
    'KeepTrack', 'Engine', 'PluginManager', 'UiManager', 'SearchManager', 'PluginDrawer', 'SoundManager', 'HoverManager', 'DotsManager',
    'OrbitManager', 'LineManager', 'ColorSchemeManager', 'Scene', 'Sun', 'Earth', 'CelestialBody', 'ConeMeshFactory', 'FrustumMeshFactory',
    'ConeMesh', 'FrustumMesh', 'Ellipsoid', 'Box', 'SkyBoxSphere', 'WebGLRenderer',
  ];

  const reachable = (): string[] => {
    const { program, checker } = built;
    const all = new Set<string>();

    for (const specifier of SUPPORTED) {
      const source = program.getSourceFile(resolve(REPO_ROOT, FACADE_ENTRIES[specifier])) as ts.SourceFile;

      listReachableClasses(checker, source).forEach((k) => all.add(k));
    }

    return [...all].sort();
  };

  it('reaches no app class outside the allow-list, and lists no class that is unreachable', () => {
    const found = reachable();
    const allowed = readAllowed();

    if (process.env.UPDATE_API_REACH === '1' || (process.env.UPDATE_API_REACH === 'seed' && !existsSync(ALLOWLIST_FILE))) {
      const added = found.filter((k) => !allowed.has(k));

      if (added.length > 0 && process.env.UPDATE_API_REACH !== 'seed') {
        throw new Error(`Refusing to add to the allow-list: ${added.join(', ')}`);
      }
      writeFileSync(ALLOWLIST_FILE, `# App classes reachable through the public types (public and protected members). Only shrinks.\n${found.join('\n')}\n`);

      return;
    }
    expect(found.filter((k) => !allowed.has(k))).toEqual([]);
    expect([...allowed].filter((k) => !found.includes(k))).toEqual([]);
  });

  it('never allows the app root, the engine or a manager class', () => {
    const names = [...readAllowed()].map((k) => k.split('::')[1]);

    expect(names.filter((n) => NEVER_ALLOWED.includes(n))).toEqual([]);
  });

  it('flags a class reached only through a protected member', () => {
    const files = {
      '/fx/src/app/secret.ts': 'export class Secret { x = 1; }',
      '/fx/src/app/holder.ts': "import type { Secret } from './secret';\nexport class Holder { protected inner?: Secret; }",
      '/fx/src/plugin-api/index.ts': "export type { Holder } from '../app/holder';",
    };
    const { checker, source } = fixtureProgram(files);

    expect(findUnlistedClassReach(checker, source, new Set(['src/app/holder.ts::Holder']))).toEqual(['Holder.prototype.inner -> src/app/secret.ts::Secret']);
    expect(findUnlistedClassReach(checker, source, new Set(['src/app/holder.ts::Holder', 'src/app/secret.ts::Secret']))).toEqual([]);
  });

  it('checks a library alias by its resolved members, not its type arguments', () => {
    const files = {
      '/fx/src/engine/engine.ts': 'export class Engine { tick() {} }',
      '/fx/src/plugin-api/index.ts': [
        "import type { Engine } from '../engine/engine';",
        'interface Full { engine: Engine; count: number }',
        "export type Narrow = Omit<Full, 'engine'>;",
        "export type Leaky = Pick<Full, 'engine'>;",
      ].join('\n'),
    };
    const { checker, source } = fixtureProgram(files);

    expect(findForbiddenTypeReach(checker, source)).toEqual(['Leaky.engine -> Engine']);
  });
});
