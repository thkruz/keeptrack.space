/**
 * Gate 5: dependency direction. Rules in deps-rules.json are checked against the import graph.
 * Rules not marked confirmed always warn ("unconfirmed rule"), never fail.
 * usage: npx tsx scripts/gates/deps.ts [--all] [--strict] [--base <ref>] [--out <dir>] (result JSON goes to <dir>/deps.json,
 * default .metrics/deps.json in the repo).
 */
import { existsSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import ts from 'typescript-api';
import { changedLines, isChangedRange } from './lib/changed';
import { finish, isMain, parseGateArgs, type GateOptions } from './lib/cli';
import { globToRegExp, listSourceFiles, REPO_ROOT } from './lib/functions';
import { buildResult, failStatus, type GateItem, type GateResult } from './lib/report';

export interface DepRule {
  id: string;
  description: string;
  from: string[];
  exceptFrom?: string[];
  /** Exact-file exceptions (composition roots), each with the reason it is allowed. */
  exceptions?: { from: string; reason: string }[];
  to: string[];
  exceptTo?: string[];
  confirmed: boolean;
}

/** One known-failing edge, tracked until the API gap that closes it ships. No wildcards. */
export interface TrackedEdge {
  rule: string;
  from: string;
  to: string;
  reason: string;
  removal: string;
}

export interface ImportRef { specifier: string; line: number }

/** Path aliases (tsconfig.base.json / vitest.config.ts). Order matters: longer prefixes first. */
const ALIASES: [string, string][] = [
  ['@keeptrack/plugin-api/analysis', 'src/plugin-api/analysis'],
  ['@keeptrack/plugin-api/rendering', 'src/plugin-api/rendering'],
  ['@keeptrack/plugin-api/internal', 'src/plugin-api/internal'],
  ['@keeptrack/plugin-api/catalog', 'src/plugin-api/catalog'],
  ['@keeptrack/plugin-api/storage', 'src/plugin-api/storage'],
  ['@keeptrack/plugin-api/testing', 'src/plugin-api/testing'],
  ['@keeptrack/plugin-api/three-fx', 'src/plugin-api/three-fx'],
  ['@keeptrack/plugin-api/three', 'src/plugin-api/three'],
  ['@keeptrack/plugin-api/worker', 'src/plugin-api/worker'],
  ['@keeptrack/plugin-api', 'src/plugin-api/index'],
  ['@plugins-external/', 'src/plugins-external/'],
  ['@plugins-pro/', 'src/plugins-pro/'],
  ['@engine/', 'src/engine/'],
  ['@ootk/', 'src/engine/ootk/'],
  ['@app/', 'src/'],
];

export function extractImports(text: string, file = 'x.ts'): ImportRef[] {
  const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, file.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const out: ImportRef[] = [];
  const add = (lit: ts.Node | undefined) => {
    if (lit && ts.isStringLiteralLike(lit)) {
      out.push({ specifier: lit.text, line: sf.getLineAndCharacterOfPosition(lit.getStart(sf)).line + 1 });
    }
  };
  const visit = (n: ts.Node) => {
    if ((ts.isImportDeclaration(n) || ts.isExportDeclaration(n)) && n.moduleSpecifier) {
      add(n.moduleSpecifier);
    } else if (ts.isCallExpression(n) && n.arguments.length > 0 &&
      (n.expression.kind === ts.SyntaxKind.ImportKeyword || (ts.isIdentifier(n.expression) && n.expression.text === 'require'))) {
      add(n.arguments[0]);
    } else if (ts.isImportTypeNode(n) && ts.isLiteralTypeNode(n.argument)) {
      add(n.argument.literal);
    }
    ts.forEachChild(n, visit);
  };

  visit(sf);

  return out;
}

const EXTS = ['', '.ts', '.tsx', '.js', '.d.ts', '/index.ts', '/index.tsx', '/index.js'];

function probe(rel: string, root: string): string | null {
  for (const e of EXTS) {
    const abs = path.join(root, rel + e);

    if (existsSync(abs) && statSync(abs).isFile()) {
      return rel + e;
    }
  }

  return null;
}

/** Resolve a specifier to a repo-relative path, or return the raw specifier for packages. */
export function resolveSpecifier(spec: string, fromFile: string, root = REPO_ROOT): string {
  if (spec.startsWith('.')) {
    const rel = path.posix.normalize(path.posix.join(path.posix.dirname(fromFile), spec));

    return probe(rel, root) ?? rel;
  }
  for (const [prefix, target] of ALIASES) {
    if (spec === prefix || spec.startsWith(prefix.endsWith('/') ? prefix : `${prefix}/`) || (!prefix.endsWith('/') && spec === prefix)) {
      const rel = prefix.endsWith('/') ? target + spec.slice(prefix.length) : target;

      return probe(rel, root) ?? rel;
    }
  }

  return spec;
}

const compile = (globs: string[] | undefined) => (globs ?? []).map(globToRegExp);
const anyMatch = (res: RegExp[], s: string) => res.some((r) => r.test(s));

const isExceptedFrom = (rule: DepRule, fromFile: string) =>
  anyMatch(compile(rule.exceptFrom), fromFile) || (rule.exceptions ?? []).some((e) => e.from === fromFile);

export function violates(rule: DepRule, fromFile: string, resolved: string): boolean {
  return anyMatch(compile(rule.from), fromFile) && !isExceptedFrom(rule, fromFile) &&
    anyMatch(compile(rule.to), resolved) && !anyMatch(compile(rule.exceptTo), resolved);
}

export function loadRules(file = path.join(import.meta.dirname, 'deps-rules.json')): DepRule[] {
  return (JSON.parse(readFileSync(file, 'utf-8')) as { rules: DepRule[] }).rules;
}

export function loadTracked(file = path.join(import.meta.dirname, 'deps-tracked-edges.json')): TrackedEdge[] {
  return (JSON.parse(readFileSync(file, 'utf-8')) as { edges: TrackedEdge[] }).edges;
}

export function runDeps(opts: GateOptions): GateResult {
  const rules = loadRules();
  const tracked = loadTracked();
  const seenTracked = new Set<TrackedEdge>();
  const changed = changedLines(opts.base);
  const items: GateItem[] = [];
  const perRule: Record<string, number> = {};
  const files = listSourceFiles();
  // .d.ts shims are not in listSourceFiles but src/plugins-pro.d.ts is exempt by rule anyway.

  for (const file of files) {
    const rulesForFile = rules.filter((r) => anyMatch(compile(r.from), file) && !isExceptedFrom(r, file));

    if (rulesForFile.length === 0) {
      continue;
    }
    for (const imp of extractImports(readFileSync(path.join(REPO_ROOT, file), 'utf-8'), file)) {
      const resolved = resolveSpecifier(imp.specifier, file);

      for (const rule of rulesForFile) {
        if (!violates(rule, file, resolved)) {
          continue;
        }
        const isChanged = isChangedRange(changed, file, imp.line, imp.line);

        if (!opts.all && !isChanged) {
          continue;
        }
        const trackedEdge = tracked.find((t) => t.rule === rule.id && t.from === file && t.to === resolved);

        if (trackedEdge) {
          seenTracked.add(trackedEdge);
        }
        perRule[rule.id] = (perRule[rule.id] ?? 0) + 1;
        items.push({
          id: `${rule.id}:${file}:${imp.line}`,
          file,
          line: imp.line,
          name: rule.id,
          changed: isChanged,
          // A confirmed rule fails on every untracked edge, changed or not; a tracked edge only warns.
          status: !rule.confirmed ? failStatus(isChanged, true) : trackedEdge ? 'warn' : 'fail',
          unconfirmed: !rule.confirmed,
          message: `${rule.confirmed ? '' : 'unconfirmed rule: '}${trackedEdge ? 'tracked edge: ' : ''}imports ${resolved} (${rule.description})${trackedEdge ? ` [removal: ${trackedEdge.removal}]` : ''}`,
          detail: { rule: rule.id, specifier: imp.specifier, resolved, tracked: !!trackedEdge },
        });
      }
    }
  }

  const stale = tracked.filter((t) => !seenTracked.has(t));
  const notes = [`${files.length} files scanned`, `violations per rule: ${JSON.stringify(perRule)}`];

  notes.push(`${seenTracked.size} tracked edges (deps-tracked-edges.json) still present`);
  if (opts.all && stale.length > 0) {
    notes.push(`${stale.length} stale tracked edges, remove them from deps-tracked-edges.json: ${stale.map((t) => `${t.from} -> ${t.to}`).join('; ')}`);
  }
  if (rules.some((r) => !r.confirmed)) {
    notes.push(`unconfirmed rules (${rules.filter((r) => !r.confirmed).map((r) => r.id).join(', ')}): violations are warn-level until Ted confirms the rule list`);
  }

  return buildResult({ gate: 'deps', head: opts.head, base: opts.base, mode: opts.all ? 'all' : 'changed', notes, items });
}

if (isMain(import.meta.url)) {
  const opts = parseGateArgs(process.argv.slice(2));
  const result = runDeps(opts);
  const code = finish(result, opts.out);

  // --strict: fail on any untracked violation of a confirmed rule, even in --all mode (release check).
  process.exit(process.argv.includes('--strict') && result.summary.fail > 0 ? 1 : code);
}
