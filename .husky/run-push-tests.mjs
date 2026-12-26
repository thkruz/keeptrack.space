import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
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


const TEST_FILE = /\.test\.[cm]?[jt]sx?$/u;
const CODE_FILE = /\.[cm]?[jt]sx?$/u;
// Changes that can affect every test: fall back to vitest's full import-graph walk. test/e2e holds the browser
// test helpers; only the unit tests next to them use those, so they are picked like any other change.
const BROAD = /^(vitest\.config|package\.json|pnpm-lock|tsconfig|test\/(?!e2e\/)|scripts\/test\/)/u;

/**
 * Vitest's --changed walks the import graph, but test/vitest-setup.ts imports the settings module, so
 * nearly any src change reaches every test file (875 files, 3 to 25 minutes, measured). Instead run the
 * tests that sit next to the change or import it directly. CI runs the full suite.
 * Set PREPUSH_FULL=1 to use the full import-graph walk again.
 */
function nearbyTests(changed) {
  const tests = gitPaths('ls-files', '-z').filter(f => TEST_FILE.test(f));
  const bodies = new Map();
  const body = f => {
    if (!bodies.has(f)) bodies.set(f, readFileSync(f, 'utf8'));
    return bodies.get(f);
  };
  const picked = new Set();
  for (const file of changed) {
    if (!CODE_FILE.test(file) || file.startsWith('src/plugins-pro')) continue;
    if (TEST_FILE.test(file)) { picked.add(file); continue; }
    const noExt = file.replace(CODE_FILE, '');
    const stem = noExt.split('/').pop();
    // index files are too generic to match by name alone: use the folder as well
    const tail = stem === 'index' ? noExt.split('/').slice(-2).join('/') : stem;
    for (const t of tests) {
      const tStem = t.split('/').pop().replace(TEST_FILE, '');
      if (tStem === stem || tStem.startsWith(`${stem}.`) || tStem.startsWith(`${stem}-`)) { picked.add(t); continue; }
      // Any test that imports the module by path (relative or alias).
      const text = body(t);
      if (text.includes(`/${tail}'`) || text.includes(`/${tail}"`)) picked.add(t);
    }
  }
  return [...picked].filter(f => existsSync(f));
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
  const changed = gitPaths('diff', '--no-renames', '--name-only', '-z', base, 'HEAD', '--');
  if (process.env.PREPUSH_FULL || changed.some(f => BROAD.test(f))) {
    console.log(`pre-push: running every test reachable from the changes since ${base} (full import-graph walk)`);
    // The whole suite loads the machine, so allow each test and hook the 30 s that CI does (vitest.config.ts).
    process.env.KEEPTRACK_FULL_TEST_RUN = '1';
    return runVitest(['--changed', base, '--passWithNoTests']);
  }
  const paths = nearbyTests(changed).map(f => `./${f}`);
  if (!paths.length) {
    console.log('pre-push: no unit test sits next to or imports the changed files; CI runs the full suite.');
    return 0;
  }
  console.log(`pre-push: running ${paths.length} test file(s) next to or importing the changed files (PREPUSH_FULL=1 runs everything reachable; CI runs the full suite)`);
  return runLocalTests(paths, discoverTests(paths));
}

process.exitCode = await runPushTests();
