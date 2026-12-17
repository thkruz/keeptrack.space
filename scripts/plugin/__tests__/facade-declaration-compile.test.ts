import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { classifyDeclarations, compileAgainstDeclarations, DECLARATIONS_DIR, emitFacadeDeclarations, type EmitResult } from '../lib/api-declarations';
import { REPO_ROOT } from '../lib/paths';

/**
 * Facade-only compile. Declaration files are emitted for the public entry and its supported subpaths, then the
 * example plugin (docs/examples/plugin-api-tour) is compiled against ONLY those declarations: the sole KeepTrack
 * modules that resolve are the facade specifiers and `ootk`. See docs/examples/plugin-api-tour/tsconfig.facade.json.
 *
 * The declaration closure (every declaration the facade types import) is snapshotted. Each app-internal file in it
 * is a type the facade hands to plugin authors from outside `src/plugin-api`; a new one fails this test.
 */
const EXAMPLE_TSCONFIG = resolve(REPO_ROOT, 'docs', 'examples', 'plugin-api-tour', 'tsconfig.facade.json');
const CLOSURE_SNAPSHOT = resolve(REPO_ROOT, 'scripts', 'plugin', '__tests__', 'api-declaration-closure.snapshot.txt');
const PLANT_DIR = resolve(REPO_ROOT, 'build', 'plant');

const closureText = (emit: EmitResult): string => {
  const c = classifyDeclarations(emit.files);

  return [
    `# facade declarations: ${c.facade.length}`,
    `# ootk declarations: ${c.ootk.length}`,
    `# app-internal declarations reached by facade types (private plugin folder excluded): ${c.appInternal.filter((f) => !f.startsWith('src/plugins-pro/')).length}`,
    'Each line below is a type from outside src/plugin-api that a public type depends on. Do not add to this list;',
    'narrow the facade type instead. Regenerate with `npx vitest run scripts/plugin/__tests__/facade-declaration-compile.test.ts -u`.',
    ...c.appInternal.filter((f) => !f.startsWith('src/plugins-pro/')),
    '',
  ].join('\n');
};

describe('facade-only compile of the example plugin', () => {
  let emit: EmitResult;

  beforeAll(() => {
    emit = emitFacadeDeclarations();
  }, 170_000);

  afterEach(() => {
    rmSync(PLANT_DIR, { recursive: true, force: true });
  });

  it('emits a declaration for every supported entry without diagnostics', () => {
    expect(emit.diagnostics).toEqual([]);
    for (const name of ['index', 'analysis', 'catalog', 'rendering', 'storage', 'worker', 'testing']) {
      expect(emit.files, name).toContain(`src/plugin-api/${name}.d.ts`);
    }
    // /internal is first-party only: no supported entry may import it directly (an app file deeper in the closure may).
    for (const f of emit.files.filter((n) => n.startsWith('src/plugin-api/') && n !== 'src/plugin-api/internal.d.ts')) {
      expect(readFileSync(join(DECLARATIONS_DIR, f), 'utf8'), f).not.toMatch(/from '\.\/internal'/u);
    }
  });

  it('compiles the example (source and test) against the emitted declarations only', () => {
    const result = compileAgainstDeclarations(EXAMPLE_TSCONFIG);

    expect(result.errors).toEqual([]);
  }, 120_000);

  it('fails when the example imports an app-internal path', () => {
    mkdirSync(PLANT_DIR, { recursive: true });
    const plant = join(PLANT_DIR, 'plant-import.ts');

    writeFileSync(plant, "import { Engine } from '@app/engine/engine';\nexport const e: typeof Engine = Engine;\n");
    const result = compileAgainstDeclarations(EXAMPLE_TSCONFIG, [plant]);

    expect(result.ok).toBe(false);
    expect(result.errors.join('\n')).toMatch(/TS2307.*@app\/engine\/engine/u);
  }, 120_000);

  it('records the declaration closure and fails when a public export drags in a new app-internal type', async () => {
    await expect(closureText(emit)).toMatchFileSnapshot(CLOSURE_SNAPSHOT);

    mkdirSync(PLANT_DIR, { recursive: true });
    writeFileSync(join(PLANT_DIR, 'leaked-app-class.ts'), 'export class PlantedAppClass { secret = 1; }\n');
    const entry = join(PLANT_DIR, 'planted-public-export.ts');

    writeFileSync(entry, "import type { PlantedAppClass } from './leaked-app-class';\nexport declare const planted: PlantedAppClass;\n");
    const planted = emitFacadeDeclarations(`${DECLARATIONS_DIR}-plant`, [entry]);

    rmSync(`${DECLARATIONS_DIR}-plant`, { recursive: true, force: true });
    expect(closureText(planted)).not.toEqual(closureText(emit));
    expect(classifyDeclarations(planted.files).appInternal.some((f) => f.endsWith('leaked-app-class.d.ts'))).toBe(true);
  }, 170_000);
});
