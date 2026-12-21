import { describe, expect, it } from 'vitest';
import { isSubmoduleRegistered } from '../lib/submodule-policy';

describe('isSubmoduleRegistered (F-019b: no SSH clone attempt on OSS builds)', () => {
  it('is false when the submodule was never initialised', () => {
    expect(isSubmoduleRegistered('src/plugins-pro', () => '')).toBe(false);
  });

  it('is true once the submodule url is in the git config', () => {
    const keys: string[] = [];

    expect(isSubmoduleRegistered('src/plugins-pro', (k) => {
      keys.push(k);

      return 'git@example.invalid:x/y.git\n';
    })).toBe(true);
    expect(keys).toEqual(['submodule.src/plugins-pro.url']);
  });

  it('answers false for the real repo state of an OSS checkout of a nonexistent module', () => {
    expect(isSubmoduleRegistered('src/does-not-exist')).toBe(false);
  });
});
