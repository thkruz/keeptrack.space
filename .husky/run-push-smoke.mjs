import { spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { createServer } from 'node:net';
import { basename, resolve } from 'node:path';

const require = createRequire(import.meta.url);

export async function runSmoke(file) {
  const probe = createServer().listen(0, '127.0.0.1');
  await once(probe, 'listening');
  const port = probe.address().port;
  await new Promise((done, reject) => probe.close(error => error ? reject(error) : done()));

  const directory = mkdtempSync(resolve('.smoke-dist-'));
  const env = { ...process.env, KEEPTRACK_DEV_PORT: String(port), KEEPTRACK_SMOKE_DIR: basename(directory) };
  try {
    for (const args of [
      [require.resolve('tsx/cli'), 'build/generate-translation.ts'],
      [require.resolve('tsx/cli'), 'build/build-manager.ts', 'production', '--profile=oss', '--skip-locales'],
      [require.resolve('@playwright/test/cli'), 'test', file, '--reporter=list', '--output', resolve('test-results', basename(directory))],
    ]) {
      const child = spawnSync(process.execPath, args, { env, stdio: 'inherit' });
      if (child.error) throw child.error;
      if (child.status !== 0) return child.status ?? 1;
    }
    return 0;
  } finally {
    rmSync(directory, { recursive: true, force: true, maxRetries: 3 });
  }
}
