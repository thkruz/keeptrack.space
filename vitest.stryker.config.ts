import { existsSync, readFileSync } from 'node:fs';
import { defineConfig, mergeConfig } from 'vitest/config';
import { baseConfig } from './vitest.config';

/*
 * Narrowed test set for mutation testing. The include list comes from the file named by
 * STRYKER_TEST_LIST (default stryker-tests-tier1.txt), one test path per line. Everything else
 * (setup files, aliases, environment, plugins) is inherited from vitest.config.ts.
 */
const listFile = process.env.STRYKER_TEST_LIST || 'stryker-tests-tier1.txt';
const include = existsSync(listFile)
  ? readFileSync(listFile, 'utf-8')
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line && !line.startsWith('#'))
  : [];

// mergeConfig concatenates arrays, so set include after merging to replace the base glob.
const merged = mergeConfig(
  baseConfig,
  defineConfig({
    test: {
      coverage: { enabled: false },
      // Instrumented code with 8 parallel runners is slower; the CI values (30 s) match the repo's own slow-run setting.
      testTimeout: 300_000,
      hookTimeout: 300_000,
    },
  }),
);

merged.test = { ...merged.test, include };

export default merged;
