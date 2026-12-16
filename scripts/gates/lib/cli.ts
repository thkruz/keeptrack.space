/** Shared CLI plumbing for gate entry points. */
import { gitExecutable } from './process-tools';
import { execFileSync } from 'node:child_process';
import { realpathSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { REPO_ROOT } from './functions';
import { resolveBase } from './changed';
import { exitCode, formatTable, writeResult, type GateResult } from './report';

export interface GateOptions {
  /** Judge everything, exit 0, report counts. */
  all: boolean;
  /** Resolved merge-base sha (or the raw ref when it cannot be resolved). */
  base: string;
  head: string;
  /** Extra flags, e.g. --threshold=10. */
  flags: Record<string, string | true>;
  /** Directory for the JSON result (--out <dir>); default .metrics in the repo. */
  out?: string;
}

export function parseGateArgs(argv: string[]): GateOptions {
  const flags: Record<string, string | true> = {};
  let explicitBase: string | undefined;
  let out: string | undefined;
  let all = false;

  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];

    if (a === '--all') {
      all = true;
    } else if (a === '--base') {
      explicitBase = argv[++i];
    } else if (a.startsWith('--base=')) {
      explicitBase = a.slice(7);
    } else if (a === '--out') {
      out = argv[++i];
    } else if (a.startsWith('--out=')) {
      out = a.slice(6);
    } else if (a.startsWith('--')) {
      const [k, v] = a.slice(2).split('=');

      flags[k] = v ?? true;
    }
  }

  let head = 'unknown';

  try {
    head = execFileSync(gitExecutable(), ['rev-parse', '--short', 'HEAD'], { cwd: REPO_ROOT, encoding: 'utf-8' }).trim();
  } catch { /* not a git checkout */ }

  return { all, base: resolveBase(REPO_ROOT, explicitBase), head, flags, ...(out ? { out: path.resolve(out) } : {}) };
}

/** True when the module is the process entry point. */
export function isMain(metaUrl: string): boolean {
  if (!process.argv[1]) {
    return false;
  }
  // Compare real paths: node resolves the main module through junctions/symlinks (C:/code -> D:/code), argv[1] keeps the spelling it was given.
  try {
    return realpathSync(process.argv[1]).replaceAll('\\', '/') === realpathSync(fileURLToPath(metaUrl)).replaceAll('\\', '/');
  } catch {
    return false;
  }
}

/** Print, write <out>/<gate>.json (default .metrics/<gate>.json), return the exit code. */
export function finish(result: GateResult, out?: string): number {
  const file = out ? writeResult(result, out) : writeResult(result);

  console.log(formatTable(result, 20, file));
  console.log(`wrote ${file}`);

  return exitCode(result);
}
