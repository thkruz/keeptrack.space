import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { assertProfileMatch, baselinePath, bindBuildProfile, checkStoreMarker, compareOrRecord, storeDir } from './baseline-store';

describe('baseline store profiles', () => {
  let dir: string;
  const savedDir = process.env.KT_BASELINE_DIR;
  const savedProfile = process.env.KT_BASELINE_PROFILE;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'kt-baseline-test-'));
    process.env.KT_BASELINE_DIR = dir;
    delete process.env.KT_BASELINE_PROFILE;
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
    process.env.KT_BASELINE_DIR = savedDir;
    process.env.KT_BASELINE_PROFILE = savedProfile;
    if (savedDir === undefined) {
      delete process.env.KT_BASELINE_DIR;
    }
    if (savedProfile === undefined) {
      delete process.env.KT_BASELINE_PROFILE;
    }
  });

  const fakePage = (profile: string | null) => ({ evaluate: async () => profile }) as never;

  it('keeps one folder per profile and project', () => {
    expect(baselinePath('oss', 'chromium', 'chrome-topbar')).toBe(join(dir, 'oss', 'chromium', 'chrome-topbar.png'));
    expect(baselinePath('pro', 'phone', 'x')).toBe(join(dir, 'pro', 'phone', 'x.png'));
  });

  it('passes when the build and the store agree', () => {
    expect(assertProfileMatch('oss', 'oss')).toBe('oss');
    expect(assertProfileMatch('pro', undefined)).toBe('pro');
  });

  it('fails with a clear message when the build profile and the store profile differ', () => {
    expect(() => assertProfileMatch('oss', 'pro')).toThrow(/Profile mismatch: the build under test is "oss" but the baseline store is for "pro"/u);
  });

  it('fails when the build does not say which profile it is', () => {
    expect(() => assertProfileMatch(null, undefined)).toThrow(/Cannot tell which profile/u);
  });

  it('bindBuildProfile reads the running build and rejects KT_BASELINE_PROFILE of the other profile', async () => {
    await expect(bindBuildProfile(fakePage('oss'))).resolves.toBe('oss');
    process.env.KT_BASELINE_PROFILE = 'pro';
    await expect(bindBuildProfile(fakePage('oss'))).rejects.toThrow(/Profile mismatch/u);
  });

  it('refuses a store folder whose PROFILE marker names the other profile', () => {
    checkStoreMarker('oss');
    expect(readFileSync(join(storeDir('oss'), 'PROFILE'), 'utf8').trim()).toBe('oss');
    writeFileSync(join(storeDir('oss'), 'PROFILE'), 'pro\n');
    expect(() => checkStoreMarker('oss')).toThrow(/Profile mismatch/u);
  });

  it('compareOrRecord records into the profile folder of the bound build', async () => {
    await bindBuildProfile(fakePage('pro'));
    const info = { project: { name: 'chromium' }, annotations: [] as unknown[] } as never;
    const png = Buffer.from('not compared on first record');

    await expect(compareOrRecord(info, 'shot', png)).resolves.toBeNull();
    expect(existsSync(join(dir, 'pro', 'chromium', 'shot.png'))).toBe(true);
    expect(existsSync(join(dir, 'oss'))).toBe(false);
  });
});
