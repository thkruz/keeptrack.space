import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { checkPluginImports, formatViolation } from '../lib/import-policy';
import { EXTERNAL_DIR } from '../lib/paths';

/** A plugin with one banned import at the root, one in a subfolder, an allowed facade import and a relative import that escapes. */
const writePlugin = (dir: string): void => {
  mkdirSync(join(dir, 'sub'), { recursive: true });
  writeFileSync(join(dir, 'index.ts'), "import { getEl } from '@app/engine/utils/get-el';\nimport { toast } from '@keeptrack/plugin-api';\nexport const a = [getEl, toast];\n");
  writeFileSync(join(dir, 'sub', 'b.ts'), "\n\nimport { x } from '@app/engine/core/service-locator';\nimport { y } from '../../outside';\nexport const b = [x, y];\n");
};

const summary = (dir: string) =>
  checkPluginImports(dir)
    .violations.map((v) => `${v.file}:${v.line} ${v.reason} ${v.specifier}`)
    .sort((a, b) => a.localeCompare(b));

const EXPECTED = [
  'index.ts:1 not-allowed @app/engine/utils/get-el',
  'sub/b.ts:3 not-allowed @app/engine/core/service-locator',
  'sub/b.ts:4 escapes-plugin ../../outside',
];

describe('checkPluginImports', () => {
  const made: string[] = [];

  afterEach(() => {
    for (const dir of made.splice(0)) {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('runs Biome inside src/plugins-external/ and reports plugin-relative files and lines', () => {
    const dir = mkdtempSync(join(EXTERNAL_DIR, 'zz-import-policy-'));

    made.push(dir);
    writePlugin(dir);

    expect(checkPluginImports(dir).biomeError).toBeNull();
    expect(summary(dir)).toEqual(EXPECTED);
  });

  it('accepts a relative path and a folder name that looks like a CLI option', () => {
    const dir = join(EXTERNAL_DIR, '--zz-import-policy-option');

    made.push(dir);
    writePlugin(dir);

    const relativeDir = join('src', 'plugins-external', '--zz-import-policy-option');

    expect(checkPluginImports(relativeDir).biomeError).toBeNull();
    expect(summary(relativeDir)).toEqual(EXPECTED);
  });

  it('falls back to the TypeScript scan outside src/plugins-external/ with the same findings', () => {
    const dir = mkdtempSync(join(tmpdir(), 'kt-import-policy-'));

    made.push(dir);
    writePlugin(dir);

    expect(checkPluginImports(dir).biomeError).toBe('not under src/plugins-external/');
    expect(summary(dir)).toEqual(EXPECTED);
  });

  it('reports an icon of the app that is named as text, but not in a comment, a test or an own import', () => {
    const dir = mkdtempSync(join(EXTERNAL_DIR, 'zz-import-policy-'));

    made.push(dir);
    mkdirSync(join(dir, '__tests__'));
    writeFileSync(
      join(dir, 'index.ts'),
      [
        "import own from './img/icons/my-icon.png';",
        "// 'img/icons/comment.png' is not used",
        "export const a = { image: 'img/icons/flag.png', own };",
        'export const b = (id: string) => `<img id="${id}" src="/img/icons/map.png">`;',
        "export const c = 'img/help/my-plugin/menu.png';",
        '',
      ].join('\n')
    );
    writeFileSync(join(dir, '__tests__', 'a.test.ts'), "export const a = 'img/icons/flag.png';\n");

    expect(summary(dir)).toEqual(['index.ts:3 app-icon img/icons/flag.png', 'index.ts:4 app-icon img/icons/map.png']);
    expect(formatViolation(checkPluginImports(dir).violations[0])).toContain("import icon from './my-plugin-icon.png'");
  });

  /** First-party-only and unknown subpaths are rejected; the public subpaths and a facade `declare module` are not. */
  const writeSubpathPlugin = (dir: string): void => {
    mkdirSync(dir, { recursive: true });
    writeFileSync(
      join(dir, 'index.ts'),
      [
        "import { KeepTrackPlugin } from '@keeptrack/plugin-api';",
        "import { CatalogManager } from '@keeptrack/plugin-api/catalog';",
        "import { mat4 } from '@keeptrack/plugin-api/rendering';",
        "import { PluginRegistry } from '@keeptrack/plugin-api/internal';",
        "import { z } from '@keeptrack/plugin-api/unknown';",
        'export class P extends KeepTrackPlugin { readonly id = "P"; }',
        "declare module '@keeptrack/plugin-api' { interface PluginApiMap { P: P } }",
        'export const c = [CatalogManager, mat4, PluginRegistry, z];',
        '',
      ].join('\n'),
    );
  };
  const SUBPATH_EXPECTED = ['index.ts:4 not-allowed @keeptrack/plugin-api/internal', 'index.ts:5 not-allowed @keeptrack/plugin-api/unknown'];

  it('rejects @keeptrack/plugin-api/internal and unknown subpaths under src/plugins-external/ (Biome)', () => {
    const dir = mkdtempSync(join(EXTERNAL_DIR, 'zz-import-policy-'));

    made.push(dir);
    writeSubpathPlugin(dir);

    expect(checkPluginImports(dir).biomeError).toBeNull();
    expect(summary(dir)).toEqual(SUBPATH_EXPECTED);
  });

  it('rejects @keeptrack/plugin-api/internal and unknown subpaths in the TypeScript scan', () => {
    const dir = mkdtempSync(join(tmpdir(), 'kt-import-policy-'));

    made.push(dir);
    writeSubpathPlugin(dir);

    expect(summary(dir)).toEqual(SUBPATH_EXPECTED);
  });
});

describe('host globals in community plugin code', () => {
  const planted = [
    'window.keepTrack',
    'globalThis.keepTrack',
    'self.keepTrack',
    'top.keepTrack',
    "window['keepTrack']",
    '(window as any).keepTrack',
    'window.settingsManager',
    "globalThis['settingsManager']",
    '(globalThis as unknown as { settingsManager: object }).settingsManager',
    'window?.keepTrack',
  ];

  it.each(planted)('reports %s', (expr) => {
    const dir = mkdtempSync(join(tmpdir(), 'kt-global-'));

    try {
      writeFileSync(join(dir, 'index.ts'), `import { toast } from '@keeptrack/plugin-api';\nexport const a = [toast, ${expr}];\n`);
      const result = checkPluginImports(dir);

      expect(result.violations.map((v) => v.reason)).toContain('app-global');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('ignores comments and unrelated names', () => {
    const dir = mkdtempSync(join(tmpdir(), 'kt-global-'));

    try {
      writeFileSync(join(dir, 'index.ts'), "// window.keepTrack in a comment\nexport const a = { keepTrack: 1, windowSize: 2 };\n");

      expect(checkPluginImports(dir).violations).toEqual([]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('the /testing kit is importable from test files only', () => {
  const made: string[] = [];

  afterEach(() => {
    for (const dir of made.splice(0)) {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  const plant = (dir: string): void => {
    mkdirSync(join(dir, '__tests__'), { recursive: true });
    writeFileSync(join(dir, 'index.ts'), "import { setTestSettings } from '@keeptrack/plugin-api/testing';\nexport const a = setTestSettings;\n");
    writeFileSync(join(dir, '__tests__', 'a.test.ts'), "import { setTestSettings } from '@keeptrack/plugin-api/testing';\nexport const a = setTestSettings;\n");
    writeFileSync(join(dir, 'b.test.ts'), "import { emitHostEventForTest } from '@keeptrack/plugin-api/testing';\nexport const b = emitHostEventForTest;\n");
  };

  it('flags a source file that imports it and accepts a __tests__ file and a .test file (Biome rule)', () => {
    const dir = mkdtempSync(join(EXTERNAL_DIR, 'zz-testing-kit-'));

    made.push(dir);
    plant(dir);

    expect(checkPluginImports(dir).biomeError).toBeNull();
    expect(summary(dir)).toEqual(['index.ts:1 not-allowed @keeptrack/plugin-api/testing']);
  });

  it('applies the same rule in the TypeScript scan outside src/plugins-external', () => {
    const dir = mkdtempSync(join(tmpdir(), 'zz-testing-kit-'));

    made.push(dir);
    plant(dir);

    expect(summary(dir)).toEqual(['index.ts:1 not-allowed @keeptrack/plugin-api/testing']);
  });
});
