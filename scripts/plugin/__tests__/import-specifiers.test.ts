import { mkdirSync, mkdtempSync, readFileSync, rmdirSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { checkPluginImports } from '../lib/import-policy';
import { REPO_ROOT } from '../lib/paths';

/**
 * The full allow and deny matrix of the community import policy, through both enforcement paths (the Biome
 * rule in plugins-external and the TypeScript scan). import-policy.test.ts covers the reporting (lines, relative
 * escapes, `declare module`); this file pins which specifiers pass.
 */
const ALLOWED = [
  '@keeptrack/plugin-api',
  '@keeptrack/plugin-api/analysis',
  '@keeptrack/plugin-api/catalog',
  '@keeptrack/plugin-api/rendering',
  '@keeptrack/plugin-api/storage',
  '@keeptrack/plugin-api/worker',
  'ootk',
  'vitest',
];
const DENIED = [
  '@keeptrack/plugin-api/testing', // test files only: index.ts here is a source file
  '@keeptrack/plugin-api/internal',
  '@keeptrack/plugin-api/other',
  '@keeptrack/plugin-api-evil',
  '@app/engine/utils/get-el',
  '@engine/core/service-locator',
  '@ootk/src/main',
  '@public/data',
  '@test/setup',
  'lodash',
  'node:fs',
  'react',
];

// Outside src/ so a parallel whole-tree compile (the scaffold test) never sees these files appear and vanish.
const BIOME_DIR = resolve(REPO_ROOT, 'plugins-external');

const made: string[] = [];

afterEach(() => {
  for (const dir of made.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

afterAll(() => {
  try {
    rmdirSync(BIOME_DIR); // only when empty
  } catch {
    // not empty or already gone
  }
});

const violationsFor = (specifiers: string[], where: string): string[] => {
  mkdirSync(where, { recursive: true });
  const dir = mkdtempSync(join(where, 'zz-specifiers-'));

  made.push(dir);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'index.ts'), `${specifiers.map((s, i) => `import * as m${i} from '${s}';`).join('\n')}\nexport {};\n`);
  writeFileSync(join(dir, 'relative.ts'), "import { a } from './other';\nexport { a };\n");

  const result = checkPluginImports(dir);

  return result.violations.map((v) => v.specifier).sort((a, b) => a.localeCompare(b));
};

describe('community import specifiers', () => {
  it('Biome rule (inside plugins-external): allows the facade, its five public subpaths, ootk and vitest', () => {
    expect(violationsFor(ALLOWED, BIOME_DIR)).toEqual([]);
  });

  it('Biome rule (inside plugins-external): rejects internal, aliases and npm packages', () => {
    expect(violationsFor(DENIED, BIOME_DIR)).toEqual([...DENIED].sort((a, b) => a.localeCompare(b)));
  });

  it('TypeScript scan (outside plugins-external): same allow list', () => {
    expect(violationsFor(ALLOWED, resolve(REPO_ROOT, 'node_modules', '.cache'))).toEqual([]);
  });

  it('TypeScript scan (outside plugins-external): same deny list', () => {
    expect(violationsFor(DENIED, resolve(REPO_ROOT, 'node_modules', '.cache'))).toEqual([...DENIED].sort((a, b) => a.localeCompare(b)));
  });
});

describe('typed plugin dependencies, null half', () => {
  // test/type-tests/plugin-api/typed-dependencies.ts cannot assert `| null` (the compile config has strictNullChecks
  // off), so the declared return types are pinned here.
  const source = readFileSync(resolve(REPO_ROOT, 'src', 'engine', 'plugins', 'base-plugin.ts'), 'utf8');

  it('requirePlugin_ returns the plugin API and optionalPlugin_ returns it or null, both keyed by PluginId', () => {
    expect(source).toMatch(/protected requirePlugin_<K extends PluginId>\(id: K\): PluginApiMap\[K\] \{/u);
    expect(source).toMatch(/protected optionalPlugin_<K extends PluginId>\(id: K\): PluginApiMap\[K\] \| null \{/u);
  });
});
