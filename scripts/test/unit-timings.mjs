import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';

// Store timings independently from coverage blobs. Never upload test names, logs or absolute paths.
export default class UnitTimings {
  onTestRunEnd(modules) {
    const timings = modules.map((file) => {
      const path = file.relativeModuleId.replaceAll('\\', '/');
      const id = path.startsWith('src/plugins-pro/') ? createHash('sha256').update(path).digest('hex') : path;
      const { environmentSetupDuration, prepareDuration, setupDuration, collectDuration, duration } = file.diagnostic();

      return { id, environmentSetupDuration, prepareDuration, setupDuration, collectDuration, duration };
    });

    mkdirSync('test-results', { recursive: true });
    writeFileSync('test-results/unit-timings.json', JSON.stringify(timings));
  }
}
