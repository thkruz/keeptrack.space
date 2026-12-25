import assert from 'node:assert/strict';
import { realpathSync } from 'node:fs';
import { partition, sharedNodeTests } from './ci-shards.mjs';
import { discoverTests } from './local-runner.mjs';

// Run on both editions, away from the critical path. Exercise discovery with
// exactly the same config as CI, including the optional OSS exclusions.
// Vitest resolves Windows junctions before returning absolute paths.
process.chdir(realpathSync('.'));
const count = Number(process.argv[2]);
const all = discoverTests([]);
const selected = discoverTests(['--config', 'scripts/test/vitest-ci.config.ts']);
const shared = process.env.KT_SHARED_NODE === 'true' ? sharedNodeTests() : [];
const expected = all.filter(({ projectName, file }) => projectName !== 'node' || !shared.includes(file));
const files = selected.map(({ file, projectName }) => ({ id: file, project: projectName }));
const bins = partition(files, count);

assert.deepEqual(bins, partition([...files].reverse(), count), 'Sharding depends on discovery order');
assert.ok(bins.every((bin) => bin.length > 0), 'Empty shard');
assert.ok(bins.at(-1).every(({ id }) => id.startsWith('scripts/plugin/__tests__/')));
// The three independent source checks may run elsewhere. In particular, never
// move a consumer of the shared declaration output to a general shard.
const generalApi = bins.slice(0, -1).flat().filter(({ id }) => id.startsWith('scripts/plugin/__tests__/'));

assert.deepEqual(generalApi.map(({ id }) => id).sort(), [
  'scripts/plugin/__tests__/facade-instance-reach.test.ts',
  'scripts/plugin/__tests__/facade-type-reach.test.ts',
  'scripts/plugin/__tests__/public-api-signatures.test.ts',
]);
const assigned = bins.flat().map(({ id }) => id);

assert.equal(new Set(assigned).size, assigned.length, 'Test file assigned more than once');
assert.deepEqual(assigned.sort(), expected.map(({ file }) => file).sort(), 'CI must account for every test file');
console.log(`Verified ${assigned.length} files across ${count} shards [${bins.map((bin) => bin.length)}], ${all.length - expected.length} covered by Pro`);
