import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { checkVersion, computeNextVersion, createCommitAnalyzer, parseGitLog, readAnalyzerConfig, setPackageVersion } from '../lib/release-version';

const root = resolve(__dirname, '../..');
const releaseRc = JSON.parse(readFileSync(resolve(root, '.releaserc.json'), 'utf8'));
const analyze = createCommitAnalyzer(readAnalyzerConfig(releaseRc), root);
const commits = (...messages: string[]) => messages.map((message, i) => ({ hash: `h${i}`, message }));

describe('computeNextVersion with the repo release rules', () => {
  const table: [string, string[], string | null][] = [
    ['fix only', ['fix(ui): :bug: a'], '13.17.1'],
    ['perf', ['perf(render): :zap: a'], '13.17.1'],
    ['refactor', ['refactor(core): :recycle: a'], '13.17.1'],
    ['i18n', ['i18n(de): :globe_with_meridians: a'], '13.17.1'],
    ['feat beats fix', ['fix: a', 'feat(x): :sparkles: b'], '13.18.0'],
    ['bang breaks', ['feat(api)!: :boom: a', 'fix: b'], '14.0.0'],
    ['breaking footer', ['fix(api): a\n\nBREAKING CHANGE: removed x'], '14.0.0'],
    ['docs, chore, ci, test, build only', ['docs: a', 'chore: b', 'ci: c', 'test: d', 'build: e'], null],
    ['merge commit only', ['Merge pull request #1 from x/y'], null],
    ['no commits', [], null],
  ];

  it.each(table)('%s', async (_name, messages, expected) => {
    expect(await computeNextVersion('13.17.0', commits(...messages), analyze)).toBe(expected);
  });
});

describe('checkVersion', () => {
  const ok = { packageVersion: '14.0.0', lastTagVersion: '13.17.0', nextVersion: '14.0.0' };

  it('passes when the version is the computed, newer one', () => {
    expect(checkVersion(ok)).toEqual([]);
  });
  it('fails when package.json was not bumped', () => {
    const problems = checkVersion({ ...ok, packageVersion: '13.17.0' });

    expect(problems.join('\n')).toMatch(/would compute 14\.0\.0/u);
    expect(problems.join('\n')).toMatch(/not greater than the latest release tag/u);
  });
  it('fails when the version is lower than computed', () => {
    expect(checkVersion({ ...ok, packageVersion: '13.18.0' }).join('\n')).toMatch(/would compute 14\.0\.0/u);
  });
  it('fails when nothing is release-worthy', () => {
    expect(checkVersion({ ...ok, nextVersion: null }).join('\n')).toMatch(/No release-worthy commits/u);
  });
  it('fails when equal to the live version', () => {
    expect(checkVersion({ ...ok, liveVersion: '14.0.0' }).join('\n')).toMatch(/equals the version the live site/u);
  });
  it('fails when below the live version', () => {
    expect(checkVersion({ ...ok, liveVersion: '14.1.0' }).join('\n')).toMatch(/not greater than the live site/u);
  });
  it('skips the live comparison when the live version is unknown or not requested', () => {
    expect(checkVersion({ ...ok, liveVersion: null })).toEqual([]);
    expect(checkVersion({ ...ok, liveVersion: undefined })).toEqual([]);
  });
});

describe('helpers', () => {
  it('parses git log output', () => {
    const raw = 'aaa\x1ffeat: one\n\nbody\x1e\nbbb\x1ffix: two\x1e\n';

    expect(parseGitLog(raw)).toEqual([
      { hash: 'aaa', message: 'feat: one\n\nbody' },
      { hash: 'bbb', message: 'fix: two' },
    ]);
  });
  it('rewrites only the package version', () => {
    const text = '{\n  "name": "x",\n  "version": "13.17.0",\n  "dependencies": { "version": "1.0.0" }\n}\n';

    expect(setPackageVersion(text, '14.0.0')).toBe('{\n  "name": "x",\n  "version": "14.0.0",\n  "dependencies": { "version": "1.0.0" }\n}\n');
  });
});
