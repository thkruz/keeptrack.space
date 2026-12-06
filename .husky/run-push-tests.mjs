import { execFileSync } from 'node:child_process';
import { discoverTests, runLocalTests, runVitest } from '../scripts/test/local-runner.mjs';

const base = process.argv[2];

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

  return files;
}

const files = modifiedTestFiles();
const paths = files.map((file) => `./${file}`);
const selected = files.length ? discoverTests(paths) : [];
const members = new Set(selected.map(({ file }) => file));
if (files.length && files.every((file) => members.has(file))) {
  console.log(`pre-push: running ${files.length} modified test file(s)`);
  process.exitCode = await runLocalTests(paths, selected);
} else {
  console.log(`pre-push: running tests affected since ${base}`);
  process.exitCode = await runVitest(['--changed', base, '--passWithNoTests']);
}
