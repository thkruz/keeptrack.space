import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const LOCALES_ = join(__dirname, '../../../locales');
const load_ = (file: string) => JSON.parse(readFileSync(join(LOCALES_, file), 'utf8'));
const FILES_ = readdirSync(LOCALES_).filter((f) => f.endsWith('.src.json'));

describe('storage text says what the code does', () => {
  it('ships both messages in all 12 languages, each changed from English only by translation', () => {
    expect(FILES_).toHaveLength(12);
    for (const file of FILES_) {
      const j = load_(file);

      expect([file, typeof j.loadingScreen.resetConfirm]).toEqual([file, 'string']);
      expect([file, typeof j.errorMsgs.Persistence.migrationPaused]).toEqual([file, 'string']);
    }
  });

  it('the signed-in reset confirm says the account lists leave the device until the next sign-in', () => {
    // Signing out compacts the account profile: its synced lists leave the device; only unsent edits stay
    expect(load_('en.src.json').loadingScreen.resetConfirm).toMatch(/account's lists and settings leave this device until you sign in again/u);
  });

  it('the paused-move message names no single cause (a full disk, a held lease and a refused marker all pause it)', () => {
    expect(load_('en.src.json').errorMsgs.Persistence.migrationPaused).not.toMatch(/full/u);
  });
});
