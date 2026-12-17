import { analyzeCommits } from '@semantic-release/commit-analyzer';
import semver from 'semver';

/** A commit as semantic-release hands it to the commit analyzer. */
export interface ReleaseCommit {
  hash: string;
  message: string;
}

export type ReleaseType = 'major' | 'minor' | 'patch';

/** Shape of the `@semantic-release/commit-analyzer` entry in `.releaserc.json`. */
export interface AnalyzerConfig {
  preset?: string;
  releaseRules?: unknown[];
  [key: string]: unknown;
}

export type CommitAnalyzer = (commits: ReleaseCommit[]) => Promise<ReleaseType | null>;

/**
 * Finds the commit-analyzer options in a parsed `.releaserc.json`, so the rules live in one place.
 */
export function readAnalyzerConfig(releaseRc: { plugins?: unknown[] }): AnalyzerConfig {
  for (const plugin of releaseRc.plugins ?? []) {
    if (Array.isArray(plugin) && plugin[0] === '@semantic-release/commit-analyzer') {
      return (plugin[1] ?? {}) as AnalyzerConfig;
    }
  }
  throw new Error('.releaserc.json has no @semantic-release/commit-analyzer entry');
}

/**
 * The analyzer the release workflow itself uses (semantic-release calls this same function with the same options).
 */
export function createCommitAnalyzer(config: AnalyzerConfig, cwd: string): CommitAnalyzer {
  const logger = { log: () => undefined, error: () => undefined, warn: () => undefined, success: () => undefined };

  return async (commits) => {
    const type = await analyzeCommits(config, { cwd, commits, logger } as never);

    return (type ?? null) as ReleaseType | null;
  };
}

/** Next version for the commits, or null when none is release-worthy. */
export async function computeNextVersion(lastVersion: string, commits: ReleaseCommit[], analyze: CommitAnalyzer): Promise<string | null> {
  const type = await analyze(commits);

  if (!type) {
    return null;
  }

  return semver.inc(lastVersion, type);
}

export interface CheckInput {
  packageVersion: string;
  lastTagVersion: string;
  nextVersion: string | null;
  /** undefined: no live comparison requested. null: requested but the site does not report a version. */
  liveVersion?: string | null;
}

/** Returns the list of problems; an empty list means the merge would ship a new, correct version label. */
export function checkVersion(input: CheckInput): string[] {
  const { packageVersion, lastTagVersion, nextVersion, liveVersion } = input;
  const problems: string[] = [];

  if (!nextVersion) {
    return [`No release-worthy commits (feat, fix, perf, refactor, i18n or a breaking change) since v${lastTagVersion}. Merging to main would redeploy the old version label.`];
  }
  if (!semver.valid(packageVersion)) {
    return [`package.json version "${packageVersion}" is not valid semver.`];
  }
  if (packageVersion !== nextVersion) {
    problems.push(`package.json says ${packageVersion} but the release workflow would compute ${nextVersion}. Run: npx tsx ./build/release-prep.ts`);
  }
  if (!semver.gt(packageVersion, lastTagVersion)) {
    problems.push(`package.json version ${packageVersion} is not greater than the latest release tag v${lastTagVersion}.`);
  }
  if (liveVersion) {
    if (packageVersion === liveVersion) {
      problems.push(`package.json version ${packageVersion} equals the version the live site reports.`);
    } else if (semver.valid(liveVersion) && !semver.gt(packageVersion, liveVersion)) {
      problems.push(`package.json version ${packageVersion} is not greater than the live site version ${liveVersion}.`);
    }
  }

  return problems;
}

/** Splits `git log --format=%H%x1f%B%x1e` output into commits. */
export function parseGitLog(raw: string): ReleaseCommit[] {
  return raw
    .split('\x1e')
    .map((entry) => entry.replace(/^\n+/u, ''))
    .filter((entry) => entry.trim().length > 0)
    .map((entry) => {
      const [hash, ...rest] = entry.split('\x1f');

      return { hash: hash.trim(), message: rest.join('\x1f').trim() };
    });
}

/** Replaces the top-level version in package.json text without reformatting the file. */
export function setPackageVersion(text: string, version: string): string {
  return text.replace(/^(\s*"version"\s*:\s*")[^"]*(")/mu, `$1${version}$2`);
}
