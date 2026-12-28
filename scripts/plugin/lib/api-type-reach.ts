/**
 * Walks the TYPES of every export of a facade subpath and reports any path that reaches a forbidden class (the app
 * root `KeepTrack`, the `Engine`, the `PluginManager`). Runtime import walks miss this: a type-only export such as
 * `currentKeepTrack: KeepTrack | undefined`, or a getter whose return type is a class with a public `engine` field,
 * hands the whole app to a plugin without any runtime import of the root module.
 *
 * The walk follows public members only (properties, accessors, call and construct signatures, index signatures,
 * type arguments, union and intersection members). Private and protected members, `#private` names and types
 * declared in lib, node_modules or the vendored ootk sources, or in the shared base of three.js effects, are not followed.
 */
import ts from 'typescript-api';

const VENDORED = /[\\/](?:node_modules|ootk|rendering[\\/]three[\\/]fx)[\\/]/u;

/** A forbidden class: the file it is declared in (suffix, `/` separators) and its name. */
export interface ForbiddenClass {
  fileSuffix: string;
  name: string;
}

export const APP_ROOT_CLASSES: readonly ForbiddenClass[] = Object.freeze([
  { fileSuffix: 'src/keeptrack.ts', name: 'KeepTrack' },
  { fileSuffix: 'src/engine/engine.ts', name: 'Engine' },
  { fileSuffix: 'src/plugins/plugins.ts', name: 'PluginManager' },
]);

const isForbidden = (symbol: ts.Symbol | undefined, forbidden: readonly ForbiddenClass[]): ForbiddenClass | undefined => {
  for (const d of symbol?.declarations ?? []) {
    const file = d.getSourceFile().fileName.replace(/\\/gu, '/');

    const hit = forbidden.find((f) => file.endsWith(f.fileSuffix) && symbol?.name === f.name);

    if (hit) {
      return hit;
    }
  }

  return undefined;
};

const isOutsideSources = (symbol: ts.Symbol | undefined): boolean => {
  const d = symbol?.declarations?.[0];

  if (!d) {
    return false;
  }
  const file = d.getSourceFile();

  return file.isDeclarationFile || VENDORED.test(file.fileName);
};

const isHiddenMember = (member: ts.Symbol): boolean =>
  member.name.startsWith('#') ||
  (member.declarations ?? []).some((d) => (ts.getCombinedModifierFlags(d) & (ts.ModifierFlags.Private | ts.ModifierFlags.Protected)) !== 0);

/**
 * `src/path/file.ts::Name` for a class declared in the app's own sources (not lib, node_modules, ootk or the facade
 * folder), else undefined. These are the classes a plugin author can name through the public types.
 */
export function appClassKey(symbol: ts.Symbol | undefined): string | undefined {
  if (!symbol || !(symbol.flags & ts.SymbolFlags.Class)) {
    return undefined;
  }
  const decl = symbol.declarations?.[0];

  if (!decl) {
    return undefined;
  }
  const file = decl.getSourceFile();
  const name = file.fileName.replace(/\\/gu, '/');
  const at = name.lastIndexOf('/src/');

  if (file.isDeclarationFile || VENDORED.test(name) || at < 0 || name.slice(at + 1).startsWith('src/plugin-api/')) {
    return undefined;
  }

  return `${name.slice(at + 1)}::${symbol.name}`;
}

/** Private and `#private` members: the emitted declaration prints them without a type, so nothing is reachable through them. */
const isPrivateMember = (member: ts.Symbol): boolean =>
  member.name.startsWith('#') || (member.declarations ?? []).some((d) => (ts.getCombinedModifierFlags(d) & ts.ModifierFlags.Private) !== 0);

