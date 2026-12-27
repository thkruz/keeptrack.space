import { globSync, readFileSync } from 'node:fs';
import { relative } from 'node:path';
import { BaseSequencer, type TestSpecification } from 'vitest/node';
import { createHostConfig } from '../../vitest.config';
import { partition, sharedNodeTests } from './ci-shards.mjs';

class BalancedSequencer extends BaseSequencer {
  override async shard(specs: TestSpecification[]) {
    const { index, count } = this.ctx.config.shard!;
    const files = specs.map((spec) => ({
      id: relative(this.ctx.config.root, spec.moduleId).replaceAll('\\', '/'),
      project: spec.project.name,
      spec,
    }));
    const selected = partition(files, count)[index - 1];

    if (!selected.length) throw new Error(`Empty CI shard ${index}/${count}`);
    console.log(`CI shard ${index}/${count}: ${selected.length} of ${files.length} files`);

    return selected.map(({ spec }) => spec);
  }
}

const shared = process.env.KT_SHARED_NODE === 'true' ? sharedNodeTests() : [];

// The VM exposes JSDOM's non-configurable browser globals and lacks Node's
// performance timeline and web streams. Keep tests exercising those APIs on
// ordinary forks. This also discovers optional plugin suites when present.
const needsHost = /stubGlobal\(\s*['"](?:document|window|location)['"]|getEntriesByType|ReadableStream|CompressionStream|gzip/u;
// The hosted LCOV comparison also found differences for the simulated clock
// and tour lifecycle. Keep those tests and the all-plugin teardown in fresh
// processes so the same callbacks are measured as on the local runner.
// Kruczek Space reads compressed rocket files and hashes them, and the VM has neither DecompressionStream nor crypto.subtle.
const hostFiles = globSync('src/**/*.test.ts')
  .map((file) => file.replaceAll('\\', '/'))
  .filter((file) => {
    const source = readFileSync(file, 'utf8');

    return (
      needsHost.test(source) ||
      source.includes('vi.setSystemTime(') ||
      file.startsWith('src/plugins/onboarding/') ||
      file.startsWith('src/plugins-pro/kruczek-space/')
    );
  });

hostFiles.push('test/plugin-destroy-all.test.ts');

const config = createHostConfig(shared, [], hostFiles);

// Vitest reads the VM recycling threshold from the root runner config.
config.test!.vmMemoryLimit = '768MB';
config.test!.sequence = { sequencer: BalancedSequencer };
config.test!.globalSetup = ['./scripts/test/prepare-api.ts'];

export default config;
