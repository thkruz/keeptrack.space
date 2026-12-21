import { mkdirSync, mkdtempSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { assertNoSourceMaps, findSourceMapLeaks, relocateSourceMaps, shouldKeepSourceMaps } from '../lib/sourcemap-policy';

describe('sourcemap-policy', () => {
  let root: string;
  let dist: string;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'kt-maps-'));
    dist = join(root, 'dist');
    mkdirSync(join(dist, 'js'), { recursive: true });
  });

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  it('fails on a .map file in the build directory', () => {
    writeFileSync(join(dist, 'js', 'main.js'), 'console.log(1);');
    writeFileSync(join(dist, 'js', 'main.js.map'), '{}');

    expect(findSourceMapLeaks(dist)).toEqual([join('js', 'main.js.map')]);
    expect(() => assertNoSourceMaps(dist)).toThrow(/1 source map/u);
  });

  it('fails on a sourceMappingURL comment even when no .map file exists', () => {
    writeFileSync(join(dist, 'js', 'main.js'), 'console.log(1);\n//# sourceMappingURL=main.js.map');

    expect(findSourceMapLeaks(dist)).toHaveLength(1);
    expect(() => assertNoSourceMaps(dist)).toThrow(/sourceMappingURL/u);
  });

  it('passes on a clean build directory and on a missing one', () => {
    writeFileSync(join(dist, 'js', 'main.js'), 'console.log(1);');

    expect(() => assertNoSourceMaps(dist)).not.toThrow();
    expect(findSourceMapLeaks(join(root, 'absent'))).toEqual([]);
  });

  it('relocates maps out of the build directory, keeping relative paths', () => {
    writeFileSync(join(dist, 'js', 'a.js'), 'x');
    writeFileSync(join(dist, 'js', 'a.js.map'), '{}');
    const maps = join(root, 'dist-maps');

    expect(relocateSourceMaps(dist, maps)).toBe(1);
    expect(existsSync(join(maps, 'js', 'a.js.map'))).toBe(true);
    expect(() => assertNoSourceMaps(dist)).not.toThrow();
  });

  it('keeps maps only when KEEPTRACK_SOURCEMAPS is 1', () => {
    expect(shouldKeepSourceMaps({})).toBe(false);
    expect(shouldKeepSourceMaps({ KEEPTRACK_SOURCEMAPS: '0' })).toBe(false);
    expect(shouldKeepSourceMaps({ KEEPTRACK_SOURCEMAPS: '1' })).toBe(true);
  });
});

describe('sourceMappingURL string literals', () => {
  it('ignores a literal inside a bundled library far from the file end', () => {
    const root = mkdtempSync(join(tmpdir(), 'kt-maps-'));

    mkdirSync(join(root, 'js'));
    writeFileSync(join(root, 'js', 'lib.js'), `s.replace("/*# sourceMappingURL=a.css.map*/", "");${'x'.repeat(5000)}`);

    try {
      expect(findSourceMapLeaks(root)).toEqual([]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
