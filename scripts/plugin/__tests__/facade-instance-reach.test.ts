import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import ts from 'typescript-api';
import { FACADE_ENTRIES, type FacadeSpecifier, publicProgram } from '../lib/api-surface';
import { findMatchingTypeReach } from '../lib/api-type-reach';
import { REPO_ROOT } from '../lib/paths';

/**
 * Instance-reach sweep. Through the TypeScript API, every export of the main entry and each supported subpath (static
 * and instance members of exported classes, protected ones included, functions, view members, capability provider
 * types, the payload tuples of the public event map) is checked for a declared type that is, contains or returns:
 * a plugin class instance (`KeepTrackPlugin` or any subclass), a manager class, a Worker, a WebGL context or the app
 * object. Community code must have no ordinary-code route to a live first-party plugin or host object.
 *
 * A hit must be listed in `api-instance-reach.allowlist.txt` with a reason; a listed entry that no longer hits fails.
 */
const SUPPORTED = (Object.keys(FACADE_ENTRIES) as FacadeSpecifier[]).filter((s) => s !== '@keeptrack/plugin-api/internal');
const ALLOWLIST = resolve(REPO_ROOT, 'scripts/plugin/__tests__/api-instance-reach.allowlist.txt');
const LIB_CLASSES = new Set(['Worker', 'SharedWorker', 'ServiceWorker', 'WebGLRenderingContext', 'WebGL2RenderingContext', 'WebGLRenderingContextBase']);
const APP_OBJECTS = new Set(['KeepTrack', 'Engine', 'PluginManager']);

const isClassSymbol = (symbol: ts.Symbol | undefined): boolean => !!symbol && (symbol.flags & ts.SymbolFlags.Class) !== 0;

const extendsPlugin = (checker: ts.TypeChecker, type: ts.Type, depth = 0): boolean => {
  if (depth > 12) {
    return false;
  }
  if (type.getSymbol()?.name === 'KeepTrackPlugin') {
    return true;
  }

  return ((type.isClassOrInterface() ? checker.getBaseTypes(type) : []) as ts.Type[]).some((b) => extendsPlugin(checker, b, depth + 1));
};

const matcher =
  (checker: ts.TypeChecker) =>
  (type: ts.Type): string | undefined => {
    const symbol = type.getSymbol();

    // A constructor type (the class value itself) is not an instance.
    if (!symbol || type.getConstructSignatures().length > 0) {
      return undefined;
    }
    const name = symbol.name;
    const decl = symbol.declarations?.[0];
    const inApp = !!decl && !decl.getSourceFile().isDeclarationFile && !/[\\/](?:node_modules|ootk)[\\/]/u.test(decl.getSourceFile().fileName);

    if (LIB_CLASSES.has(name) && (decl?.getSourceFile().isDeclarationFile ?? false)) {
      return `${name} (lib)`;
    }
    if (inApp && isClassSymbol(symbol)) {
      if (APP_OBJECTS.has(name)) {
        return `${name} (app object)`;
      }
      if (/Manager$/u.test(name)) {
        return `${name} (manager)`;
      }
      if (type.isClassOrInterface() && extendsPlugin(checker, type)) {
        return `${name} (plugin instance)`;
      }
    }

    return undefined;
  };

const readAllowed = (): Map<string, string> => {
  const out = new Map<string, string>();

  for (const line of readFileSync(ALLOWLIST, 'utf8').split('\n')) {
    const [key, reason] = line.split(' :: ');

    if (key && !key.startsWith('#') && reason) {
      out.set(key.trim(), reason.trim());
    }
  }

  return out;
};

describe('public facade types reach no live plugin instance, manager, Worker, WebGL context or app object', () => {
  let built: ReturnType<typeof publicProgram>;
  const hits = (): string[] => {
    const { program, checker } = built;
    const all = new Set<string>();

    for (const specifier of SUPPORTED) {
      const source = program.getSourceFile(resolve(REPO_ROOT, FACADE_ENTRIES[specifier])) as ts.SourceFile;

      for (const hit of findMatchingTypeReach(checker, source, matcher(checker))) {
        // An exported class is its own instance type: `Foo -> Foo`, `Foo.prototype -> Foo` and `Foo new() -> Foo` are the declaration, not a route to one.
        if (/^(\w+)(?:\.prototype|new\(\))? -> \1 \(/u.test(hit)) {
          continue;
        }
        // requirePlugin_ / optionalPlugin_ resolve to one entry per built-in plugin id: one line for the family.
        const family = hit.replace(/((?:requirePlugin_|optionalPlugin_)\(\)) -> \w+ \((?:plugin instance|manager)\)$/u, '$1 -> any built-in plugin (plugin instance)');

        all.add(`${specifier.replace('@keeptrack/plugin-api', '.')} ${family}`);
      }
    }

    return [...all].sort();
  };

  beforeAll(() => {
    built = publicProgram();
  }, 120_000);

  it('every hit is on the allow-list with a reason, and the list holds nothing that no longer hits', () => {
    const found = hits();
    const allowed = readAllowed();

    expect(found.filter((h) => !allowed.has(h))).toEqual([]);
    expect([...allowed.keys()].filter((k) => !found.includes(k))).toEqual([]);
  }, 120_000);

  it('the matcher is not vacuous: it finds a planted plugin instance, manager, Worker and WebGL context', () => {
    const files: Record<string, string> = {
      '/fx/src/engine/plugins/base-plugin.ts': 'export abstract class KeepTrackPlugin { id = ""; }',
      '/fx/src/app/some.ts': "import { KeepTrackPlugin } from '../engine/plugins/base-plugin';\nexport class SomePlugin extends KeepTrackPlugin {}\nexport class FooManager { x = 1 }",
      '/fx/src/plugin-api/index.ts': [
        "import type { SomePlugin } from '../app/some';",
        "import type { FooManager } from '../app/some';",
        'export declare function a(): SomePlugin | null;',
        'export declare const b: { m: FooManager };',
        'export declare const c: () => Worker;',
        'export interface D { gl: WebGL2RenderingContext }',
        "export { KeepTrackPlugin } from '../engine/plugins/base-plugin';",
      ].join('\n'),
    };
    const options: ts.CompilerOptions = { strict: true, noEmit: true, target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler, lib: ['lib.es2022.d.ts', 'lib.dom.d.ts'] };
    const host = ts.createCompilerHost(options);
    const original = host.getSourceFile.bind(host);

    host.getSourceFile = (name, lang) => (name in files ? ts.createSourceFile(name, files[name], lang) : original(name, lang));
    host.fileExists = (name) => name in files || ts.sys.fileExists(name);
    host.readFile = (name) => files[name] ?? ts.sys.readFile(name);
    host.directoryExists = (dir) => dir.startsWith('/fx') || ts.sys.directoryExists(dir);
    host.realpath = (name) => name;
    const program = ts.createProgram({ rootNames: ['/fx/src/plugin-api/index.ts'], options, host });
    const checker = program.getTypeChecker();
    const found = findMatchingTypeReach(checker, program.getSourceFile('/fx/src/plugin-api/index.ts') as ts.SourceFile, matcher(checker)).join('\n');

    expect(found).toContain('a() -> SomePlugin (plugin instance)');
    expect(found).toContain('b.m -> FooManager (manager)');
    expect(found).toMatch(/c\(\) -> Worker \(lib\)/u);
    expect(found).toMatch(/D\.gl -> WebGL2RenderingContext \(lib\)/u);
  });
});
