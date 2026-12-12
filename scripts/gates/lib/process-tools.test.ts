import { execFileSync } from 'node:child_process';
import { afterEach, expect, it, vi } from 'vitest';
import { gitExecutable } from './process-tools';

afterEach(() => vi.unstubAllEnvs());

it('can invoke the configured Git installation with no PATH entries', () => {
  vi.stubEnv('PATH', '');

  expect(execFileSync(gitExecutable(), ['--version'], { encoding: 'utf8' })).toMatch(/^git version /u);
});

it('rejects a relative Git override', () => {
  vi.stubEnv('KT_GATE_GIT', './git');

  expect(gitExecutable).toThrow('fully qualified');
});
