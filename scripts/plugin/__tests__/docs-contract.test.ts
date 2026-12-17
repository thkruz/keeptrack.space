import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { exportNames, type FacadeSpecifier, FACADE_ENTRIES, publicProgram } from '../lib/api-surface';
import { ALLOWED_SPECIFIER, TESTING_SPECIFIER } from '../lib/import-policy';

/** Docs show the testing kit in test code, where the policy allows it. */
const allowedInDocs = (specifier: string): boolean => ALLOWED_SPECIFIER.test(specifier) || specifier === TESTING_SPECIFIER;
import { REPO_ROOT } from '../lib/paths';

// The first call builds the TypeScript program, which is slow when the whole suite runs in parallel.
beforeAll(() => {
  publicProgram();
}, 120_000);

/**
 * The plugin docs are a contract: every import they show must pass the import policy and name something the
 * facade exports, every plugin id they use must be in PluginApiMap, and the "Before and after" table must point
 * at real exports. Examples under docs/examples are compiled by `npm run typecheck:examples`.
 */
const DOCS = ['plugin-api.md', 'plugin-api-migration.md', 'plugin-style-guide.md'];
const read = (name: string): string => readFileSync(resolve(REPO_ROOT, 'docs', name), 'utf8');
const FACADE_SPECIFIERS = new Set<string>(Object.keys(FACADE_ENTRIES));

/** Source of every fenced ts/js block in a doc. */
const codeBlocks = (md: string): string[] => [...md.matchAll(/```(?:ts|tsx|js|typescript)\n([\s\S]*?)```/gu)].map((m) => m[1]);

/** `import { A, type B as C } from 'spec'` -> spec and the exported names (before `as`). */
const namedImports = (text: string): Array<{ specifier: string; names: string[] }> =>
  [...text.matchAll(/import\s+(?:type\s+)?\{([^}]*)\}\s*from\s*['"]([^'"]+)['"]/gu)].map((m) => ({
    specifier: m[2],
    names: m[1]
      .split(',')
      .map((n) =>
        n
          .trim()
          .replace(/^type\s+/u, '')
          .split(/\s+as\s+/u)[0]
          .trim(),
      )
      .filter(Boolean),
  }));

