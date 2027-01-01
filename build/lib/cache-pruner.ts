import { existsSync, readdirSync, renameSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';

export const COMPILER_CACHE_DIR = 'node_modules/.cache/rspack';
export const CACHE_MAX_AGE_DAYS = 7;
const DAY_MS = 86_400_000;

/** Newest modification time of a folder, its entries and their entries: rspack rewrites files below the top level. */
const lastWritten = (path: string, depth = 2): number => {
  const stat = statSync(path);

  if (!stat.isDirectory() || depth === 0) {
    return stat.mtimeMs;
  }

  return Math.max(stat.mtimeMs, ...readdirSync(path).map((name) => lastWritten(join(path, name), depth - 1)));
};

/**
 * Deletes compiler cache folders that no build wrote to for `maxAgeDays`. Every build configuration and checkout gets
 * its own folder, and rspack never removes the ones that are no longer used. Losing a folder only makes the next build
 * of that configuration slower. A folder that cannot be read or deleted (another build has it open) is left alone.
 */
export const pruneCompilerCache = (cacheDir: string, { maxAgeDays = CACHE_MAX_AGE_DAYS, now = Date.now() } = {}): { removed: number; kept: number } => {
  const result = { removed: 0, kept: 0 };

  if (!existsSync(cacheDir)) {
    return result;
  }
  for (const entry of readdirSync(cacheDir, { withFileTypes: true })) {
    if (!entry.isDirectory()) {
      continue;
    }
    const folder = join(cacheDir, entry.name);

    try {
      if (now - lastWritten(folder) > maxAgeDays * DAY_MS) {
        // The rename fails when a build has a file open, so a folder in use is never half deleted.
        const doomed = entry.name.endsWith('.old') ? folder : `${folder}.old`;

        renameSync(folder, doomed);
        rmSync(doomed, { recursive: true, force: true });
        result.removed++;
        continue;
      }
    } catch {
      // In use or already gone; the next build tries again.
    }
    result.kept++;
  }

  return result;
};
