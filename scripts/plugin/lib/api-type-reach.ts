/**
 * Walks the TYPES of every export of a facade subpath and reports any path that reaches a forbidden class (the app
 * root `KeepTrack`, the `Engine`, the `PluginManager`). Runtime import walks miss this: a type-only export such as
 * `currentKeepTrack: KeepTrack | undefined`, or a getter whose return type is a class with a public `engine` field,
 * hands the whole app to a plugin without any runtime import of the root module.
 *
 * The walk follows public members only (properties, accessors, call and construct signatures, index signatures,
 * type arguments, union and intersection members). Private and protected members, `#private` names and types
 * declared in lib, node_modules or the vendored ootk sources are not followed.
 */
import ts from 'typescript-api';

const VENDORED = /[\\/](?:node_modules|ootk)[\\/]/u;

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

/** A walker that appends `path -> Class` to `hits` for each path from a type to a forbidden class. */
function createReachWalker_(checker: ts.TypeChecker, forbidden: readonly ForbiddenClass[], hits: string[]): (type: ts.Type, path: string) => void {
  const seen = new Set<ts.Type>();

  const walk = (type: ts.Type, path: string): void => {
    if (seen.has(type)) {
      return;
    }
    seen.add(type);

    const symbol = type.aliasSymbol ?? type.getSymbol();
    const hit = isForbidden(type.getSymbol(), forbidden) ?? isForbidden(type.aliasSymbol, forbidden);

    if (hit) {
      hits.push(`${path} -> ${hit.name}`);

      return;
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
      if (isHiddenMember(member)) {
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
