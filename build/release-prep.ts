/**
 * Release prep: computes the version the release workflow would pick for "this branch merged into main",
 * then writes it (package.json, docs/CHANGELOG.md, README and CITATION references) so the merge commit already
 * carries the new version and the deployed build is labelled with it. It also refreshes the bundled JSC Vimpel
 * catalog, and --check fails when that catalog is out of date.
 *
 *   npx tsx ./build/release-prep.ts                 write the bump
 *   npx tsx ./build/release-prep.ts --print         print the computed version, write nothing
 *   npx tsx ./build/release-prep.ts --check         write nothing, exit 1 unless the version is correct and new
 *   npx tsx ./build/release-prep.ts --check --live-url https://example.org/version.json
 *
 * Options: --base <ref> (default origin/main), --live-url <url> (compare with the live site; a 404 or an
 * unreadable answer skips that comparison with a warning).
 */
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import semver from 'semver';
import { gitExecutable } from '../scripts/gates/lib/process-tools';
import { readEnvFileVar } from './lib/dev-api-key';
import { API_KEY_VAR, downloadCatalog, findCatalogProblems, OFFLINE_CATALOG_PATH } from './lib/offline-catalog';
import { downloadVimpel, findProblems, OFFLINE_VIMPEL_PATH, serialize } from './lib/offline-vimpel';
import {
  checkVersion,
  computeNextVersion,
  createCommitAnalyzer,
  parseGitLog,
  readAnalyzerConfig,
  setPackageVersion,
} from './lib/release-version';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const git = (...args: string[]) => execFileSync(gitExecutable(), args, { cwd: root, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });

const argv = process.argv.slice(2);
const option = (name: string): string | undefined => {
  const at = argv.indexOf(name);

  return at >= 0 ? argv[at + 1] : undefined;
};
const base = option('--base') ?? 'origin/main';
const liveUrl = option('--live-url');
const mode = argv.includes('--check') ? 'check' : argv.includes('--print') ? 'print' : 'write';

/** Latest v* tag reachable from the base branch, as semantic-release picks it. */
function latestTag(): string {
  const tags = git('tag', '--list', 'v*', '--merged', base).split('\n').map((t) => t.trim()).filter((t) => semver.valid(t.slice(1)));

  tags.sort((a, b) => semver.rcompare(a.slice(1), b.slice(1)));
  if (!tags.length) {
    throw new Error(`No v* tag is reachable from ${base}. Fetch tags first: git fetch --tags origin`);
  }

  return tags[0];
}

/** Commits the release workflow would see on main after this branch merges: everything on either side since the tag. */
function commitsSince(tag: string) {
  return parseGitLog(git('log', '--format=%H%x1f%B%x1e', 'HEAD', base, `^${tag}`));
}

async function readLiveVersion(url: string): Promise<string | null> {
  try {
    const response = await fetch(`${url}${url.includes('?') ? '&' : '?'}t=${Date.now()}`, { headers: { 'User-Agent': 'release-check/1.0' } });

    if (!response.ok) {
      console.warn(`WARNING: live version unknown (HTTP ${response.status} from the live URL); skipping the live comparison.`);

      return null;
    }
    const version = ((await response.json()) as { version?: unknown }).version;

    if (typeof version !== 'string' || !semver.valid(version)) {
      console.warn('WARNING: live version unknown (the answer has no valid "version"); skipping the live comparison.');

      return null;
    }

    return version;
  } catch (error) {
    console.warn(`WARNING: live version unknown (${(error as Error).message}); skipping the live comparison.`);

    return null;
  }
}

async function main(): Promise<void> {
  const releaseRc = JSON.parse(readFileSync(resolve(root, '.releaserc.json'), 'utf8'));
  const packagePath = resolve(root, 'package.json');
  const packageVersion = JSON.parse(readFileSync(packagePath, 'utf8')).version as string;
  const tag = latestTag();
  const lastTagVersion = tag.slice(1);
  const commits = commitsSince(tag);
  const analyze = createCommitAnalyzer(readAnalyzerConfig(releaseRc), root);
  const nextVersion = await computeNextVersion(lastTagVersion, commits, analyze);

  console.log(`Latest release tag ${tag}; ${commits.length} commits since; computed next version ${nextVersion ?? '(none, nothing release-worthy)'}.`);

  if (mode === 'print') {
    console.log(nextVersion ?? '');

    return;
  }

  if (mode === 'check') {
    const liveVersion = liveUrl ? await readLiveVersion(liveUrl) : undefined;
    const problems = [
      ...checkVersion({ packageVersion, lastTagVersion, nextVersion, liveVersion }),
      ...findProblems(JSON.parse(readFileSync(resolve(root, OFFLINE_VIMPEL_PATH), 'utf8'))).map(
        (problem) => `${OFFLINE_VIMPEL_PATH}: ${problem}. Run npx tsx scripts/fetch-vimpel.ts`
      ),
      ...findCatalogProblems(JSON.parse(readFileSync(resolve(root, OFFLINE_CATALOG_PATH), 'utf8'))).map(
        (problem) => `${OFFLINE_CATALOG_PATH}: ${problem}. Run npx tsx scripts/fetch-tle.ts`
      ),
    ];

    if (problems.length) {
      console.error(`RELEASE VERSION CHECK FAILED:\n- ${problems.join('\n- ')}`);
      process.exitCode = 1;

      return;
    }
    console.log(`Release version check passed: ${packageVersion} is new (last release ${lastTagVersion}).`);

    return;
  }

  if (!nextVersion) {
    console.error('Nothing release-worthy since the last tag; nothing to prepare.');
    process.exitCode = 1;

    return;
  }

  // Downloaded before anything is written, so a failure leaves the branch untouched.
  const [vimpel, catalog] = await Promise.all([downloadVimpel(), downloadCatalog(process.env[API_KEY_VAR] || readEnvFileVar(resolve(root, '.env'), API_KEY_VAR))]);

  writeFileSync(resolve(root, OFFLINE_VIMPEL_PATH), serialize(vimpel), 'utf8');
  writeFileSync(resolve(root, OFFLINE_CATALOG_PATH), JSON.stringify(catalog), 'utf8');
  writeFileSync(packagePath, setPackageVersion(readFileSync(packagePath, 'utf8'), nextVersion));
  // The same two commands .releaserc.json runs in prepareCmd.
  execFileSync(process.execPath, [resolve(root, 'node_modules/auto-changelog-thkruz/src/index.js'), '--latest-version', `v${nextVersion}`], { cwd: root, stdio: 'inherit' });
  execFileSync(process.execPath, [resolve(root, 'node_modules/tsx/dist/cli.mjs'), './build/update-version-references.ts'], { cwd: root, stdio: 'inherit' });
  console.log(`Prepared ${nextVersion}. Commit package.json, docs/CHANGELOG.md, README.md, CITATION.cff, ${OFFLINE_CATALOG_PATH} and ${OFFLINE_VIMPEL_PATH}.`);
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
