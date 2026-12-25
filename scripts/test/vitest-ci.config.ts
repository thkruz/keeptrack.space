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
const config = createHostConfig(shared, [], true);

// Vitest reads the VM recycling threshold from the root runner config.
config.test!.vmMemoryLimit = '768MB';
config.test!.sequence = { sequencer: BalancedSequencer };
config.test!.globalSetup = ['./scripts/test/prepare-api.ts'];

export default config;
