import { existsSync, readFileSync } from 'node:fs';

export function readBunTestFiles() {
  const read = (file) => JSON.parse(readFileSync(file, 'utf8'));
  const files = read('test/bun-test-files.json');
  const proManifest = 'src/plugins-pro/bun-test-files.json';
  if (existsSync(proManifest)) {
    files.push(...read(proManifest).map((file) => `src/plugins-pro/${file}`));
  }
  return files;
}
