import { existsSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path/posix';

/**
 * The sign-in popup (dist/auth/popup-callback) must stay small: a shared Pro helper importing the plugin-api facade once pulled 9.5 MiB of app and plugin code into it.
 * Walks the runtime import graph (type-only imports are erased) from the entry in build/webpack-manager.ts and fails on any file outside the popup's own folders and the allow-list.
 */
const ENTRIES: Record<string, string> = {
  '@keeptrack/plugin-api/storage': 'src/plugin-api/storage.ts',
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


/** Files the popup may reach besides its own Pro folders (none today; add a leaf module with no imports of its own only with a reason). */
const ALLOW = new Set<string>();
const OWN_PREFIXES = ['src/plugins-pro/user-account/', 'src/plugins-pro/shared/'];

const entryMatch = /'popup-callback':\s*\['\.\/(src\/[^']+\.ts)'\]/u.exec(readFileSync('build/webpack-manager.ts', 'utf8'));
const entry = entryMatch?.[1] ?? '';

/** Returns the import chain to the first file outside the allowed set, or null. */
const firstForeignFile = (start: string): string | null => {
  const parent = new Map<string, string | null>([[start, null]]);
  const queue = [start];

  while (queue.length) {
    const file = queue.shift() as string;

    for (const spec of runtimeSpecs(readFileSync(file, 'utf8'))) {
      const r = resolve(file, spec);

      if (!r || parent.has(r)) {
        continue;
      }
      parent.set(r, file);
      if (!ALLOW.has(r) && !OWN_PREFIXES.some((p) => r.startsWith(p))) {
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

// The Pro submodule is absent from public checkouts.
const describePro = existsSync(entry) ? describe : describe.skip;

describePro('sign-in popup bundle', () => {
  it('finds the popup entry', () => {
    expect(entry).toMatch(/popup-callback\.ts$/u);
  });

  it('imports no app, plugin, plugin-api or engine module beyond the allow-list', () => {
    expect(firstForeignFile(entry)).toBeNull();
  });
});
