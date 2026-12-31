import { existsSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path/posix';

/**
 * `@keeptrack/plugin-api/worker` must be safe to import inside a Web Worker: no DOM, no `window`/`document` at module
 * load, no ServiceLocator, no app singletons, no plugin classes. This test (node environment, no DOM globals)
 *  1. imports the subpath and checks the exports exist,
 *  2. walks the runtime import graph and requires it to stay inside an explicit list of pure modules,
 *  3. scans every reached module for DOM and singleton tokens.
 * `checkWorkerGraph` takes a file reader so the probes at the bottom can plant a violation in a virtual graph.
 */
const ENTRY = 'src/plugin-api/worker.ts';

/** The only app modules the worker subpath may reach. Adding one is a review decision: it must be pure. */
const ALLOWED_MODULES = new Set([
  'src/plugin-api/worker.ts',
  'src/app/analysis/best-pass-calculator.ts',
  'src/app/sensors/pass-edge.ts',
  'src/app/sensors/pass-skip.ts',
  'src/engine/conjunction/conjunction-tca.ts',
  'src/engine/math/sun-teme.ts',
  'src/engine/math/tca-search.ts',
  'src/engine/rendering/shaders/wgs84-ellipsoid.ts',
  'src/engine/sensors/DetailedSensor.ts',
  'src/engine/sensors/catalog-site-time-zones.ts',
  'src/engine/sensors/sector-face.ts',
  'src/engine/threads/sgp4-wasm-backend-messages.ts',
  'src/engine/utils/constants.ts',
  'src/engine/utils/transforms.ts',
  'src/webworker/shared/pass-worker-helpers.ts',
  'src/webworker/shared/sgp4-wasm-backend-handler.ts',
  'src/plugin-api/sun-position.ts',
]);

/** Tokens that mean DOM access or an app singleton. Matched on code with comments and strings blanked. */
const FORBIDDEN_TOKENS = [
  /\bdocument\b/u,
  /\bwindow\b/u,
  /\bnavigator\b/u,
  /\blocalStorage\b/u,
  /\bHTMLElement\b/u,
  /\bServiceLocator\b/u,
  /\bkeepTrackApi\b/u,
  /\bsettingsManager\b/u,
  /\bgetEl\b/u,
  /\bEventBus\b/u,
  /\bKeepTrackPlugin\b/u,
];

/** ootk (`ootk`, `@ootk/`) is the astrodynamics package every worker already bundles; it is a package boundary, not walked here. */
const isOotk = (spec: string) => spec === 'ootk' || spec.startsWith('@ootk/');
const ALIASES: Array<[string, string]> = [
  ['@app/', 'src/'],
  ['@plugins-pro/', 'src/plugins-pro/'],
  ['@engine/', 'src/engine/'],
];

const strip = (t: string) => t.replace(/\/\*[\s\S]*?\*\//gu, '').replace(/\/\/.*$/gmu, '');
const blankStrings = (t: string) => t.replace(/'(?:[^'\\\n]|\\.)*'|"(?:[^"\\\n]|\\.)*"|`(?:[^`\\]|\\[\s\S])*`/gu, "''");

/** Runtime specifiers: skips `import type`, `export type` and lists whose names are all inline `type X`. */
const runtimeSpecs = (source: string): string[] => {
  const out: string[] = [];
  const re = /(?:^|;|\n)\s*(?:import|export)\s+(type\s+)?([^'";]*?)\s*from\s*'([^']+)'|(?:^|\n)\s*import\s+'([^']+)'|\bimport\(\s*'([^']+)'\s*\)/gu;

  for (const m of strip(source).matchAll(re)) {
    if (m[1]) {
      continue;
    }
    if (m[3] && m[2].includes('{')) {
      const names = m[2]
        .replace(/^[^{]*\{|\}[^}]*$/gu, '')
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);

      if (names.length > 0 && !/^[^{]*\S[^{]*\{/u.test(m[2]) && names.every((n) => n.startsWith('type '))) {
        continue;
      }
    }
    out.push((m[3] ?? m[4] ?? m[5]) as string);
  }

  return out;
};

type Reader = (file: string) => string | null;

const fsReader: Reader = (file) => (existsSync(file) && statSync(file).isFile() ? readFileSync(file, 'utf8') : null);

const resolveSpec = (from: string, spec: string, read: Reader): string | null => {
  let base: string | null = null;

  if (spec.startsWith('.')) {
    base = path.join(path.dirname(from), spec);
  } else {
    for (const [alias, dir] of ALIASES) {
      if (spec.startsWith(alias)) {
        base = dir + spec.slice(alias.length);
        break;
      }
    }
  }
  if (!base) {
    return null;
  }

  return [base, `${base}.ts`, `${base}/index.ts`].find((c) => read(c) !== null) ?? null;
};

/** Returns every violation found while walking the runtime graph from the entry. Empty means worker-safe. */
export const checkWorkerGraph = (entry: string, read: Reader, allowed: ReadonlySet<string>): string[] => {
  const problems: string[] = [];
  const seen = new Set<string>([entry]);
  const queue = [entry];

  while (queue.length) {
    const file = queue.shift() as string;
    const source = read(file) as string;

    if (!allowed.has(file)) {
      problems.push(`${file}: not in the list of pure modules`);
    }
    const code = blankStrings(strip(source));

    for (const token of FORBIDDEN_TOKENS) {
      if (token.test(code)) {
        problems.push(`${file}: uses ${token.source}`);
      }
    }
    for (const spec of runtimeSpecs(source)) {
      if (isOotk(spec)) {
        continue;
      }
      // Other bare specifiers are npm packages.
      if (!spec.startsWith('.') && !ALIASES.some(([a]) => spec.startsWith(a))) {
        problems.push(`${file}: imports package '${spec}'`);
        continue;
      }
      const resolved = resolveSpec(file, spec, read);

      if (!resolved) {
        problems.push(`${file}: cannot resolve '${spec}'`);
        continue;
      }
      if (!seen.has(resolved)) {
        seen.add(resolved);
        queue.push(resolved);
      }
    }
  }

  return problems;
};

describe('@keeptrack/plugin-api/worker', () => {
  it('runs without DOM globals', () => {
    expect(typeof document).toBe('undefined');
    expect(typeof window).toBe('undefined');
  });

  // The first import of the subpath loads the whole in-tree ootk barrel (about 3 to 5 s alone, more under load).
  // That one-time module load is not what the test asserts, so it runs in a hook and the test measures only the checks.
  let api: typeof import('@keeptrack/plugin-api/worker');

  beforeAll(async () => {
    api = await import('@keeptrack/plugin-api/worker');
  }, 120_000);

  it('imports in a node environment and exports the worker-side helpers', () => {
    for (const name of [
      'jday',
      'DetailedSensor',
      'DEFAULT_MAX_RESULTS',
      'findPassesForSat',
      'workerGetRae',
      'workerCheckIsInViewMasked',
      'findTca',
      'findApproachMinima',
      'isSgp4WasmBackendMsg',
      'handleSgp4WasmBackendMsg',
    ]) {
      expect(api, name).toHaveProperty(name);
    }
    expect(api.jday(2024, 1, 1, 0, 0, 0)).toBeCloseTo(2460310.5, 5);
  });

  it('reaches only pure modules and no DOM or singleton token', () => {
    expect(checkWorkerGraph(ENTRY, fsReader, ALLOWED_MODULES)).toEqual([]);
  });

  it('every allowed module is still reached (the list only shrinks with the graph)', () => {
    const reached = new Set<string>();

    const collect = (file: string): void => {
      if (reached.has(file)) {
        return;
      }
      reached.add(file);
      for (const spec of runtimeSpecs(fsReader(file) as string)) {
        const r = isOotk(spec) ? null : resolveSpec(file, spec, fsReader);

        if (r) {
          collect(r);
        }
      }
    };

    collect(ENTRY);
    expect([...ALLOWED_MODULES].filter((f) => !reached.has(f))).toEqual([]);
  });

  describe('planted violations (virtual graph)', () => {
    const graph =
      (files: Record<string, string>): Reader =>
      (f) =>
        files[f] ?? null;
    const allowed = new Set(['src/plugin-api/worker.ts', 'src/engine/pure.ts']);
    const base = { 'src/plugin-api/worker.ts': "export { f } from '../engine/pure';", 'src/engine/pure.ts': 'export const f = () => 1;' };

    it('passes without the plant', () => {
      expect(checkWorkerGraph('src/plugin-api/worker.ts', graph(base), allowed)).toEqual([]);
    });

    it('fails on an export from a DOM module', () => {
      const files = {
        ...base,
        'src/plugin-api/worker.ts': `${base['src/plugin-api/worker.ts']}\nexport { g } from '../app/ui/dom';`,
        'src/app/ui/dom.ts': 'export const g = () => document.body;',
      };
      const problems = checkWorkerGraph('src/plugin-api/worker.ts', graph(files), allowed);

      expect(problems.join('\n')).toContain('src/app/ui/dom.ts: not in the list of pure modules');
      expect(problems.join('\n')).toContain('uses');
    });

    it('fails on a ServiceLocator or window use inside an allowed module', () => {
      const files = { ...base, 'src/engine/pure.ts': "import { ServiceLocator } from '@app/engine/core/service-locator';\nexport const f = () => window.innerWidth;" };
      const problems = checkWorkerGraph('src/plugin-api/worker.ts', graph(files), allowed);

      expect(problems.join('\n')).toContain('window');
      expect(problems.join('\n')).toContain('ServiceLocator');
    });

    it('fails on an npm package import and ignores type-only imports', () => {
      const files = { ...base, 'src/engine/pure.ts': "import _ from 'lodash';\nimport type { X } from '@app/app/ui/x';\nexport const f = () => _;" };
      const problems = checkWorkerGraph('src/plugin-api/worker.ts', graph(files), allowed);

      expect(problems).toEqual(["src/engine/pure.ts: imports package 'lodash'"]);
    });
  });
});
