import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { findLargeBinaries } from '../check-large-files.mjs';

const TWO_MB = 2 * 1024 * 1024;
let repo: string;

// Hooks export GIT_* variables that would point these commands at the real repository.
const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_')));
const git = (...args: string[]) =>
  execFileSync('git', ['-c', 'user.name=test', '-c', 'user.email=test@example.com', '-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=/dev/null', ...args], { cwd: repo, env });
const commit = (path: string, content: Buffer | string) => {
  writeFileSync(join(repo, path), content);
  git('add', '-A');
  git('commit', '-q', '-m', path);
};

// Each case starts many real git processes, which is slow on a busy Windows machine.
const TIMEOUT_MS = 60_000;

describe('check-large-files', { timeout: TIMEOUT_MS }, () => {
  const saved = { ...process.env };

  beforeEach(() => {
    for (const key of Object.keys(process.env).filter((name) => name.startsWith('GIT_'))) {
      delete process.env[key];
    }
    repo = mkdtempSync(join(tmpdir(), 'kt-large-files-'));
    git('init', '-q', '-b', 'main');
    commit('old.png', Buffer.alloc(TWO_MB));
    git('branch', 'base');
  }, TIMEOUT_MS);

  afterEach(() => {
    Object.assign(process.env, saved);
    rmSync(repo, { recursive: true, force: true });
  });

  it('reports a new 2 MB image', () => {
    commit('big picture.png', Buffer.alloc(TWO_MB, 'a\0'));
    expect(findLargeBinaries({ base: 'base', cwd: repo })).toEqual([{ path: 'big picture.png', size: TWO_MB }]);
  });

  it('reports an image that a later commit removed', () => {
    commit('big.png', Buffer.alloc(TWO_MB, 'a\0'));
    git('rm', '-q', 'big.png');
    git('commit', '-q', '-m', 'remove');
    expect(findLargeBinaries({ base: 'base', cwd: repo })).toHaveLength(1);
  });

  it('accepts an allowed path, a small image, a large text file and a renamed old file', () => {
    commit('allowed.png', Buffer.alloc(TWO_MB, 'a\0'));
    commit('small.png', Buffer.alloc(1000));
    commit('data.json', 'x'.repeat(TWO_MB));
    git('mv', 'old.png', 'renamed.png');
    git('commit', '-q', '-m', 'rename');
    expect(findLargeBinaries({ base: 'base', cwd: repo, allowed: ['allowed.png'] })).toEqual([]);
  });

  it('reports nothing when the branch has no new commits', () => {
    expect(findLargeBinaries({ base: 'base', cwd: repo })).toEqual([]);
  });
});
