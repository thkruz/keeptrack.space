import { resolve } from 'node:path';
import { exportKinds, FACADE_ENTRIES, type FacadeSpecifier } from '../lib/api-surface';
import { REPO_ROOT } from '../lib/paths';

/**
 * Contract snapshot of the public plugin API: the sorted export names, with value or type kind, of each
 * facade subpath (including the first-party `/internal`). Compare docs/plugin-api-compatibility.md.
 */
const SNAPSHOT = resolve(REPO_ROOT, 'src', 'plugin-api', '__tests__', 'api-surface.snapshot.txt');

const render = (): string =>
  (Object.keys(FACADE_ENTRIES) as FacadeSpecifier[])
    .map((specifier) => `# ${specifier}\n${exportKinds(specifier).map((e) => `${e.name} ${e.kind}`).join('\n')}\n`)
    .join('\n');

const UPDATE_HINT = [
  'The public plugin API surface changed.',
  'If that is intended, update the snapshot: `npx vitest run scripts/plugin/__tests__/public-api-contract.test.ts -u`, and review the diff.',
  'Then apply the version rule in src/plugin-api/version.ts and docs/plugin-api-compatibility.md:',
  'removing, renaming or changing an export is a MAJOR bump of PLUGIN_API_VERSION, adding one is MINOR.',
  'Record new exports in docs/plugin-api.md. An export that disappears from the facade also breaks community plugins that import it.',
].join('\n');

describe('public API contract snapshot', () => {
  it('lists every export of each facade subpath with its kind', async () => {
    try {
      await expect(render()).toMatchFileSnapshot(SNAPSHOT);
    } catch (e) {
      throw new Error(`${UPDATE_HINT}\n\n${(e as Error).message}`);
    }
  }, 120_000);

  it('has no empty subpath', () => {
    for (const specifier of Object.keys(FACADE_ENTRIES) as FacadeSpecifier[]) {
      expect(exportKinds(specifier).length, specifier).toBeGreaterThan(0);
    }
  });
});