/** A walker that appends `path -> Class` to `hits` for each path from a type to a forbidden class. */
function createReachWalker_(
  checker: ts.TypeChecker,
  forbidden: readonly ForbiddenClass[],
  hits: string[],
  options: { includeHidden?: boolean; unlisted?: ReadonlySet<string>; matches?: (type: ts.Type) => string | undefined } = {},
): (type: ts.Type, path: string) => void {
  const seen = new Set<ts.Type>();

  const walk = (type: ts.Type, path: string): void => {
    if (seen.has(type)) {
      // A match is reported at every edge that reaches it, so a second route to the same type is not hidden.
      const again = options.matches?.(type);

      if (again) {
        hits.push(`${path} -> ${again}`);
      }

      return;
    }
    seen.add(type);

    const symbol = type.aliasSymbol ?? type.getSymbol();
    const hit = isForbidden(type.getSymbol(), forbidden) ?? isForbidden(type.aliasSymbol, forbidden);

    if (hit) {
      hits.push(`${path} -> ${hit.name}`);

      return;
    }
    const matched = options.matches?.(type);

    if (matched) {
      hits.push(`${path} -> ${matched}`);
    }
    if (options.unlisted) {
      const key = appClassKey(type.getSymbol());

      if (key && !options.unlisted.has(key)) {
        hits.push(`${path} -> ${key}`);
      }
    }
    if (options.matches && type.flags & (ts.TypeFlags.TypeParameter | ts.TypeFlags.IndexedAccess | ts.TypeFlags.Conditional | ts.TypeFlags.Substitution)) {
      // A generic return such as PluginOf<K> is judged by what its constraint can be.
      const base = checker.getBaseConstraintOfType(type);

      if (base && base !== type) {
        walk(base, path);
      }
    }
    if (type.isUnionOrIntersection()) {
      type.types.forEach((t) => walk(t, path));

      return;
    }
    const isReference = (type.flags & ts.TypeFlags.Object) !== 0 && ((type as ts.ObjectType).objectFlags & ts.ObjectFlags.Reference) !== 0;
    /*
     * A library type alias over a type (Omit<App, 'x'>, Pick, Partial, Readonly, Record) is checked by what it
     * resolves to: its members, not its type arguments. Walking the arguments reported the members Omit removes.
     */
    const isResolvedLibAlias = !isReference && (type.aliasTypeArguments?.length ?? 0) > 0 && isOutsideSources(type.aliasSymbol);

    if (isOutsideSources(symbol) && !isResolvedLibAlias && !(type.aliasTypeArguments?.length || isReference)) {
      return;
    }
    if (!isResolvedLibAlias) {
      for (const arg of type.aliasTypeArguments ?? []) {
        walk(arg, `${path}<>`);
      }
    }
    if (isReference) {
      for (const arg of checker.getTypeArguments(type as ts.TypeReference)) {
        walk(arg, `${path}<>`);
      }
    }
    if (isOutsideSources(symbol) && !isResolvedLibAlias) {
      return;
    }
    for (const member of checker.getPropertiesOfType(type)) {
      if (options.includeHidden ? isPrivateMember(member) : isHiddenMember(member)) {
        continue;
      }
      walk(checker.getTypeOfSymbol(member), `${path}.${member.name}`);
    }
    for (const kind of [ts.SignatureKind.Call, ts.SignatureKind.Construct]) {
      for (const sig of checker.getSignaturesOfType(type, kind)) {
        const mark = kind === ts.SignatureKind.Call ? '()' : 'new()';

        sig.getParameters().forEach((p) => walk(checker.getTypeOfSymbol(p), `${path}${mark}[${p.name}]`));
        walk(sig.getReturnType(), `${path}${mark}`);
      }
    }
    for (const info of checker.getIndexInfosOfType(type)) {
      walk(info.type, `${path}[]`);
    }
  };

  return walk;
}

/**
 * Paths from each public member of `type` (its properties' types, as a value would show them) to a forbidden class.
 * Unlike {@link findForbiddenTypeReach} this ignores how the type was written (`Omit<App, ...>` carries the whole app
 * type as a type argument) and checks only what a holder of the value can reach.
 */
export function findForbiddenMemberReach(checker: ts.TypeChecker, type: ts.Type, name: string, forbidden: readonly ForbiddenClass[]): string[] {
  const hits: string[] = [];

  for (const member of checker.getPropertiesOfType(type)) {
    if (!isHiddenMember(member)) {
      createReachWalker_(checker, forbidden, hits)(checker.getTypeOfSymbol(member), `${name}.${member.name}`);
    }
  }

  return hits;
}

