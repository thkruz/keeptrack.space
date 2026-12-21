import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

/*
 * `PersistenceManagerView.storage` returns the browser's local storage: a signed-in device holds the account's values
 * under other names, so a plugin reading a synced key through it sees the guest's value. The getter stays for device
 * keys; it must be marked deprecated and named in the compatibility notes.
 */
const read = (relative: string): string => readFileSync(resolve(__dirname, relative), 'utf8');

describe('PersistenceManager.storage', () => {
  it('is marked deprecated where it is declared', () => {
    const source = read('../../engine/persistence/persistence-manager.ts');
    const index = source.indexOf('get storage(): Storage');

    expect(index).toBeGreaterThan(0);
    expect(source.slice(Math.max(0, index - 400), index)).toContain('@deprecated');
  });

  it('is named in the plugin API compatibility notes', () => {
    expect(read('../../../docs/plugin-api-compatibility.md')).toContain('`PersistenceManager.storage`');
  });
});
