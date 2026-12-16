import { existsSync, readFileSync } from 'node:fs';

export function readBunTestFiles() {
  const read = (file) => JSON.parse(readFileSync(file, 'utf8'));
  const files = read('test/bun-test-files.json');
  const proManifest = 'src/plugins-pro/bun-test-files.json';
  if (!existsSync(proManifest)) {
    // Vitest stubs optional Pro imports for this public suite in OSS checkouts.
    return files.filter((file) => file !== 'src/engine/utils/__tests__/branding-machine-formats.test.ts');
  }
  files.push(...read(proManifest).map((file) => `src/plugins-pro/${file}`));
  return files;
}
