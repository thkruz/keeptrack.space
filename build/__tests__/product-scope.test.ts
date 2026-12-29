import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { assertInScope, parseProductScope } from '../lib/product-scope';
import { ProfileLoader } from '../lib/profile-loader';

describe('PRODUCT_SCOPE', () => {
  const loader = new ProfileLoader(resolve(__dirname, '../..'));

  it('limits only the builds for tracking to Earth and the Moon', () => {
    vi.spyOn(console, 'log').mockImplementation(() => undefined);
    for (const name of ['pro', 'offline']) {
      expect(loader.loadProfile(name).productScope, name).toBe('earth-moon');
    }
    for (const name of ['oss', 'embed', 'companion', 'epfl', 'solar-system', 'kruczek-space']) {
      expect(loader.loadProfile(name).productScope ?? 'solar-system', name).toBe('solar-system');
    }
  });

  it('is everything unless a profile says otherwise, and stops on a word it does not know', () => {
    expect(parseProductScope(undefined)).toBe('solar-system');
    expect(parseProductScope('earth-moon')).toBe('earth-moon');
    expect(() => parseProductScope('earth')).toThrow('PRODUCT_SCOPE');
  });

  it.each([
    ['meshes/gale/gale.bin', ''],
    ['textures/titan-units4k.webp', ''],
    ['js/3418.js', 'getEl("star-management-menu")'],
    ['js/12.js', 'id:"Astronomy.activate"'],
  ])('refuses a finished build with %s', (file, text) => {
    const dist = mkdtempSync(join(tmpdir(), 'product-scope-'));

    try {
      expect(() => assertInScope(dist, 'earth-moon')).toThrow('No code');
      for (const [name, code] of [
        ['js/main.js', 'configKey:"Astronomy"'],
        ['textures/moon-lroc4k.webp', ''],
      ]) {
        mkdirSync(dirname(join(dist, name)), { recursive: true });
        writeFileSync(join(dist, name), code);
      }
      expect(() => assertInScope(dist, 'earth-moon')).not.toThrow();
      mkdirSync(dirname(join(dist, file)), { recursive: true });
      writeFileSync(join(dist, file), text);
      expect(() => assertInScope(dist, 'earth-moon')).toThrow(file);
      expect(() => assertInScope(dist, 'solar-system')).not.toThrow();
    } finally {
      rmSync(dist, { recursive: true, force: true });
    }
  });
});
