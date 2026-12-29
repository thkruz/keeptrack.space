import { resolve } from 'node:path';
import ts from 'typescript-api';
import { collectSignatureLines, normalizePaths, renderSignatureFile } from '../lib/api-signatures';
import { REPO_ROOT } from '../lib/paths';

/**
 * Signature snapshot of the public plugin API: every export of the main entry and each supported subpath with its
 * full type, and every public member of exported classes and object types. `public-api-contract.test.ts` records only
 * names and kinds; this file catches a changed parameter, an added required parameter or a narrowed type as well.
 */
const SNAPSHOT = resolve(REPO_ROOT, 'src', 'plugin-api', '__tests__', 'api-signatures.snapshot.txt');

const UPDATE_HINT = [
  'The signatures of the public plugin API changed.',
  'Regenerate the signature file: `npx vitest run scripts/plugin/__tests__/public-api-signatures.test.ts -u`, then review the diff.',
  'Version rule (src/plugin-api/version.ts, docs/plugin-api-compatibility.md):',
  '  removing, renaming or changing a signature is a MAJOR bump of PLUGIN_API_VERSION and needs a row in docs/plugin-api-migration.md;',
  '  adding an export, or an optional parameter or field, is a MINOR bump.',
  'Commit the regenerated file with the change.',
].join('\n');

const fixtureLines = (source: string): Map<string, string> => {
  const files: Record<string, string> = { '/fx/index.ts': source };
  const options: ts.CompilerOptions = { strict: true, noEmit: true, target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler };
  const host = ts.createCompilerHost(options);
  const original = host.getSourceFile.bind(host);

  host.getSourceFile = (name, lang) => (name in files ? ts.createSourceFile(name, files[name], lang) : original(name, lang));
  host.fileExists = (name) => name in files || ts.sys.fileExists(name);
  host.readFile = (name) => files[name] ?? ts.sys.readFile(name);

  return collectSignatureLines(ts.createProgram({ rootNames: ['/fx/index.ts'], options, host }), [['fx', '/fx/index.ts']]);
};

describe('public API signature snapshot', () => {
  it('matches the committed signature file', async () => {
    try {
      await expect(renderSignatureFile()).toMatchFileSnapshot(SNAPSHOT);
    } catch (e) {
      throw new Error(`${UPDATE_HINT}\n\n${(e as Error).message}`);
    }
  }, 120_000);

  it('holds no machine-specific path', () => {
    expect(renderSignatureFile()).not.toMatch(/(?<![A-Za-z])[A-Za-z]:[\\/](?![\\/])|\/Users\/|\/home\//u);
  }, 120_000);

  it('normalizes absolute import paths to repo-relative ones', () => {
    expect(normalizePaths('import("D:/Repo/src/a/b").X', 'd:/repo')).toBe('import("src/a/b").X');
  });

  describe('a planted change shows up as a different line', { timeout: 120_000 }, () => {
    const base = 'export declare function f(a: number): string;\nexport declare function g(): void;\n';

    it('removing an export', () => {
      expect([...fixtureLines(base.replace('export declare function g(): void;\n', '')).keys()]).not.toEqual([...fixtureLines(base).keys()]);
    });

    it('changing a parameter type', () => {
      expect(fixtureLines(base.replace('a: number', 'a: string')).get('fx f')).not.toBe(fixtureLines(base).get('fx f'));
    });

    it('adding an optional parameter', () => {
      expect(fixtureLines(base.replace('a: number', 'a: number, b?: boolean')).get('fx f')).not.toBe(fixtureLines(base).get('fx f'));
    });
  });
});
