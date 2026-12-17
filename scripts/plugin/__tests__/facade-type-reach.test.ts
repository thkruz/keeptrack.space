import { resolve } from 'node:path';
import ts from 'typescript-api';
import { FACADE_ENTRIES, type FacadeSpecifier, publicProgram } from '../lib/api-surface';
import { APP_ROOT_CLASSES, type ForbiddenClass, findForbiddenMemberReach, findForbiddenTypeReach } from '../lib/api-type-reach';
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
   * The services the `keepTrackApi` getters return (P9b) must not reach the manager classes behind them: a member
   * typed with a manager class would freeze that class into the public API. Checked on the `keepTrackApi` object and
   * on every exported `*Service` and `*View` type.
   */
  const MANAGER_CLASSES: readonly ForbiddenClass[] = [
    { fileSuffix: 'src/app/ui/ui-manager.ts', name: 'UiManager' },
    { fileSuffix: 'src/app/ui/search-manager.ts', name: 'SearchManager' },
    { fileSuffix: 'src/app/ui/plugin-drawer.ts', name: 'PluginDrawer' },
    { fileSuffix: 'src/engine/audio/sound-manager.ts', name: 'SoundManager' },
    { fileSuffix: 'src/app/ui/hover-manager.ts', name: 'HoverManager' },
    { fileSuffix: 'src/engine/rendering/dots-manager.ts', name: 'DotsManager' },
    { fileSuffix: 'src/app/rendering/orbit-manager.ts', name: 'OrbitManager' },
    { fileSuffix: 'src/engine/rendering/line-manager.ts', name: 'LineManager' },
    { fileSuffix: 'src/engine/rendering/color-scheme-manager.ts', name: 'ColorSchemeManager' },
    { fileSuffix: 'src/engine/core/scene.ts', name: 'Scene' },
    // The scene graph behind getScene() (P9d): the scene service hands out views, never these classes.
    { fileSuffix: 'src/engine/rendering/draw-manager/sun.ts', name: 'Sun' },
    { fileSuffix: 'src/engine/rendering/draw-manager/earth.ts', name: 'Earth' },
    { fileSuffix: 'src/engine/rendering/draw-manager/celestial-bodies/celestial-body.ts', name: 'CelestialBody' },
    { fileSuffix: 'src/engine/rendering/draw-manager/cone-mesh-factory.ts', name: 'ConeMeshFactory' },
    { fileSuffix: 'src/engine/rendering/draw-manager/frustum-mesh-factory.ts', name: 'FrustumMeshFactory' },
    { fileSuffix: 'src/engine/rendering/draw-manager/cone-mesh.ts', name: 'ConeMesh' },
    { fileSuffix: 'src/engine/rendering/draw-manager/frustum-mesh.ts', name: 'FrustumMesh' },
    { fileSuffix: 'src/engine/rendering/draw-manager/ellipsoid.ts', name: 'Ellipsoid' },
    { fileSuffix: 'src/engine/rendering/draw-manager/cube.ts', name: 'Box' },
    { fileSuffix: 'src/engine/rendering/draw-manager/skybox-sphere.ts', name: 'SkyBoxSphere' },
    { fileSuffix: 'src/engine/rendering/webgl-renderer.ts', name: 'WebGLRenderer' },
  ];

  it.each(['@keeptrack/plugin-api', '@keeptrack/plugin-api/rendering'] as FacadeSpecifier[])('%s: keepTrackApi and the *Service types do not reach a manager class', (specifier) => {
    const { program, checker } = built;
    const source = program.getSourceFile(resolve(REPO_ROOT, FACADE_ENTRIES[specifier])) as ts.SourceFile;
    const hits: string[] = [];

    for (const exported of checker.getExportsOfModule(checker.getSymbolAtLocation(source) as ts.Symbol)) {
      const target = exported.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(exported) : exported;

      if (exported.name === 'keepTrackApi') {
        hits.push(...findForbiddenMemberReach(checker, checker.getTypeOfSymbol(target), exported.name, MANAGER_CLASSES));
      } else if (/(?:Service|View)$/u.test(exported.name) && target.flags & (ts.SymbolFlags.Interface | ts.SymbolFlags.TypeAlias)) {
        hits.push(...findForbiddenMemberReach(checker, checker.getDeclaredTypeOfSymbol(target), exported.name, MANAGER_CLASSES));
      }
    }

    expect(hits).toEqual([]);
  });

  /**
   * The full sweep (P9e): every export of the main entry and of every supported subpath, values and types, against
   * the app root and every manager and scene-graph class. No pending entries and no ignore list.
   */
  it.each(SUPPORTED)('%s: no export reaches the app root or a manager or scene-graph class', (specifier) => {
    const { program, checker } = built;
    const source = program.getSourceFile(resolve(REPO_ROOT, FACADE_ENTRIES[specifier])) as ts.SourceFile;

    expect(findForbiddenTypeReach(checker, source, [...APP_ROOT_CLASSES, ...MANAGER_CLASSES])).toEqual([]);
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