/** Paths (`export.member.()...`) from each export of the module to a forbidden class. */
export function findForbiddenTypeReach(checker: ts.TypeChecker, source: ts.SourceFile, forbidden: readonly ForbiddenClass[] = APP_ROOT_CLASSES): string[] {
  const moduleSymbol = checker.getSymbolAtLocation(source);

  if (!moduleSymbol) {
    throw new Error(`No module symbol for ${source.fileName}`);
  }

  const hits: string[] = [];
  const walk = createReachWalker_(checker, forbidden, hits);

  for (const exported of checker.getExportsOfModule(moduleSymbol)) {
    const target = exported.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(exported) : exported;
    const direct = isForbidden(target, forbidden);

    if (direct) {
      hits.push(`${exported.name} -> ${direct.name}`);
      continue;
    }
    if (target.flags & ts.SymbolFlags.Value) {
      walk(checker.getTypeOfSymbol(target), exported.name);
    }
    if (target.flags & (ts.SymbolFlags.Type | ts.SymbolFlags.Class | ts.SymbolFlags.Interface | ts.SymbolFlags.TypeAlias)) {
      walk(checker.getDeclaredTypeOfSymbol(target), exported.name);
    }
  }

  return hits;
}

/**
 * Allow-list check: every app class reachable from an export of the module (public AND protected members; private and
 * `#private` members print without a type in the declarations, so they reach nothing) must be named in `allowed` (`file::Class` keys). Returns `export.path -> key` for each class that
 * is not. The list can only shrink: a class that stops being reachable must be removed from it.
 */
export function findUnlistedClassReach(checker: ts.TypeChecker, source: ts.SourceFile, allowed: ReadonlySet<string>): string[] {
  const moduleSymbol = checker.getSymbolAtLocation(source);

  if (!moduleSymbol) {
    throw new Error(`No module symbol for ${source.fileName}`);
  }
  const hits: string[] = [];
  const walk = createReachWalker_(checker, [], hits, { includeHidden: true, unlisted: allowed });

  for (const exported of checker.getExportsOfModule(moduleSymbol)) {
    const target = exported.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(exported) : exported;
    const key = appClassKey(target);

    if (key && !allowed.has(key)) {
      hits.push(`${exported.name} -> ${key}`);
    }
    if (target.flags & ts.SymbolFlags.Value) {
      walk(checker.getTypeOfSymbol(target), exported.name);
    }
    if (target.flags & (ts.SymbolFlags.Type | ts.SymbolFlags.Class | ts.SymbolFlags.Interface | ts.SymbolFlags.TypeAlias)) {
      walk(checker.getDeclaredTypeOfSymbol(target), exported.name);
    }
  }

  return hits;
}

/** Every app class key reachable from the module (the same walk with an empty allow-list), de-duplicated. */
export function listReachableClasses(checker: ts.TypeChecker, source: ts.SourceFile): string[] {
  return [...new Set(findUnlistedClassReach(checker, source, new Set()).map((h) => h.split(' -> ')[1]))].sort((a, b) => Number(a > b) - Number(a < b));
}

/**
 * Paths from each export of the module (static and instance members of exported classes, protected ones included,
 * functions, object types, event payload tuples) to a type for which `matches` returns a label. Used by the instance
 * reach sweep: a plugin class instance, a manager, a Worker, a WebGL context or the app object.
 */
export function findMatchingTypeReach(checker: ts.TypeChecker, source: ts.SourceFile, matches: (type: ts.Type) => string | undefined): string[] {
  const moduleSymbol = checker.getSymbolAtLocation(source);

  if (!moduleSymbol) {
    throw new Error(`No module symbol for ${source.fileName}`);
  }
  const hits: string[] = [];
  const walk = createReachWalker_(checker, [], hits, { includeHidden: true, matches });

  for (const exported of checker.getExportsOfModule(moduleSymbol)) {
    const target = exported.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(exported) : exported;

    if (target.flags & ts.SymbolFlags.Value) {
      walk(checker.getTypeOfSymbol(target), exported.name);
    }
    if (target.flags & (ts.SymbolFlags.Type | ts.SymbolFlags.Class | ts.SymbolFlags.Interface | ts.SymbolFlags.TypeAlias)) {
      walk(checker.getDeclaredTypeOfSymbol(target), exported.name);
    }
  }

  return hits;
}
