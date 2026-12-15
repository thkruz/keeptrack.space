import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ConfigManager } from '../lib/config-manager';

/**
 * F-019a: `pnpm run build` with an env file copied from the example (MODE=development) must still build for
 * production, because build-manager is called with the explicit "production" argument.
 */
describe('ConfigManager mode resolution (legacy env file)', () => {
  const cwd = process.cwd();
  const savedMode = process.env.MODE;
  let dir: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'kt-cfg-'));
    writeFileSync(join(dir, '.env'), 'MODE=development\nIS_PRO=false\n');
    delete process.env.MODE;
    process.chdir(dir);
    vi.spyOn(console, 'log').mockImplementation(() => undefined);
  });

  afterEach(() => {
    process.chdir(cwd);
    rmSync(dir, { recursive: true, force: true });
    if (savedMode === undefined) {
      delete process.env.MODE;
    } else {
      process.env.MODE = savedMode;
    }
    vi.restoreAllMocks();
  });

  it('lets an explicit production argument win over MODE in the env file', () => {
    expect(new ConfigManager().loadConfig(['production', '--skip-locales']).mode).toBe('production');
  });

  it('lets an explicit development argument win over MODE in the OS environment', () => {
    process.env.MODE = 'production';
    expect(new ConfigManager().loadConfig(['development']).mode).toBe('development');
  });

  it('keeps the env file as the default when no mode is passed', () => {
    expect(new ConfigManager().loadConfig(['--skip-locales']).mode).toBe('development');
  });
});
