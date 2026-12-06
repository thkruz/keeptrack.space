import { execFileSync, spawnSync } from 'node:child_process';
import { relative } from 'node:path';

const base = process.argv[2];
const vitest = 'node_modules/vitest/vitest.mjs';

function gitPaths(...args) {
  return execFileSync('git', args, { encoding: 'utf8' }).split('\0').filter(Boolean);
}

function modifiedTestFiles() {
  // A local edit can mask a production change in the commits about to be pushed.
  if (gitPaths('status', '--porcelain=v1', '-z').length) return [];

  const changes = gitPaths('diff', '--no-renames', '--name-status', '-z', base, 'HEAD', '--');
  if (!changes.length) return [];

  const files = [];
  for (let i = 0; i < changes.length; i += 2) {
    const file = changes[i + 1];
    if (changes[i] !== 'M' || !/\.test\.[cm]?[jt]sx?$/u.test(file)) return [];
    files.push(file);
  }

  // Match the host suite's exclusions, including separately tested packages and submodules.
  const discovered = JSON.parse(execFileSync(process.execPath, [vitest, 'list', '--filesOnly', '--json'], { encoding: 'utf8' }));
  const members = new Set(discovered.map(({ file }) => relative(process.cwd(), file).replaceAll('\\', '/')));
  return files.every((file) => members.has(file)) ? files : [];
}

const files = modifiedTestFiles();
const args = files.length ? files.map((file) => `./${file}`) : ['--changed', base, '--passWithNoTests'];
console.log(files.length ? `pre-push: running ${files.length} modified test file(s)` : `pre-push: running tests affected since ${base}`);
const result = spawnSync(process.execPath, [vitest, 'run', ...args], { stdio: 'inherit' });
if (result.error) throw result.error;
process.exitCode = result.status ?? 1;
