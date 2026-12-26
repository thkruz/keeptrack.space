import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';

// Only the OSS leg of internal develop PRs can share pure Node cases with Pro.
// Pin both the dependency-free implementation and its test. Any edit, move or
// project change restores dual execution without waiting for a manifest update.
export function sharedNodeTests() {
  if (existsSync('src/plugins-pro/package.json') || existsSync('src/plugins-pro/node-test-files.json')) {
    throw new Error('Cannot exclude shared tests in the Pro checkout');
  }
  const manifest = JSON.parse(readFileSync('test/shared-node-tests.json', 'utf8'));

  return Object.keys(manifest).filter((test) => {
    const source = test.replace('/__tests__/', '/').replace('.test.ts', '.ts');

    if (!existsSync(test) || !existsSync(source)) return false;
    const hash = createHash('sha256').update(readFileSync(source)).update('\0').update(readFileSync(test)).digest('hex');

    return hash === manifest[test];
  });
}

// These compiler checks build a TypeScript program from source. They do not
// consume the declaration output prepared on the last shard. Keep new API
// tests with the declarations until their dependencies have been checked.
const sourceChecks = new Map([
  ['scripts/plugin/__tests__/facade-type-reach.test.ts', 57000],
  ['scripts/plugin/__tests__/public-api-signatures.test.ts', 46000],
  ['scripts/plugin/__tests__/facade-instance-reach.test.ts', 44000],
]);

// Approximate worker milliseconds from the Dec 25 timing artifacts. Keep only
// public outliers. New tests always participate at their project's base cost.
const slow = new Map([
  ...sourceChecks,
  ['src/plugins/timeline-sensor/__tests__/sensor-timeline-skip.test.ts', 74000],
  ['test/plugin-destroy-all.test.ts', 74000],
  ['scripts/__tests__/check-plugin-api-boundary.test.ts', 16000],
  ['scripts/__tests__/facade-keeptrack-root-reach.test.ts', 14000],
  ['src/plugins/missile/__tests__/missile-manager.test.ts', 9000],
  ['src/plugins/collisions/__tests__/collisions.test.ts', 8000],
]);

// Identical inputs must yield identical partitions on independent runners.
// Never consult the local Vitest cache, file sizes or discovery order.
export function partition(files, count) {
  if (!Number.isInteger(count) || count < 2) throw new Error('Expected at least one general shard and one API shard');
  const bins = Array.from({ length: count }, () => []);
  const loads = Array(count - 1).fill(0);
  const costs = { node: 300, dom: 1600, app: 1800, 'app-forks': 3000 };
  const ranked = files.map((file) => ({ file, cost: (costs[file.project] ?? costs.app) + (slow.get(file.id) ?? 0) }));

  ranked.sort((a, b) => b.cost - a.cost || a.file.id.localeCompare(b.file.id, 'en') || a.file.project.localeCompare(b.file.project, 'en'));
  for (const { file, cost } of ranked) {
    if (file.id.startsWith('scripts/plugin/__tests__/') && !sourceChecks.has(file.id)) {
      bins[count - 1].push(file);
      continue;
    }
    const index = loads.indexOf(Math.min(...loads));

    bins[index].push(file);
    loads[index] += cost;
  }

  return bins;
}
