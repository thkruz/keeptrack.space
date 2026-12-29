import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, posix, relative, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = resolve(__dirname, '../../../../../..');
/** Effects that other projects can use. The second folder is there only in a checkout with the private plugins. */
const FOLDERS = ['src/engine/rendering/three/fx', 'src/plugins-pro/shared/three-fx'].map((folder) => join(ROOT, folder)).filter((folder) => existsSync(folder));

const filesIn = (folder: string): string[] =>
  readdirSync(folder, { withFileTypes: true }).flatMap((entry) => {
    if (entry.isDirectory()) {
      return entry.name === '__tests__' ? [] : filesIn(join(folder, entry.name));
    }

    return entry.name.endsWith('.ts') ? [join(folder, entry.name)] : [];
  });

const importsOf = (code: string): string[] => [...code.matchAll(/(?:from|import)\s*\(?\s*['"]([^'"]+)['"]/gu)].map((match) => match[1]);

const isAllowed = (file: string, folder: string, source: string): boolean => {
  if (/^three\/(?:tsl|webgpu|addons\/.+)$/u.test(source) || source === '@keeptrack/plugin-api/three-fx') {
    return true;
  }

  return source.startsWith('.') && !relative(folder, resolve(file, '..', source)).startsWith('..');
};

/** A relative path that leaves a folder and comes back into it breaks when the folder is copied to another place. */
const isRoundabout = (file: string, source: string): boolean => {
  if (!source.startsWith('.')) {
    return false;
  }
  const direct = relative(resolve(file, '..'), resolve(file, '..', source)).replaceAll('\\', '/');

  return posix.normalize(source).replace(/\/$/u, '') !== (direct || '.');
};

describe('three.js effects for other projects', () => {
  it('finds every way to import', () => {
    expect(importsOf("import a from 'a';\nimport 'b';\nexport * from \"c\";\nawait import('d');")).toEqual(['a', 'b', 'c', 'd']);
  });

  it('knows a roundabout path', () => {
    const file = join(ROOT, 'fx', 'clouds', 'clouds.ts');

    expect(['./a', '../kit', '..', '../clouds/a', '../../fx/clouds/a'].filter((source) => isRoundabout(file, source))).toEqual(['../clouds/a', '../../fx/clouds/a']);
  });

  it.each(FOLDERS)('%s imports only three.js, the shared base and itself', (folder) => {
    const files = filesIn(folder);

    expect(files.length).toBeGreaterThan(0);
    const wrong = files.flatMap((file) =>
      importsOf(readFileSync(file, 'utf8'))
        .filter((source) => !isAllowed(file, folder, source) || isRoundabout(file, source))
        .map((source) => `${relative(ROOT, file)}: ${source}`)
    );

    expect(wrong).toEqual([]);
  });
});
