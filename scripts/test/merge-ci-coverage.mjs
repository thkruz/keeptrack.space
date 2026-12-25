import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import v8 from '@vitest/coverage-v8';
import { createVitest } from 'vitest/node';

// Feed the same Istanbul maps to Vitest's V8 report merger without replaying
// every test's output, task graph and module graph on the coverage runner.
const count = Number(process.env.PRO_SHARDS);

assert.ok(Number.isInteger(count) && count > 1, 'Invalid Pro shard count');
const ctx = await createVitest('test', { watch: false, coverage: { enabled: true } });

try {
  const provider = await v8.getProvider();

  await provider.initialize(ctx);
  const files = new Set();
  let passed = 0;
  let skipped = 0;
  let failed = false;
  const maps = Array.from({ length: count }, (_, i) => {
    const file = join('shard-results', `shard-${i + 1}.json`);
    const results = JSON.parse(readFileSync(file, 'utf8'));

    assert.ok(results.numPassedTests > 0 && results.testResults.length > 0, `Empty test results in ${file}`);
    for (const { name } of results.testResults) {
      assert.ok(name && !files.has(name), `Missing or repeated test filename in ${file}: ${name}`);
      files.add(name);
    }
    passed += results.numPassedTests;
    skipped += results.numPendingTests;
    if (!results.success) failed = true;
    const map = results.coverageMap;
    const paths = Object.keys(map);

    assert.ok(paths.length > 0 && paths.every((path) => map[path]?.path === path), `Invalid coverage map in ${file}`);
    console.log(`${file} contains ${paths.length} source files`);

    return map;
  });

  console.log(`Merged ${files.size} files, ${passed} tests passed, ${skipped} skipped`);
  await provider.mergeReports(maps);
  assert.ok(!failed, 'One or more unit shards failed');
} finally {
  await ctx.close();
}
