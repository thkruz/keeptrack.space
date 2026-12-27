import type { TestProject } from 'vitest/node';
import type { EmitResult } from '../plugin/lib/api-declarations';

declare module 'vitest' {
  export interface ProvidedContext {
    facade: EmitResult;
  }
}

// The last shard owns every declaration consumer. Never read cached results
// from a different invocation, checkout or edition.
export default async function setup(project: TestProject) {
  const shard = project.vitest.config.shard;

  if (project.name !== 'node' || !shard || shard.index !== shard.count) return;
  const { emitFacadeDeclarations } = await import('../plugin/lib/api-declarations');
  const emit = emitFacadeDeclarations();

  if (!emit.files.length || emit.diagnostics.length) throw new Error(`Declaration emit failed: ${emit.diagnostics.join('\n')}`);
  console.log(`Prepared ${emit.files.length} plugin declarations`);
  project.provide('facade', emit);
}
