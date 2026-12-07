import { existsSync, readFileSync } from 'node:fs';

export function readScopedDomTestFiles() {
  const files = JSON.parse(readFileSync('test/scoped-dom-test-files.json', 'utf8'));
  const proManifest = 'src/plugins-pro/dom-test-files.json';
  if (existsSync(proManifest)) {
    const proFiles = JSON.parse(readFileSync(proManifest, 'utf8'));
    files.push(...proFiles.map((file) => `src/plugins-pro/${file}`));
  }
  return files;
}
