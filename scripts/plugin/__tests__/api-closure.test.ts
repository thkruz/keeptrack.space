import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { resolve } from 'node:path';
import { classifyDeclarations, computeDeclarationClosure, emitFacadeDeclarations, type DeclarationClosure } from '../lib/api-declarations';
import { inject } from 'vitest';
import { REPO_ROOT } from '../lib/paths';

/**
 * The type closure of the public entry and each supported subpath: the declaration files an author's compile can load,
 * found by following imports from the emitted declarations (not everything the emit writes).
 *
 * `api-declaration-closure.allowlist.txt` lists the app modules (outside `src/plugin-api`, ootk and the base of three.js effects) and the third-party
 * packages (other than ootk and three.js) still in that closure. It is a ratchet: a module in the closure that is not in the list
 * fails; a listed module that left the closure also fails until the list is regenerated, which only ever removes lines
 * (`UPDATE_API_CLOSURE=1`, refused when it would add one). Narrow the facade type instead of growing the list.
 */
const ALLOWLIST = resolve(REPO_ROOT, 'scripts', 'plugin', '__tests__', 'api-declaration-closure.allowlist.txt');

const OOTK_PREFIX = 'src/engine/ootk/';

const appModules = (c: DeclarationClosure): string[] => classifyDeclarations(c.files).appInternal.filter((f) => !f.startsWith('src/plugins-pro/')).sort();

/** Libraries that plugins import themselves. The app supplies the only copy of each. */
const SUPPORTED_LIBRARIES = new Set(['ootk', 'three']);

/** Third-party packages the closure imports from non-ootk files. ootk's own dependencies are ootk's business. */
const thirdParty = (c: DeclarationClosure): string[] =>
  Object.entries(c.external)
    .filter(([name, files]) => !SUPPORTED_LIBRARIES.has(name) && files.some((f) => !f.startsWith(OOTK_PREFIX)))
    .map(([name]) => `package:${name}`)
    .sort();

/**
 * The only third-party packages (besides ootk) a plugin author's compile may load types from, each with the named-stable
 * type that pulls it. A package outside this list fails; a package listed here that left the closure also fails, so the
 * list cannot go stale. Remove a line when the type stops naming the package.
 */
const THIRD_PARTY_EXCEPTIONS: Readonly<Record<string, string>> = {
  'package:draggabilly': 'DraggableBox and DraggableModal (named-stable classes)',
  'package:gl-matrix': 'OemSatellite and the camera types it reaches (named-stable)',
};

const render = (c: DeclarationClosure): string[] => appModules(c);

const readList = (): string[] =>
  existsSync(ALLOWLIST)
    ? readFileSync(ALLOWLIST, 'utf8')
        .split('\n')
        .filter((l) => l && !l.startsWith('#'))
    : [];

const header = (c: DeclarationClosure): string =>
  [
    `# closure files: ${c.files.length} (facade ${classifyDeclarations(c.files).facade.length}, ootk ${classifyDeclarations(c.files).ootk.length}, app ${appModules(c).length}); third-party exceptions: ${thirdParty(c).length}`,
    '# App modules and third-party packages still in the public type closure. This list can only shrink.',
    '# Regenerate after removing one: UPDATE_API_CLOSURE=1 npx vitest run scripts/plugin/__tests__/api-closure.test.ts',
    '',
  ].join('\n');

describe('public declaration closure', () => {
  let closure: DeclarationClosure;

  beforeAll(() => {
    expect((inject('facade') ?? emitFacadeDeclarations()).diagnostics).toEqual([]);
    closure = computeDeclarationClosure();
  }, 170_000);

  it('has no app module or third-party package outside the committed allow-list (new ones fail)', () => {
    const allowed = new Set(readList());
    const added = render(closure).filter((l) => !allowed.has(l));

    expect(added, 'new modules in the public type closure; narrow the facade type instead of adding to the list').toEqual([]);
  });

  it('lists only modules that are still in the closure (regenerate after removing one)', () => {
    const current = new Set(render(closure));
    const stale = readList().filter((l) => !current.has(l));

    if (process.env.UPDATE_API_CLOSURE === '1' && stale.length > 0) {
      const allowed = new Set(readList());

      expect(render(closure).filter((l) => !allowed.has(l))).toEqual([]);
      writeFileSync(ALLOWLIST, `${header(closure)}${render(closure).join('\n')}\n`);

      return;
    }
    expect(stale, 'left the closure: regenerate with UPDATE_API_CLOSURE=1').toEqual([]);
  });

  it('loads types from no third-party package beyond ootk, three.js and the named exceptions', () => {
    const packages = thirdParty(closure).filter((p) => !(p in THIRD_PARTY_EXCEPTIONS));

    expect(packages, 'new third-party package in the public type closure; narrow the facade type instead of adding an exception').toEqual([]);
    expect(Object.keys(closure.external).filter((n) => ['@supabase/supabase-js', 'i18next', 'module'].includes(n))).toEqual([]);
  });

  it('lists no third-party exception that left the closure', () => {
    const current = new Set(thirdParty(closure));

    expect(Object.keys(THIRD_PARTY_EXCEPTIONS).filter((p) => !current.has(p))).toEqual([]);
  });

  it('keeps the viewport manager, swath factory and mesh manager out of the closure', () => {
    const gone = ['src/engine/rendering/viewport-manager.d.ts', 'src/engine/rendering/draw-manager/swath-mesh-factory.d.ts', 'src/engine/rendering/mesh-manager.d.ts'];

    expect(closure.files.filter((f) => gone.includes(f))).toEqual([]);
  });

  it('follows imports from the entries and reports third-party packages (planted declarations)', () => {
    const dir = mkdtempSync(join(tmpdir(), 'kt-closure-'));

    try {
      mkdirSync(join(dir, 'src', 'plugin-api'), { recursive: true });
      mkdirSync(join(dir, 'src', 'app'), { recursive: true });
      for (const name of ['index', 'analysis', 'catalog', 'rendering', 'storage', 'worker', 'testing']) {
        writeFileSync(join(dir, 'src', 'plugin-api', `${name}.d.ts`), name === 'index' ? "import type { Leak } from '../app/leak';\nexport declare const x: Leak;\n" : 'export {};\n');
      }
      writeFileSync(join(dir, 'src', 'app', 'leak.d.ts'), "import type { User } from '@supabase/supabase-js';\n// import type { Z } from 'commented-out';\nexport type Leak = User;\n");
      writeFileSync(join(dir, 'src', 'app', 'unreached.d.ts'), 'export {};\n');
      const planted = computeDeclarationClosure(dir);

      expect(planted.files).toContain('src/app/leak.d.ts');
      expect(planted.files).not.toContain('src/app/unreached.d.ts');
      expect(Object.keys(planted.external)).toEqual(['@supabase/supabase-js']);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('reaches the files a public type names and not the whole emitted program', () => {
    expect(closure.files).toContain('src/plugin-api/index.d.ts');
    expect(closure.files.length).toBeLessThan(1000);
  });
});
