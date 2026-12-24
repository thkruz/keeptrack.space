import { readdirSync, readFileSync } from 'node:fs';
import { settingsManager } from '@app/engine/core/engine-settings';
import * as keys from '@app/engine/locales/keys';
import { getCopyrightNotice } from '@app/engine/utils/copyright-notice';
import { afterEach, describe, expect, it, vi } from 'vitest';

const dir = 'src/app/ui/splash-screen/locales';
const files = readdirSync(dir).filter((f) => f.endsWith('.src.json'));

describe('getCopyrightNotice', () => {
  const wasMobile = settingsManager.isMobileModeEnabled;

  afterEach(() => {
    settingsManager.isMobileModeEnabled = wasMobile;
    vi.restoreAllMocks();
  });

  it.each(files)('shows the current year on desktop and mobile in %s', (file) => {
    const { copyright } = JSON.parse(readFileSync(`${dir}/${file}`, 'utf8'));

    vi.spyOn(keys, 't7e').mockImplementation(((key: string) => copyright[key.split('.')[1]]) as typeof keys.t7e);

    for (const isMobile of [false, true]) {
      settingsManager.isMobileModeEnabled = isMobile;
      const notice = getCopyrightNotice(new Date(2031, 5, 1));

      expect(notice).toContain('© 2031 Kruczek Labs LLC');
      expect(notice).not.toContain('2025');
    }
  });
});
