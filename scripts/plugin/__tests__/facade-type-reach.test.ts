import { resolve } from 'node:path';
import ts from 'typescript-api';
import { FACADE_ENTRIES, type FacadeSpecifier, publicProgram } from '../lib/api-surface';
import { findForbiddenTypeReach } from '../lib/api-type-reach';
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
});
