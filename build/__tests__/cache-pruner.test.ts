import { existsSync, mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pruneCompilerCache } from '../lib/cache-pruner';

describe('pruneCompilerCache', () => {
  let cache = '';
  const age = (path: string, days: number) => {
    const when = new Date(Date.now() - days * 86_400_000);

    utimesSync(path, when, when);
  };
  const makeCache = (name: string, folderDays: number, fileDays: number) => {
    const inner = join(cache, name, 'snapshot');

    mkdirSync(inner, { recursive: true });
    writeFileSync(join(inner, '0.pack'), 'cached module');
    age(join(inner, '0.pack'), fileDays);
    age(inner, folderDays);
    age(join(cache, name), folderDays);
  };

  beforeEach(() => {
    cache = mkdtempSync(join(tmpdir(), 'cache-pruner-'));
  });
  afterEach(() => rmSync(cache, { recursive: true, force: true }));

  it('deletes only folders that no build wrote to for a week', () => {
    makeCache('unused', 8, 8);
    makeCache('recent', 6, 6);
    makeCache('old-folder-new-file', 30, 1);
    writeFileSync(join(cache, 'note.txt'), 'not a cache folder');
    age(join(cache, 'note.txt'), 30);

    expect(pruneCompilerCache(cache)).toEqual({ removed: 1, kept: 2 });
    expect(existsSync(join(cache, 'unused'))).toBe(false);
    for (const name of ['recent', 'old-folder-new-file', 'note.txt']) {
      expect(existsSync(join(cache, name))).toBe(true);
    }
  });

  it('accepts a missing cache folder', () => {
    expect(pruneCompilerCache(join(cache, 'none'))).toEqual({ removed: 0, kept: 0 });
  });
});