const allSpecifiers = (text: string): string[] => [...text.matchAll(/(?:from|import)\s*\(?\s*['"]([^'"]+)['"]/gu)].map((m) => m[1]);

describe('documented import specifiers', () => {
  it.each(DOCS)('%s: every specifier in a code block is allowed by the import policy', (doc) => {
    const md = read(doc);
    const specifiers = codeBlocks(md).flatMap(allSpecifiers);

    for (const specifier of specifiers) {
      expect(allowedInDocs(specifier), `${doc} shows an import of '${specifier}', which the policy rejects`).toBe(true);
    }
  });

  it.each(DOCS)('%s: every name imported from a facade subpath in a code block is exported there', (doc) => {
    for (const { specifier, names } of codeBlocks(read(doc)).flatMap(namedImports)) {
      if (!FACADE_SPECIFIERS.has(specifier)) {
        continue;
      }

      const exported = exportNames(specifier as FacadeSpecifier);

      for (const name of names) {
        expect(exported.has(name), `${doc}: '${name}' is not exported from '${specifier}'`).toBe(true);
      }
    }
  });

  it('plugin-api.md and the migration guide list only real subpaths in their import tables', () => {
    for (const doc of ['plugin-api.md', 'plugin-api-migration.md']) {
      const rows = read(doc).split('\n').filter((l) => /^\| `@keeptrack\/plugin-api(?:\/\w+)?` \|/u.test(l));
      const listed = rows.map((r) => /`([^`]+)`/u.exec(r)![1]);

      expect(listed.length, `${doc}: import table not found`).toBeGreaterThanOrEqual(6);
      for (const specifier of listed) {
        expect(allowedInDocs(specifier), `${doc}: '${specifier}' is in the table of allowed imports but the policy rejects it`).toBe(true);
      }
      // every allowed subpath is documented
      for (const sub of ['analysis', 'catalog', 'rendering', 'storage', 'testing']) {
        expect(listed, `${doc} does not list the ${sub} subpath`).toContain(`@keeptrack/plugin-api/${sub}`);
      }
      expect(listed, `${doc} lists the first-party-only /internal as allowed`).not.toContain('@keeptrack/plugin-api/internal');
    }
  });
});

describe('"Before and after" table of the migration guide', () => {
  const md = read('plugin-api-migration.md');
  const start = md.indexOf('## Before and after');
  const rows = md
    .slice(start, md.indexOf('\n## ', start + 5))
    .split('\n')
    .filter((l) => l.startsWith('| ') && !l.startsWith('| ---') && !l.startsWith('| v13'));

  it('has its rows', () => {
    expect(rows.length).toBeGreaterThanOrEqual(15);
  });

  it('every v14 symbol is exported from the specifier the row names', () => {
    let checked = 0;

    for (const row of rows) {
      const v14 = row.split('|')[2];

      // Form 1: `import { A, B } from 'spec'`
      for (const { specifier, names } of namedImports(v14)) {
        expect(allowedInDocs(specifier), `'${specifier}' in "${row}"`).toBe(true);
        if (FACADE_SPECIFIERS.has(specifier)) {
          const exported = exportNames(specifier as FacadeSpecifier);

          for (const name of names) {
            checked++;
            expect(exported.has(name), `'${name}' is not exported from '${specifier}' (row: ${row})`).toBe(true);
          }
        }
      }

      // Form 2: `fn()` ... from `spec`
      const from = /from `(@keeptrack\/plugin-api[^`]*)`/u.exec(v14);

      if (from && !/import\s/u.test(v14)) {
        expect(FACADE_SPECIFIERS.has(from[1]), `'${from[1]}' is not a facade subpath (row: ${row})`).toBe(true);

        const exported = exportNames(from[1] as FacadeSpecifier);
        const before = v14.slice(0, from.index);

        for (const [, name] of before.matchAll(/`(\w+)(?:\([^`]*\))?`/gu)) {
          checked++;
          expect(exported.has(name), `'${name}' is not exported from '${from[1]}' (row: ${row})`).toBe(true);
        }
      }
    }

    expect(checked, 'the parser found too few symbols; the table format changed').toBeGreaterThanOrEqual(20);
  });
});

/** PluginApiMap ids declared anywhere in the host sources (built-in, and Pro when the submodule is present). */
const declaredPluginIds = (): { oss: Set<string>; pro: Set<string> } => {
  const oss = new Set<string>();
  const pro = new Set<string>();
  const walk = (dir: string, isPro: boolean): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);

      if (entry.isDirectory()) {
        if (!['node_modules', 'ootk', '__tests__', 'scripts'].includes(entry.name)) {
          walk(path, isPro || entry.name === 'plugins-pro');
        }
      } else if (entry.name.endsWith('.ts') && !entry.name.endsWith('.test.ts')) {
        for (const [, body] of readFileSync(path, 'utf8').matchAll(/interface PluginApiMap\s*\{([^}]*)\}/gu)) {
          for (const [, id] of body.matchAll(/^\s*(\w+)\s*:/gmu)) {
            (isPro ? pro : oss).add(id);
          }
        }
      }
    }
  };

  walk(resolve(REPO_ROOT, 'src'), false);

  return { oss, pro };
};

describe('documented plugin ids', () => {
  const { oss, pro } = declaredPluginIds();
  const hasPro = pro.size > 0;
  const known = (id: string): boolean => oss.has(id) || pro.has(id);

  it('finds the built-in ids', () => {
    expect(oss.has('SelectSatManager')).toBe(true);
  });

  it('the migration guide id list matches PluginApiMap (Pro ids only when the Pro submodule is present)', () => {
    const md = read('plugin-api-migration.md');
    const line = md.split('\n').find((l) => l.includes('Ids registered in v14 are:'))!;
    const [ossPart, proPart] = line.slice(line.indexOf('are:')).split(', and in Pro ');
    const ossIds = [...ossPart.matchAll(/`(\w+)`/gu)].map((m) => m[1]);
    const proIds = [...proPart.matchAll(/`(\w+)`/gu)].map((m) => m[1]);

    expect(ossIds.length).toBeGreaterThanOrEqual(15);
    for (const id of ossIds) {
      expect(oss.has(id), `'${id}' is documented as a v14 plugin id but is not in PluginApiMap`).toBe(true);
    }
    if (hasPro) {
      for (const id of proIds) {
        expect(pro.has(id), `'${id}' is documented as a Pro plugin id but is not in PluginApiMap`).toBe(true);
      }
    }
  });

  it.each(DOCS)('%s: ids used with requirePlugin_, optionalPlugin_, builtInPlugin and dependency lists exist', (doc) => {
    const md = read(doc);
    const ids = [
      ...md.matchAll(/(?:requirePlugin_|optionalPlugin_|builtInPlugin)\('(\w+)'\)/gu),
      ...[...md.matchAll(/(?:dependencies_|optionalDependencies_)\s*=\s*\[([^\]]*)\]/gu)].flatMap((m) => [...m[1].matchAll(/'(\w+)'/gu)]),
    ].map((m) => m[1]).filter((id) => id !== 'Id'); // 'Id' is the placeholder in plugin-api.md

    for (const id of ids) {
      expect(known(id) || !hasPro, `${doc}: '${id}' is not in PluginApiMap`).toBe(true);
      if (!hasPro) {
        // Without the Pro submodule only OSS ids can be checked; the documented ones are all OSS.
        expect(oss.has(id), `${doc}: '${id}' is not in PluginApiMap`).toBe(true);
      }
    }
  });
});

describe('docs/examples', () => {
  it('has examples, and typecheck:examples compiles them', () => {
    expect(existsSync(resolve(REPO_ROOT, 'docs', 'examples'))).toBe(true);
    expect(readFileSync(resolve(REPO_ROOT, 'tsconfig.examples.json'), 'utf8')).toContain('docs/examples/**/*.ts');
    expect(JSON.parse(readFileSync(resolve(REPO_ROOT, 'package.json'), 'utf8')).scripts['typecheck:examples']).toContain('tsconfig.examples.json');
  });
});
