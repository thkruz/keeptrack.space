/**
 * Reads the public plugin API surface with the TypeScript compiler API (the `typescript-api` package,
 * TypeScript 5.x, which the repo already uses for the import policy). Tests use it to snapshot the
 * export names of each facade subpath and to look at declarations such as `@deprecated` tags.
 */
import { resolve } from 'node:path';
import ts from 'typescript-api';
import { REPO_ROOT } from './paths';

/** The facade entry files, by the specifier a plugin writes. */
export const FACADE_ENTRIES = {
  '@keeptrack/plugin-api': 'src/plugin-api/index.ts',
  '@keeptrack/plugin-api/analysis': 'src/plugin-api/analysis.ts',
  '@keeptrack/plugin-api/catalog': 'src/plugin-api/catalog.ts',
  '@keeptrack/plugin-api/internal': 'src/plugin-api/internal.ts',
  '@keeptrack/plugin-api/rendering': 'src/plugin-api/rendering.ts',
  '@keeptrack/plugin-api/storage': 'src/plugin-api/storage.ts',
  '@keeptrack/plugin-api/testing': 'src/plugin-api/testing.ts',
  '@keeptrack/plugin-api/three': 'src/plugin-api/three.ts',
  '@keeptrack/plugin-api/three-fx': 'src/plugin-api/three-fx.ts',
  '@keeptrack/plugin-api/worker': 'src/plugin-api/worker.ts',
} as const;

export type FacadeSpecifier = keyof typeof FACADE_ENTRIES;

export interface PublicProgram {
  program: ts.Program;
  checker: ts.TypeChecker;
}

let cached: PublicProgram | null = null;

/** One program over every facade entry, built with the host's tsconfig.build.json options. Binding only; nothing is type-checked. */
export function publicProgram(): PublicProgram {
  if (cached) {
    return cached;
  }

  const config = ts.getParsedCommandLineOfConfigFile(
    resolve(REPO_ROOT, 'tsconfig.build.json'),
    {},
    {
      ...ts.sys,
      onUnRecoverableConfigFileDiagnostic: (d) => {
        throw new Error(ts.flattenDiagnosticMessageText(d.messageText, '\n'));
      },
    },
  );

  if (!config) {
    throw new Error('Could not read tsconfig.build.json');
  }

  const rootNames = Object.values(FACADE_ENTRIES).map((file) => resolve(REPO_ROOT, file));
  const program = ts.createProgram({ rootNames, options: { ...config.options, noEmit: true } });

  cached = { program, checker: program.getTypeChecker() };

  return cached;
}

const isTypeOnlyExport = (symbol: ts.Symbol): boolean =>
  (symbol.declarations ?? []).some((d) => ts.isExportSpecifier(d) && (d.isTypeOnly || d.parent.parent.isTypeOnly));

/** The resolved symbol behind an export (follows re-export aliases). */
export function resolveExport(checker: ts.TypeChecker, symbol: ts.Symbol): ts.Symbol {
  return symbol.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(symbol) : symbol;
}

/** Every export of a facade subpath as `name` -> `value` or `type`, sorted by name. A `export type { X }` of a class is a type for the plugin author. */
export function exportKinds(specifier: FacadeSpecifier): Array<{ name: string; kind: 'value' | 'type' }> {
  const { program, checker } = publicProgram();
  const source = program.getSourceFile(resolve(REPO_ROOT, FACADE_ENTRIES[specifier]));
  const moduleSymbol = source ? checker.getSymbolAtLocation(source) : undefined;

  if (!moduleSymbol) {
    throw new Error(`No module symbol for ${specifier}`);
  }

  return checker
    .getExportsOfModule(moduleSymbol)
    .map((symbol) => {
      const target = resolveExport(checker, symbol);
      const isValue = !isTypeOnlyExport(symbol) && (target.flags & ts.SymbolFlags.Value) !== 0;

      return { name: symbol.name, kind: isValue ? ('value' as const) : ('type' as const) };
    })
    .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
}

/** Names of one subpath's exports, for "is it exported from this specifier" checks. */
export function exportNames(specifier: FacadeSpecifier): Set<string> {
  return new Set(exportKinds(specifier).map((e) => e.name));
}

const VENDORED = /[\\/](?:node_modules|ootk)[\\/]/u;

/** Class, interface or type-alias symbols with this name in the program's own sources (not node_modules or the ootk submodule). */
export function findDeclaredTypes(name: string): ts.Symbol[] {
  const { program, checker } = publicProgram();
  const found = new Map<ts.Symbol, true>();

  for (const file of program.getSourceFiles()) {
    if (file.isDeclarationFile || VENDORED.test(file.fileName)) {
      continue;
    }
    ts.forEachChild(file, (node) => {
      if ((ts.isClassDeclaration(node) || ts.isInterfaceDeclaration(node) || ts.isEnumDeclaration(node)) && node.name?.text === name) {
        const symbol = checker.getSymbolAtLocation(node.name);

        if (symbol) {
          found.set(symbol, true);
        }
      }
    });
  }

  return [...found.keys()];
}

/** A property of the declared type: instance side first, then the static side of a class. */
export function findMember(container: ts.Symbol, member: string): ts.Symbol | undefined {
  const { checker } = publicProgram();
  const declaration = container.declarations?.[0];

  if (!declaration) {
    return undefined;
  }

  const instance = checker.getDeclaredTypeOfSymbol(container).getProperty(member);

  return instance ?? checker.getTypeOfSymbolAtLocation(container, declaration).getProperty(member);
}

/** True when the symbol's JSDoc carries an `@deprecated` tag. */
export function isDeprecated(symbol: ts.Symbol): boolean {
  const { checker } = publicProgram();

  return symbol.getJsDocTags(checker).some((tag) => tag.name === 'deprecated');
}

/** Own (non-vendored, non-test) source files of the program, for scans that must cover all of src. */
export function ownSourceFiles(): ts.SourceFile[] {
  return publicProgram().program.getSourceFiles().filter((f) => !f.isDeclarationFile && !VENDORED.test(f.fileName));
}
