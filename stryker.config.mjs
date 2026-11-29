// Mutation testing config. Scope list: STRYKER_MUTATE_FILE (default stryker-scope.txt), one path per line.
// Summaries: scripts/mutation-survivors.mjs reads reports/mutation/mutation.json.
import { existsSync, readFileSync } from 'node:fs';

// test/vitest-setup.ts sets process.env.TZ = 'GMT' at runtime. That works in a fresh vitest fork, but not in
// Stryker's in-process runner, where Date was already used: new Date(y, m, d) was shifted by the machine
// offset (observed: +05:00) and the sat-math ECF snapshot mismatched. Set it before the workers fork.
process.env.TZ = 'GMT';

// Default is tier 1; STRYKER_MUTATE_FILE=stryker-scope.txt mutates the whole scope.
const mutateFile = process.env.STRYKER_MUTATE_FILE || 'stryker-tier1.txt';
const mutate = existsSync(mutateFile)
  ? readFileSync(mutateFile, 'utf-8')
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line && !line.startsWith('#'))
  : [];

/** @type {import('@stryker-mutator/api/core').PartialStrykerOptions} */
export default {
  testRunner: 'vitest',
  vitest: { configFile: process.env.STRYKER_VITEST_CONFIG || 'vitest.stryker.config.ts' },
  mutate,
  coverageAnalysis: 'perTest',
  ignoreStatic: true,
  reporters: ['json', 'html', 'clear-text', 'progress'],
  clearTextReporter: { allowColors: false, logTests: false, maxTestsToLog: 0, reportMutants: false, reportScoreTable: true },
  jsonReporter: { fileName: 'reports/mutation/mutation.json' },
  htmlReporter: { fileName: 'reports/mutation/mutation.html' },
  incremental: true,
  incrementalFile: 'reports/mutation/incremental.json',
  concurrency: Number(process.env.STRYKER_CONCURRENCY || 4),
  timeoutMS: 10000,
  timeoutFactor: 2,
  dryRunTimeoutMinutes: 30,
  // typescript 7 (native) has no JS API, so Stryker's tsconfig rewriter (ts.parseConfigFileTextToJson) crashes.
  // Point it at a file that does not exist; the rewriter skips missing files. Vitest does not need the rewrite.
  tsconfigFile: 'tsconfig.stryker-skip.json',
  tempDirName: '.stryker-tmp',
  cleanTempDir: true,
  symlinkNodeModules: true,
  ignorePatterns: ['/dist', '/coverage', '/test-results', '/reports', 'src/plugins-pro/docs', 'public/textures', 'public/simulation', '.git', '.worktrees', '.stryker-tmp', '.stryker-tmp-*'],
  disableTypeChecks: '{src,test}/**/*.ts',
};
