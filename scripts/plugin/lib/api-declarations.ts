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

// Generated files must keep the same code-unit order on every host.
const compareNames = (a: string, b: string): number => Number(a > b) - Number(a < b);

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

/** Emit the declaration closure of the supported facade entries into `outDir` (synced in place, never cleared). */
export function emitFacadeDeclarations(outDir: string = DECLARATIONS_DIR, extraRoots: string[] = []): EmitResult {
  const entries = SUPPORTED_SPECIFIERS.map((s) => resolve(REPO_ROOT, FACADE_ENTRIES[s]));

  return emitDeclarationRoots([...entries, ...extraRoots], outDir);
}

/** Use the same compiler, alias rewriting and closure walk for the real API and isolated test fixtures. */
export function emitDeclarationRoots(rootNames: string[], outDir: string): EmitResult {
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

  // Emit into a private staging folder, then sync into `outDir` in place. Another process (a parallel test file, an
  // author's compile) may be reading `outDir`; clearing it first made that read fail with ENOENT/EPERM.
  const finalDir = outDir;
  const staging = `${outDir}.stage-${process.pid}-${Date.now()}`;

  rmSync(staging, { recursive: true, force: true });
  mkdirSync(staging, { recursive: true });
  outDir = staging;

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

  syncDirectory(staging, finalDir, files);
  rmSync(staging, { recursive: true, force: true });

  return { outDir: finalDir, files: files.sort(compareNames), diagnostics };
}

/** Copy `files` from `from` into `to`, rewriting only what changed, and delete files in `to` that are not in the set. */
const syncDirectory = (from: string, to: string, files: string[]): void => {
  mkdirSync(to, { recursive: true });
  const keep = new Set(files);

  for (const rel of files) {
    const target = join(to, rel);
    const next = readFileSync(join(from, rel));

    if (!existsSync(target) || !readFileSync(target).equals(next)) {
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, next);
    }
  }

  for (const old of walk(to)) {
    if (!keep.has(toPosix(relative(to, old)))) {
      rmSync(old, { force: true });
    }
  }
};

export interface DeclarationClasses {
  /** `src/plugin-api/**`: the facade itself. */
  facade: string[];
  /** The `ootk` library, an allowed dependency of plugins. */
  ootk: string[];
  /** The shared base of three.js effects: a library that knows nothing of the app (fx-imports.test.ts checks that). */
  threeFx: string[];
  /** Anything else: an app-internal declaration the facade types reach. Each is a leak. */
  appInternal: string[];
}

const OOTK_FOLDER = 'src/engine/ootk/';
const THREE_FX_FOLDER = 'src/engine/rendering/three/fx/';

export const classifyDeclarations = (files: string[]): DeclarationClasses => ({
  facade: files.filter((f) => f.startsWith('src/plugin-api/')),
  ootk: files.filter((f) => f.startsWith(OOTK_FOLDER)),
  threeFx: files.filter((f) => f.startsWith(THREE_FX_FOLDER)),
  appInternal: files.filter((f) => !['src/plugin-api/', OOTK_FOLDER, THREE_FX_FOLDER].some((folder) => f.startsWith(folder))),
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

export interface DeclarationClosure {
  /** Emitted declaration files reachable from the supported entries by import/export/reference, repo-relative posix. */
  files: string[];
  /** Bare module specifiers (packages, node built-ins, assets) the closure imports, with the files that import them. */
  external: Record<string, string[]>;
}

const SPECIFIER_RE = /(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+|\brequire\(\s*)(['"])([^'"\n]+)\1|\/\/\/\s*<reference\s+path=(['"])([^'"\n]+)\3/gu;

const ASSET_RE = /\.(?:css|png|jpe?g|svg|json|glsl|obj|wasm|mp3|ogg)$/u;

const resolveDeclaration = (outDir: string, fromRel: string, spec: string): string | null => {
  const base = toPosix(join(dirname(fromRel), spec));
  const normalised = toPosix(relative('.', base));

  for (const candidate of [`${normalised}.d.ts`, `${normalised}/index.d.ts`, normalised]) {
    if (candidate.endsWith('.d.ts') && existsSync(join(outDir, candidate))) {
      return candidate;
    }
  }

  return null;
};

/**
 * The real type closure of the supported entries: the declaration files an author's compile can load, found by following
 * every import, re-export and reference from the entry declarations. `emitFacadeDeclarations` writes a declaration for
 * every file in the program (the implementation import graph); only the files named here are reachable from the contract.
 */
export function computeDeclarationClosure(outDir: string = DECLARATIONS_DIR): DeclarationClosure {
  const seen = new Set<string>();
  const external: Record<string, Set<string>> = {};
  const queue = SUPPORTED_SPECIFIERS.map((s) => toPosix(relative(REPO_ROOT, resolve(REPO_ROOT, FACADE_ENTRIES[s]))).replace(/\.tsx?$/u, '.d.ts'));

  while (queue.length > 0) {
    const file = queue.pop() as string;

    if (seen.has(file) || !existsSync(join(outDir, file))) {
      continue;
    }
    seen.add(file);
    const text = readFileSync(join(outDir, file), 'utf8').replace(/\/\*[\s\S]*?\*\//gu, '').replace(/^(?!\s*\/\/\/).*?\/\/.*$/gmu, (line) => (/['"]\s*;?\s*\/\//u.test(line) ? line : ''));
    const refs = readFileSync(join(outDir, file), 'utf8').match(/^\/\/\/\s*<reference\s+path=.*$/gmu) ?? [];

    for (const m of `${text}\n${refs.join('\n')}`.matchAll(SPECIFIER_RE)) {
      const spec = m[2] ?? m[4];

      if (ASSET_RE.test(spec) || spec === '@keeptrack/plugin-api' || spec.startsWith('@keeptrack/plugin-api/')) {
        continue;
      }
      if (spec.startsWith('.')) {
        const next = resolveDeclaration(outDir, file, spec);

        if (next) {
          queue.push(next);
        } else {
          (external[spec] ??= new Set()).add(file);
        }
      } else {
        const name = spec.startsWith('@') ? spec.split('/').slice(0, 2).join('/') : spec.split('/')[0];

        (external[name] ??= new Set()).add(file);
      }
    }
  }

  return {
    files: [...seen].sort(compareNames),
    external: Object.fromEntries(Object.entries(external).sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => [k, [...v].sort(compareNames)])),
  };
}
