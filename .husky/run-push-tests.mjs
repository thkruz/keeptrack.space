import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { discoverTests, runLocalTests, runVitest } from '../scripts/test/local-runner.mjs';

const base = process.argv[2];

function gitPaths(...args) {
  return execFileSync('git', args, { encoding: 'utf8' }).split('\0').filter(Boolean);
}

function modifiedFiles() {
  // A local edit can mask a production change in the commits about to be pushed.
  if (gitPaths('status', '--porcelain=v1', '-z').length) return [];

  const changes = gitPaths('diff', '--no-renames', '--name-status', '-z', base, 'HEAD', '--');
  if (!changes.length) return [];

  const files = [];
  for (let i = 0; i < changes.length; i += 2) {
    const file = changes[i + 1];
    if (changes[i] !== 'M') return [];
    files.push(file);
  }

  return files;
}

async function runPushTests() {
  const files = modifiedFiles();
  if (files.length === 1 && files[0] === 'src/__tests__/app-smoke.spec.ts') {
    const refs = process.stdin.isTTY ? [] : readFileSync(0, 'utf8').trim().split('\n');
    const head = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
    if (refs.length === 1 && refs[0].split(' ')[1] === head) {
      console.log('pre-push: building the OSS app and running the Playwright smoke spec');
      const { runSmoke } = await import('./run-push-smoke.mjs');
      return runSmoke(files[0]);
    }
  }
  if (files.length && files.every(file => /\.test\.[cm]?[jt]sx?$/u.test(file))) {
    const paths = files.map(file => `./${file}`);
    const selected = discoverTests(paths);
    const members = new Set(selected.map(({ file }) => file));
    if (files.every(file => members.has(file))) {
      console.log(`pre-push: running ${files.length} modified test file(s)`);
      return runLocalTests(paths, selected);
    }
  }
  console.log(`pre-push: running tests affected since ${base}`);
  return runVitest(['--changed', base, '--passWithNoTests']);
}

process.exitCode = await runPushTests();
