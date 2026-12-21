import { existsSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path/posix';

/**
 * Web worker bundles must not pull the plugin API facade or its subpaths (tipAndCueWorker grew to 6.2 MB; analysis re-exports grew proximityOpsWorker 277 KB to 437 KB). Walks the
 * runtime import graph (type-only imports are erased) from each worker entry in build/webpack-manager.ts.
 */
const ENTRIES: Record<string, string> = {
  '@keeptrack/plugin-api': 'src/plugin-api/index.ts',
  '@keeptrack/plugin-api/storage': 'src/plugin-api/storage.ts',
  '@keeptrack/plugin-api/catalog': 'src/plugin-api/catalog.ts',
  '@keeptrack/plugin-api/analysis': 'src/plugin-api/analysis.ts',
  '@keeptrack/plugin-api/worker': 'src/plugin-api/worker.ts',
  ootk: 'src/engine/ootk/src/main.ts',
};
const ALIASES: Array<[string, string]> = [
  ['@app/', 'src/'],
  ['@ootk/', 'src/engine/ootk/'],
  ['@plugins-pro/', 'src/plugins-pro/'],
  ['@engine/', 'src/engine/'],
];

const resolve = (from: string, spec: string): string | null => {
  if (ENTRIES[spec]) {
    return ENTRIES[spec];
  }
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

  return [base, `${base}.ts`, `${base}/index.ts`].find((c) => existsSync(c) && statSync(c).isFile()) ?? null;
};

const strip = (t: string) => t.replace(/\/\*[\s\S]*?\*\//gu, '').replace(/\/\/.*$/gmu, '');

/** Runtime specifiers: skips `import type`, `export type` and lists whose names are all inline `type X`. */
const runtimeSpecs = (source: string): string[] => {
  const out: string[] = [];
  const re = /(?:^|;|\n)\s*(?:import|export)\s+(type\s+)?([^'";]*?)\s*from\s*'([^']+)'|(?:^|\n)\s*import\s+'([^']+)'/gu;

  for (const m of strip(source).matchAll(re)) {
    if (m[1]) {
      continue;
    }
    if (m[3]) {
      const names = m[2].replace(/^[^{]*\{|\}[^}]*$/gu, '').split(',').map((s) => s.trim()).filter(Boolean);

      if (m[2].includes('{') && names.length > 0 && !/^[^{]*\S[^{]*\{/u.test(m[2]) && names.every((n) => n.startsWith('type '))) {
        continue;
      }
    }
    out.push((m[3] ?? m[4]) as string);
  }

  return out;
};

const reachesFacade = (entry: string): string | null => {
  const parent = new Map<string, string | null>([[entry, null]]);
  const queue = [entry];

  while (queue.length) {
    const file = queue.shift() as string;

    for (const spec of runtimeSpecs(readFileSync(file, 'utf8'))) {
      const r = resolve(file, spec);

      if (!r || parent.has(r)) {
        continue;
      }
      parent.set(r, file);
      // The worker subpath is the one facade entry made for workers; its own graph is pinned by src/plugin-api/__tests__/worker-subpath.test.ts.
      if (r === 'src/plugin-api/worker.ts') {
        continue;
      }
      if (r.startsWith('src/plugin-api/')) {
        const chain: string[] = [];

        for (let c: string | null = r; c; c = parent.get(c) ?? null) {
          chain.unshift(c);
        }

        return chain.join(' -> ');
      }
      queue.push(r);
    }
  }

  return null;
};

const workerEntries = [...readFileSync('build/webpack-manager.ts', 'utf8').matchAll(/'\.\/(src\/[^']*[wW]orker[^']*\.ts)'/gu)]
  .map((m) => m[1])
  .filter((f) => existsSync(f));

describe('web worker bundles do not reach src/plugin-api', () => {
  it('finds the worker entries', () => {
    expect(workerEntries.length).toBeGreaterThanOrEqual(10);
  });

  it.each(workerEntries)('%s', (entry) => {
    expect(reachesFacade(entry)).toBeNull();
  });
});
