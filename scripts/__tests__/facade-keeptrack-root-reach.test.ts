import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path/posix';

/**
 * No plugin API entry may load the KeepTrack root module (src/keeptrack.ts) at runtime. The root wires every manager
 * and plugin together; a facade that loads it, even indirectly, makes every plugin load the whole app and closes an
 * import cycle through the composition root (plugin -> facade -> root -> plugin, which broke class definitions that
 * extend facade classes). Type-only imports are erased and do not count. Walks the runtime import graph from each
 * src/plugin-api entry and prints the chain when the root is reached.
 */
const ROOT = 'src/keeptrack.ts';
const ALIASES: Array<[string, string]> = [
  ['@keeptrack/plugin-api/', 'src/plugin-api/'],
  ['@keeptrack/plugin-api', 'src/plugin-api/index'],
  ['@app/', 'src/'],
  ['@ootk/', 'src/engine/ootk/'],
  ['ootk', 'src/engine/ootk/src/main'],
  ['@engine/', 'src/engine/'],
];

type Exists = (f: string) => boolean;
const onDisk: Exists = (c) => existsSync(c) && statSync(c).isFile();

const resolve = (from: string, spec: string, exists: Exists): string | null => {
  let base: string | null = null;

  if (spec.startsWith('.')) {
    base = path.join(path.dirname(from), spec);
  } else {
    for (const [alias, dir] of ALIASES) {
      if (spec === alias || (alias.endsWith('/') && spec.startsWith(alias))) {
        base = dir + spec.slice(alias.length);
        break;
      }
    }
  }
  if (!base) {
    return null;
  }

  return [base, `${base}.ts`, `${base}/index.ts`].find(exists) ?? null;
};

const strip = (t: string) => t.replace(/\/\*[\s\S]*?\*\//gu, '').replace(/\/\/.*$/gmu, '');

/** Runtime specifiers: skips `import type`, `export type` and brace lists whose names are all inline `type X`. */
const specs = (source: string): string[] => {
  const out: string[] = [];
  const re = /(?:^|;|\n)\s*(?:import|export)\s+(type\s+)?([^'";]*?)\s*from\s*'([^']+)'|(?:^|\n)\s*import\s+'([^']+)'|import\(\s*'([^']+)'\s*\)/gu;

  for (const m of strip(source).matchAll(re)) {
    if (m[1]) {
      continue;
    }
    if (m[3] && m[2].includes('{') && !/^[^{]*\S[^{]*\{/u.test(m[2])) {
      const names = m[2]
        .replace(/^[^{]*\{|\}[^}]*$/gu, '')
        .split(',')
        .map((n) => n.trim())
        .filter(Boolean);

      if (names.length > 0 && names.every((n) => n.startsWith('type '))) {
        continue;
      }
    }
    out.push((m[3] ?? m[4] ?? m[5]) as string);
  }

  return out;
};

/** The chain from `entry` to `target` (a file, or a predicate on files), or null when no such file is reachable. */
export const chainTo = (entry: string, target: string | ((file: string) => boolean), read: (f: string) => string = (f) => readFileSync(f, 'utf8'), exists: Exists = onDisk): string | null => {
  const parent = new Map<string, string | null>([[entry, null]]);
  const queue = [entry];
  const isTarget = typeof target === 'string' ? (f: string) => f === target : target;

  while (queue.length) {
    const file = queue.shift() as string;

    if (isTarget(file)) {
      const chain: string[] = [];

      for (let c: string | null = file; c; c = parent.get(c) ?? null) {
        chain.unshift(c);
      }

      return chain.join(' -> ');
    }
    for (const spec of specs(read(file))) {
      const r = resolve(file, spec, exists);

      if (r && !parent.has(r)) {
        parent.set(r, file);
        queue.push(r);
      }
    }
  }

  return null;
};

const entries = readdirSync('src/plugin-api')
  .filter((f) => f.endsWith('.ts') && !f.endsWith('.test.ts'))
  .map((f) => `src/plugin-api/${f}`);

describe('plugin API entries do not reach the KeepTrack root', () => {
  it('finds the facade entries', () => {
    expect(entries).toContain('src/plugin-api/index.ts');
    expect(entries).toContain('src/plugin-api/internal.ts');
  });

  it('detects a planted runtime path to the root and ignores type-only imports', () => {
    const files: Record<string, string> = {
      'src/plugin-api/index.ts': "import { a } from '@app/app/a';\nimport type { B } from '@app/app/b';\nexport { type C } from '../app/c';",
      'src/app/a.ts': "import { KeepTrack } from '../keeptrack';",
      'src/app/b.ts': "import { KeepTrack } from '../keeptrack';",
      'src/app/c.ts': "import { KeepTrack } from '../keeptrack';",
      'src/keeptrack.ts': '',
    };
    const read = (f: string) => files[f] ?? '';
    const exists = (f: string) => f in files;

    expect(chainTo('src/plugin-api/index.ts', ROOT, read, exists)).toBe('src/plugin-api/index.ts -> src/app/a.ts -> src/keeptrack.ts');
    files['src/plugin-api/index.ts'] = "import type { B } from '@app/app/b';\nexport { type C } from '../app/c';";
    expect(chainTo('src/plugin-api/index.ts', ROOT, read, exists)).toBeNull();
  });

  it.each(entries)('%s', (entry) => {
    expect(chainTo(entry, ROOT)).toBeNull();
  });
});

/**
 * No plugin API entry may load a plugin implementation at runtime either (host-never-imports-plugins): plugins are
 * wired in only by the composition roots, through registries the host owns. The plugin descriptor and configuration
 * type modules are shared contracts, not implementations.
 */
const PLUGIN_CONTRACTS = new Set(['src/plugins/plugin-descriptor.ts', 'src/plugins/keeptrack-plugins-configuration.ts']);

export const isPluginImplementation = (file: string): boolean =>
  /^src\/plugins(?:-pro|-external)?\//u.test(file) && !PLUGIN_CONTRACTS.has(file);

describe('plugin API entries do not reach any plugin implementation', () => {
  it('detects a planted runtime path to a plugin and ignores type-only imports and the descriptor contract', () => {
    const files: Record<string, string> = {
      'src/plugin-api/index.ts': "import { a } from '@app/app/a';\nimport type { W } from '@app/plugins/watchlist/watchlist';",
      'src/app/a.ts': "import { WatchlistPlugin } from '../plugins/watchlist/watchlist';",
      'src/plugins/watchlist/watchlist.ts': '',
      'src/plugins/plugin-descriptor.ts': '',
    };
    const read = (f: string) => files[f] ?? '';
    const exists = (f: string) => f in files;

    expect(chainTo('src/plugin-api/index.ts', isPluginImplementation, read, exists)).toBe(
      'src/plugin-api/index.ts -> src/app/a.ts -> src/plugins/watchlist/watchlist.ts',
    );
    files['src/app/a.ts'] = "import { PluginDescriptor } from '../plugins/plugin-descriptor';";
    expect(chainTo('src/plugin-api/index.ts', isPluginImplementation, read, exists)).toBeNull();
  });

  it.each(entries)('%s', (entry) => {
    expect(chainTo(entry, isPluginImplementation)).toBeNull();
  });
});
