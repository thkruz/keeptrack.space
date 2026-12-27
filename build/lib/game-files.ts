import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';

/** The only edition that may contain the game and its rocket editor. The plugin manifest compares with the same name. */
export const GAME_EDITION = 'kruczek-space';

/** Rocket files in the Pro mesh pack that only the game opens. */
export const GAME_MESHES = '**/kruczek-space-*';

const GAME_NAME = /craftworks|kruczek[-_ ]?space/iu;
/** Public code that only knows the address of the editor page, to leave that page alone when offline. */
const ALLOWED = new Set(['serviceWorker.js']);
const TEXT_FILE = /\.(?:js|mjs|css|html|json|webmanifest|txt|map)$/iu;

/** Files under `dir` that carry the game's name in their path or text, relative to `dir`. */
export function findGameFiles(dir: string): string[] {
  const files = readdirSync(dir, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile());

  if (files.length === 0) {
    throw new Error(`No files to check in ${dir}`);
  }

  return files
    .map((entry) => join(entry.parentPath, entry.name))
    .filter((file) => GAME_NAME.test(relative(dir, file)) || (TEXT_FILE.test(file) && !ALLOWED.has(relative(dir, file)) && GAME_NAME.test(readFileSync(file, 'utf8'))))
    .map((file) => relative(dir, file).replaceAll('\\', '/'))
    .sort();
}

/** Stops the build when any edition but the game's own contains the game. A build in `dist` can be published. */
export function assertNoGameInDist(dir: string, edition: string): void {
  if (edition === GAME_EDITION) {
    return;
  }
  if (!existsSync(dir)) {
    throw new Error(`No build to check in ${dir}`);
  }
  const found = findGameFiles(dir);

  if (found.length > 0) {
    throw new Error(`The "${edition}" build contains Kruczek Space or Craftworks, which belong only in the "${GAME_EDITION}" build:\n${found.slice(0, 20).join('\n')}`);
  }
}
