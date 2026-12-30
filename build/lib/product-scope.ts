import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';

/**
 * What a build is about. `earth-moon` is for tracking objects around Earth and the Moon: it leaves out other planets,
 * deep-space missions and the plugins about them. A profile picks it with PRODUCT_SCOPE in its profile.env, and the code
 * reads `__PRODUCT_SCOPE__`, so the bundler drops what is left out and no saved setting can start it.
 */
export type ProductScope = 'solar-system' | 'earth-moon';

export function parseProductScope(value: string | undefined): ProductScope {
  if (!value) {
    return 'solar-system';
  }
  if (value !== 'solar-system' && value !== 'earth-moon') {
    throw new Error(`PRODUCT_SCOPE must be "solar-system" or "earth-moon", not "${value}"`);
  }

  return value;
}

/** The Mars landing site, in the Pro mesh pack */
export const MARS_MESHES = '**/gale/**';

/** Files and code that only the left-out features have. Their texts and achievement names stay in every build. */
const LEFT_OUT_FILES = /(?:^|\/)(?:gale\/|textures\/(?:titan|europa|ganymede|callisto|enceladus|triton|hygiea|pallas)[-\d])/u;
const LEFT_OUT_CODE = ['gale-explore', 'star-management-menu', 'Astronomy.activate'];

/** Stops a build about Earth and the Moon that contains other worlds. Files are relative to `dir`. */
export function assertInScope(dir: string, scope: ProductScope): void {
  if (scope !== 'earth-moon') {
    return;
  }
  const files = readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name))
    .map((file) => ({ file, name: relative(dir, file).replaceAll('\\', '/') }));

  if (!files.some(({ name }) => name.endsWith('.js'))) {
    throw new Error(`No code to check in ${dir}`);
  }
  const found = files.flatMap(({ file, name }) => {
    if (LEFT_OUT_FILES.test(name)) {
      return [name];
    }
    const code = name.endsWith('.js') ? readFileSync(file, 'utf8') : '';

    return LEFT_OUT_CODE.filter((word) => code.includes(word)).map((word) => `${name}: ${word}`);
  });

  if (found.length > 0) {
    throw new Error(`A build with PRODUCT_SCOPE=earth-moon contains features about other worlds:\n${found.slice(0, 20).join('\n')}`);
  }
}
