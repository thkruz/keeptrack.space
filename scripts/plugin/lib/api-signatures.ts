/**
 * Full signatures of the public plugin API, one line per export and per public member of an exported class,
 * interface or object type. This is the text the committed signature file holds and the signature-diff tooling
 * compares: a narrowed parameter, a property that became readonly or a removed export changes a line, which the
 * names-and-kinds snapshot cannot see.
 */
import ts from 'typescript-api';
import { FACADE_ENTRIES, publicProgram, type FacadeSpecifier } from './api-surface';
import { REPO_ROOT } from './paths';

const FORMAT = ts.TypeFormatFlags.NoTruncation | ts.TypeFormatFlags.UseFullyQualifiedType | ts.TypeFormatFlags.WriteArrayAsGenericType;

const toPosix = (p: string): string => p.replaceAll('\\', '/');

/** Turns absolute `import("C:/repo/src/x")` paths printed by the checker into repo-relative ones, so the text is the same on every machine. */
export const normalizePaths = (text: string, root: string = REPO_ROOT): string => {
  const prefix = `${toPosix(root).replace(/\/$/u, '')}/`.toLowerCase();

  return text.replace(/import\("([^"]+)"\)/gu, (_m, p: string) => {
    const posix = toPosix(p);

    return `import("${posix.toLowerCase().startsWith(prefix) ? posix.slice(prefix.length) : posix}")`;
  });
};

const render = (checker: ts.TypeChecker, type: ts.Type, at: ts.Node, root: string): string => normalizePaths(checker.typeToString(type, at, FORMAT).replace(/\s+/gu, ' ').replace(/__@(\w+)@\d+/gu, '[Symbol.$1]'), root);

/** `__@iterator@123` is a compiler-internal key for a well-known symbol: print it as `[Symbol.iterator]`, stable across edits. */
const stableName = (name: string): string => name.replace(/^__@(\w+)@\d+$/u, '[Symbol.$1]');

function memberLines(checker: ts.TypeChecker, symbol: ts.Symbol, decl: ts.Declaration, prefix: string, out: Map<string, string>, root: string): void {
  const instance = checker.getDeclaredTypeOfSymbol(symbol);
  const groups: [string, ts.Type][] = ts.isClassDeclaration(decl)
    ? [
        ['static ', checker.getTypeOfSymbolAtLocation(symbol, decl)],
        ['', instance],
      ]
    : [['', instance]];

  for (const [tag, t] of groups) {
    for (const m of checker.getPropertiesOfType(t)) {
      const md = m.valueDeclaration ?? m.declarations?.[0];

      if (!md || m.name === 'prototype') {
        continue;
      }
      const mods = ts.getCombinedModifierFlags(md);

      // Private members print without a type, so nothing about them is public. Protected members are part of the
      // contract for subclasses and are recorded under a `protected ` tag.
      if (mods & ts.ModifierFlags.Private || m.name.startsWith('#')) {
        continue;
      }
      const access = mods & ts.ModifierFlags.Protected ? 'protected ' : '';
      const readonly = mods & ts.ModifierFlags.Readonly || (ts.isGetAccessor(md) && !m.declarations?.some(ts.isSetAccessor)) ? 'readonly ' : '';

      out.set(`${prefix}.${access}${tag}${stableName(m.name)}`, `${readonly}${render(checker, checker.getTypeOfSymbolAtLocation(m, md), md, root)}`);
    }
  }
}

/**
 * One line per export (and per public member of exported classes and object types): key -> signature. `entries` are
 * `[label, absolute file]` pairs of a program that already contains them. Shared with the private
 * `plugin-api-signature-diff` command, which runs it on a git ref's tree as well.
 */
export function collectSignatureLines(program: ts.Program, entries: readonly (readonly [string, string])[], root: string = REPO_ROOT): Map<string, string> {
  const checker = program.getTypeChecker();
  const out = new Map<string, string>();

  for (const [entry, file] of entries) {
    const source = program.getSourceFile(file);
    const moduleSymbol = source && checker.getSymbolAtLocation(source);

    if (!moduleSymbol) {
      continue;
    }
    for (const exp of checker.getExportsOfModule(moduleSymbol)) {
      const target = exp.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(exp) : exp;
      const key = `${entry} ${exp.name}`;
      const kinds: string[] = [];

      for (const decl of target.declarations ?? []) {
        if (ts.isClassDeclaration(decl) || ts.isInterfaceDeclaration(decl)) {
          kinds.push(ts.isClassDeclaration(decl) ? 'class' : 'interface');
          memberLines(checker, target, decl, key, out, root);
        } else if (ts.isTypeAliasDeclaration(decl)) {
          const aliased = checker.getDeclaredTypeOfSymbol(target);

          // An object-shaped alias lists its members like the class it replaced.
          if (aliased.flags & ts.TypeFlags.Object || aliased.flags & ts.TypeFlags.Intersection) {
            kinds.push('object type');
            memberLines(checker, target, decl, key, out, root);
          } else {
            kinds.push(normalizePaths(`type ${decl.type.getText().replace(/\s+/gu, ' ')}`, root));
          }
        } else if (ts.isEnumDeclaration(decl)) {
          kinds.push(`enum {${decl.members.map((m) => m.getText().replace(/\s+/gu, ' ')).join(', ')}}`);
        } else if (ts.isModuleDeclaration(decl)) {
          kinds.push('namespace');
        } else {
          kinds.push(`value ${render(checker, checker.getTypeOfSymbolAtLocation(target, decl), decl, root)}`);
        }
      }
      out.set(key, [...new Set(kinds)].join(' & ') || 'unresolved');
    }
  }

  return out;
}

/** The text of the committed signature file: the main entry and each supported subpath (never `/internal`), sorted. */
export function renderSignatureFile(program: ts.Program = publicProgram().program, specifiers: readonly FacadeSpecifier[] = supportedSpecifiers()): string {
  const lines = collectSignatureLines(
    program,
    specifiers.map((s) => [s, `${REPO_ROOT}/${FACADE_ENTRIES[s]}`] as const),
  );
  const sorted = [...lines.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));

  return `${sorted.map(([key, sig]) => `${key} :: ${sig}`).join('\n')}\n`;
}

export const supportedSpecifiers = (): FacadeSpecifier[] => (Object.keys(FACADE_ENTRIES) as FacadeSpecifier[]).filter((s) => s !== '@keeptrack/plugin-api/internal');
