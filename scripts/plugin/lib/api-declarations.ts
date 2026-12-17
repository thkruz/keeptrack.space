/**
 * Emits declaration files for the public plugin API entry and its supported subpaths, and compiles a plugin
 * against only those declarations. This is what an external plugin author sees: the plugin resolves the facade
 * through `.d.ts` files, never through the app source.
 *
 * The emit covers the declaration closure of the entries (every file their types import). Module specifiers that
 * use the app's path aliases (`@app/...`) are rewritten to relative paths, so the emitted tree is self-contained
 * and the plugin's own compile maps only the facade specifiers and `ootk`. A type that reaches an app-internal
 * module therefore pulls that module's declaration into the closure; {@link classifyDeclarations} names each one.
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import ts from 'typescript-api';
import { FACADE_ENTRIES, type FacadeSpecifier } from './api-surface';
import { REPO_ROOT } from './paths';

/** Specifiers a community plugin may resolve (everything except the first-party `/internal`). */
export const SUPPORTED_SPECIFIERS = (Object.keys(FACADE_ENTRIES) as FacadeSpecifier[]).filter((s) => s !== '@keeptrack/plugin-api/internal');

/** Git-ignored folder the declarations are emitted into. */
export const DECLARATIONS_DIR = resolve(REPO_ROOT, 'build', 'plugin-api-declarations');

const toPosix = (p: string): string => p.replaceAll('\\', '/');

const walk = (dir: string, out: string[] = []): string[] => {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);

    if (statSync(full).isDirectory()) {
      walk(full, out);
    } else if (name.endsWith('.d.ts')) {
      out.push(full);
    }
  }

  return out;
};

export interface EmitResult {
  outDir: string;
  /** Declaration files written, as repo-relative posix paths (`src/plugin-api/index.d.ts`). */
  files: string[];
  /** Emit diagnostics that are not plain "cannot name" noise; empty on a clean emit. */
  diagnostics: string[];
}

interface AliasRule {
  prefix: string;
  /** Repo-relative target folder, with trailing slash, or an exact file for a non-wildcard alias. */
  target: string;
  exact: boolean;
}

const aliasRules = (options: ts.CompilerOptions): AliasRule[] => {
  const rules: AliasRule[] = [];
  const base = options.pathsBasePath as string | undefined ?? REPO_ROOT;

  for (const [pattern, targets] of Object.entries(options.paths ?? {})) {
    if (pattern.startsWith('@keeptrack/plugin-api') || pattern === 'ootk') {
      continue;
    }
    const target = toPosix(relative(REPO_ROOT, resolve(base, targets[0].replace(/\*$/u, ''))));

    rules.push(pattern.endsWith('*') ? { prefix: pattern.slice(0, -1), target: `${target}/`, exact: false } : { prefix: pattern, target, exact: true });
  }

  return rules;
};

/** Rewrite alias specifiers in one emitted declaration to relative paths inside the emitted tree. */
export const rewriteAliases = (text: string, fileRel: string, rules: AliasRule[]): string =>
  text.replace(/(from\s+|import\s*\(\s*|import\s+)(['"])([^'"]+)\2/gu, (whole, lead: string, quote: string, spec: string) => {
    for (const rule of rules) {
      const hit = rule.exact ? spec === rule.prefix : spec.startsWith(rule.prefix);

      if (hit) {
        const targetRel = rule.exact ? rule.target : rule.target + spec.slice(rule.prefix.length);
        let rel = toPosix(relative(dirname(fileRel), targetRel));

        if (!rel.startsWith('.')) {
          rel = `./${rel}`;
        }

        return `${lead}${quote}${rel}${quote}`;
      }
    }

    return whole;
  });

/** Emit the declaration closure of the supported facade entries into `outDir` (cleared first). */
export function emitFacadeDeclarations(outDir: string = DECLARATIONS_DIR, extraRoots: string[] = []): EmitResult {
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

  rmSync(outDir, { recursive: true, force: true });
  mkdirSync(outDir, { recursive: true });

  const rootNames = [...SUPPORTED_SPECIFIERS.map((s) => resolve(REPO_ROOT, FACADE_ENTRIES[s])), ...extraRoots];
  const options: ts.CompilerOptions = {
    ...config.options,
    declaration: true,
    emitDeclarationOnly: true,
    noEmit: false,
    noEmitOnError: false,
    declarationMap: false,
    sourceMap: false,
    skipLibCheck: true,
    outDir,
    rootDir: REPO_ROOT,
  };
  const program = ts.createProgram({ rootNames, options });
  const emitted = program.emit(undefined, undefined, undefined, true);
  const diagnostics = emitted.diagnostics.map((d) => ts.flattenDiagnosticMessageText(d.messageText, '\n'));
  const rules = aliasRules(options);
  const files = walk(outDir).map((f) => toPosix(relative(outDir, f)));

  for (const rel of files) {
    const full = join(outDir, rel);

    writeFileSync(full, rewriteAliases(readFileSync(full, 'utf8'), rel, rules));
  }

  return { outDir, files: files.sort(), diagnostics };
}

export interface DeclarationClasses {
  /** `src/plugin-api/**`: the facade itself. */
  facade: string[];
  /** The `ootk` library, an allowed dependency of plugins. */
  ootk: string[];
  /** Anything else: an app-internal declaration the facade types reach. Each is a leak. */
  appInternal: string[];
}

export const classifyDeclarations = (files: string[]): DeclarationClasses => ({
  facade: files.filter((f) => f.startsWith('src/plugin-api/')),
  ootk: files.filter((f) => f.startsWith('src/engine/ootk/')),
  appInternal: files.filter((f) => !f.startsWith('src/plugin-api/') && !f.startsWith('src/engine/ootk/')),
});

export interface CompileResult {
  ok: boolean;
  errors: string[];
}

/**
 * Compile the plugin project at `tsconfigPath` (strict, no emit). Its paths map the supported facade specifiers to the
 * emitted declarations and `ootk`; nothing else under the repo's aliases resolves, so an `@app/...` import, or a
 * declaration that still needs one, is a "Cannot find module" error. `extraFiles` are compiled with the project.
 */
export function compileAgainstDeclarations(tsconfigPath: string, extraFiles: string[] = []): CompileResult {
  const config = ts.getParsedCommandLineOfConfigFile(
    tsconfigPath,
    {},
    {
      ...ts.sys,
      onUnRecoverableConfigFileDiagnostic: (d) => {
        throw new Error(ts.flattenDiagnosticMessageText(d.messageText, '\n'));
      },
    },
  );

  if (!config) {
    throw new Error(`Could not read ${tsconfigPath}`);
  }

  const program = ts.createProgram({ rootNames: [...config.fileNames, ...extraFiles], options: config.options });
  const errors = ts
    .getPreEmitDiagnostics(program)
    .filter((d) => d.category === ts.DiagnosticCategory.Error)
    .map((d) => {
      const where = d.file && d.start !== undefined ? `${toPosix(relative(REPO_ROOT, d.file.fileName))}:${d.file.getLineAndCharacterOfPosition(d.start).line + 1}` : '';

      return `${where} TS${d.code} ${ts.flattenDiagnosticMessageText(d.messageText, ' ')}`.trim();
    });

  return { ok: errors.length === 0, errors };
}

export const declarationsExist = (dir: string = DECLARATIONS_DIR): boolean => existsSync(join(dir, 'src/plugin-api/index.d.ts'));
