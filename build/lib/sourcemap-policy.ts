import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';

/** Set to '1' on a production build to keep source maps for error reporting. They are written outside the deployed directory. */
export const KEEP_SOURCEMAPS_VAR = 'KEEPTRACK_SOURCEMAPS';
/** Where opted-in maps go. It is a sibling of the build directory, git-ignored, and never deployed. */
export const SOURCEMAP_DIR = 'dist-maps';

/* A real reference is a trailing comment. A string literal inside a bundled library (for example css-loader) is not one, so only the file tail is checked. */
const MAP_REFERENCE = /(?:\/\/|\/\*)[#@]\s*sourceMappingURL=/u;
const TAIL_BYTES = 2048;
const SCANNED_EXTENSIONS = /\.(?:m?js|cjs|css|html)$/u;

/**
 * True when a production build should keep its source maps (outside the build directory):
 * opted in with KEEPTRACK_SOURCEMAPS=1, or the upload token is present (the host build,
 * which uploads them). KEEPTRACK_SOURCEMAPS=0 forces them off.
 */
export function shouldKeepSourceMaps(env: NodeJS.ProcessEnv = process.env): boolean {
  if (env[KEEP_SOURCEMAPS_VAR] === '0') {
    return false;
  }

  return env[KEEP_SOURCEMAPS_VAR] === '1' || Boolean(env['KEEPTRACK_SOURCEMAP_TOKEN']);
}

function* walkFiles_(dir: string): Generator<string> {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);

    if (statSync(full).isDirectory()) {
      yield* walkFiles_(full);
    } else {
      yield full;
    }
  }
}

/**
 * Moves every `.map` file from the build directory into `mapsDir`, keeping
 * relative paths, and returns how many moved. The map files hold the original
 * sources, so they must not stay in a directory that is deployed.
 */
export function relocateSourceMaps(buildDir: string, mapsDir: string): number {
  if (!existsSync(buildDir)) {
    return 0;
  }
  rmSync(mapsDir, { recursive: true, force: true });
  let moved = 0;

  for (const file of [...walkFiles_(buildDir)].filter((f) => f.endsWith('.map'))) {
    const target = join(mapsDir, relative(buildDir, file));

    mkdirSync(dirname(target), { recursive: true });
    renameSync(file, target);
    moved++;
  }

  return moved;
}

/**
 * Returns the paths (relative to `buildDir`) that would expose source: every
 * `.map` file, and every text asset that carries a `sourceMappingURL` comment.
 */
export function findSourceMapLeaks(buildDir: string): string[] {
  if (!existsSync(buildDir)) {
    return [];
  }
  const leaks: string[] = [];

  for (const file of walkFiles_(buildDir)) {
    if (file.endsWith('.map')) {
      leaks.push(relative(buildDir, file));
    } else if (SCANNED_EXTENSIONS.test(file) && MAP_REFERENCE.test(readFileSync(file, 'utf-8').slice(-TAIL_BYTES))) {
      leaks.push(`${relative(buildDir, file)} (sourceMappingURL)`);
    }
  }

  return leaks;
}

/** Throws when the build directory exposes source maps or references to them. */
export function assertNoSourceMaps(buildDir: string): void {
  const leaks = findSourceMapLeaks(buildDir);

  if (leaks.length > 0) {
    const shown = leaks.slice(0, 5).join(', ');

    throw new Error(`${leaks.length} source map file(s) or sourceMappingURL reference(s) in ${buildDir}: ${shown}${leaks.length > 5 ? ', ...' : ''}`);
  }
}
