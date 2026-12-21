import { resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { ProfileLoader } from '../lib/profile-loader';

describe('profile EXCLUDE_STATIC_DIRS (F-020: no satellite catalog in the Solar System build)', () => {
  const loader = new ProfileLoader(resolve(__dirname, '../..'));

  it('leaves the tle folder out of the solar-system profile', () => {
    vi.spyOn(console, 'log').mockImplementation(() => undefined);
    expect(loader.loadProfile('solar-system').excludeStaticDirs).toEqual(['tle']);
  });

  it('keeps the tle folder in the other profiles', () => {
    vi.spyOn(console, 'log').mockImplementation(() => undefined);
    for (const name of ['oss', 'offline', 'embed', 'companion']) {
      expect(loader.loadProfile(name).excludeStaticDirs).toBeUndefined();
    }
  });
});
