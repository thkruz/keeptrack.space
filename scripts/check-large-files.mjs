#!/usr/bin/env node
/**
 * Fails when a branch adds a binary file over the size limit (issue #599).
 *
 * Git keeps every version of a file forever, so a large binary slows every later clone even after it is
 * deleted. This reads all new objects between the base and the head, not only the final diff, so a file
 * that is added in one commit and removed in the next is still reported.
 *
 * Usage: node scripts/check-large-files.mjs [--base origin/develop] [--head HEAD]
 * Exceptions go in scripts/large-file-allowlist.json as { "path": "...", "reason": "..." }.
 */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const LIMIT_BYTES = 1024 * 1024;
const SNIFF_BYTES = 8000;
const MAX_BUFFER = 1024 * 1024 * 1024;

const git = (args, cwd, input) => execFileSync('git', args, { cwd, input, maxBuffer: MAX_BUFFER }); // NOSONAR: S4036 - developer and CI script; git is meant to come from PATH

/** New blobs in base..head that are over the limit, binary (a NUL byte near the start) and not allowed. */
export const findLargeBinaries = ({ base, head = 'HEAD', cwd, allowed = [], limit = LIMIT_BYTES }) => {
  const paths = new Map();

  for (const line of git(['-c', 'core.quotePath=false', 'rev-list', '--objects', head, `^${base}`], cwd)
    .toString()
    .split('\n')) {
    const space = line.indexOf(' ');

    if (space > 0 && line.length > space + 1) {
      paths.set(line.slice(0, space), line.slice(space + 1));
    }
  }
  if (paths.size === 0) {
    return [];
  }

  return git(['cat-file', '--batch-check=%(objectname) %(objecttype) %(objectsize)'], cwd, `${[...paths.keys()].join('\n')}\n`)
    .toString()
    .trim()
    .split('\n')
    .map((line) => line.split(' '))
    .filter(([, type, size]) => type === 'blob' && Number(size) > limit)
    .map(([oid, , size]) => ({ oid, path: paths.get(oid), size: Number(size) }))
    .filter(({ oid, path }) => !allowed.includes(path) && git(['cat-file', 'blob', oid], cwd).subarray(0, SNIFF_BYTES).includes(0))
    .map(({ path, size }) => ({ path, size }));
};

const option = (name, fallback) => {
  const index = process.argv.indexOf(name);

  return index === -1 ? fallback : process.argv[index + 1];
};

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const here = dirname(fileURLToPath(import.meta.url));
  const allowed = JSON.parse(readFileSync(join(here, 'large-file-allowlist.json'), 'utf8')).map((entry) => entry.path);
  const base = option('--base', 'origin/develop');
  const found = findLargeBinaries({ base, head: option('--head', 'HEAD'), cwd: join(here, '..'), allowed });

  if (found.length > 0) {
    console.error(`New binary files over ${LIMIT_BYTES / 1024 / 1024} MB:`);
    for (const { path, size } of found) {
      console.error(`  ${path} (${(size / 1024 / 1024).toFixed(1)} MB)`);
    }
    console.error('\nMake the file smaller, or ask a maintainer to host it outside the repository.');
    console.error('Then remove it from the branch history too: deleting it in a new commit is not enough.');
    process.exit(1);
  }
  console.log(`No new binary files over ${LIMIT_BYTES / 1024 / 1024} MB since ${base}.`);
}
