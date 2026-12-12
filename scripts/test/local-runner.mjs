import { execFileSync, execSync, spawn } from 'node:child_process';
import { availableParallelism } from 'node:os';
import { isAbsolute, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readBunTestFiles } from './bun-test-files.mjs';
import { readScopedDomTestFiles } from './scoped-dom-test-files.mjs';

const vitest = 'node_modules/vitest/vitest.mjs';

function run(executable, args) {
  return new Promise((resolveCode) => {
    const child = spawn(executable, args, { stdio: 'inherit' });
    child.once('error', (error) => {
      console.error(error.message);
      resolveCode(1);
    });
    child.once('close', (code) => resolveCode(code ?? 1));
  });
}

export function runVitest(args) {
  return run(process.execPath, [vitest, 'run', ...args]);
}

export function discoverTests(args) {
  const result = execFileSync(process.execPath, [vitest, 'list', ...args, '--filesOnly', '--json'], {
    encoding: 'utf8',
    maxBuffer: 16 * 1024 * 1024,
  });
  return JSON.parse(result).map(({ file, projectName }) => ({
    file: relative(process.cwd(), file).replaceAll('\\', '/'),
    projectName,
  }));
}

function findBun() {
  try {
    // npm's Windows install exposes a .cmd shim. Resolve it once, then launch the
    // actual binary directly so test paths never pass through shell parsing.
    const executable = execSync('bun --print process.execPath', { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 5000 }).trim();
    if (!isAbsolute(executable)) return;
    const help = execFileSync(executable, ['test', '--help'], { encoding: 'utf8', timeout: 5000 });
    if (help.includes('--isolate') && help.includes('--parallel')) return executable;
  } catch {
    // Bun is optional. Vitest supports the whole suite on its own.
  }
}

function bunBatches(files) {
  const batches = [];
  let batch = [];
  let length = 0;
  for (const file of files) {
    // Bound native command lines on Windows, including quoting and the "./" prefix.
    if (length + file.length + 5 > 12000 && batch.length) {
      batches.push(batch);
      batch = [];
      length = 0;
    }
    batch.push(`./${file}`);
    length += file.length + 5;
  }
  if (batch.length) batches.push(batch);
  return batches;
}

export async function runLocalTests(args, discovered) {
  // Flags such as coverage, JSON reporting, snapshot updates and watch have
  // runner-specific semantics. Forward them unchanged to the reference runner.
  const nodeProject = args[0] === '--project' && args[1] === 'node';
  const filters = nodeProject ? args.slice(2) : args;
  if (process.env.CI || filters.some((arg) => arg.startsWith('-') || /:\d+(?::\d+)?$/u.test(arg))) return runVitest(args);

  const bun = findBun();
  const scoped = filters.length > 0 && !nodeProject;
  if (!bun && !scoped) return runVitest(args);
  const selected = discovered ?? discoverTests(args);
  // Mixing fixture projects slowed the full run. Use plain jsdom only when the
  // entire selection can run there and at least one app fixture can be skipped.
  if (scoped && selected.some(({ projectName }) => projectName === 'app')) {
    const domFiles = new Set(readScopedDomTestFiles());
    if (selected.every(({ file, projectName }) => projectName === 'dom' || (projectName === 'app' && domFiles.has(file)))) {
      return runVitest(['--config', 'scripts/test/vitest-scoped-dom.config.ts', ...args]);
    }
  }
  if (!bun) return runVitest(args);
  const approved = new Set(readBunTestFiles());
  const files = selected.filter(({ file, projectName }) => projectName === 'node' && approved.has(file)).map(({ file }) => file).sort();
  if (!files.length) return runVitest(args);

  const workers = Math.min(4, availableParallelism());
  async function runBun() {
    let status = 0;
    for (const batch of bunBatches(files)) {
      const code = await run(bun, ['test', '--isolate', `--parallel=${workers}`, ...batch]);
      if (code !== 0) status = code;
    }
    return status;
  }

  if (selected.length === files.length) return runBun();
  const remainder = () => runVitest(['--config', 'scripts/test/vitest-after-bun.config.ts', ...args]);
  // The Vitest pool uses at most 12 workers. Overlap only on larger hosts.
  const codes = availableParallelism() >= 17
    ? await Promise.all([runBun(), remainder()])
    : [await runBun(), await remainder()];
  return codes.find((code) => code !== 0) ?? 0;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = await runLocalTests(process.argv.slice(2));
}
