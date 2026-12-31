import { readdirSync, readFileSync } from 'node:fs';
import { settingsManager } from '@app/engine/core/engine-settings';
import * as keys from '@app/engine/locales/keys';
import { getCopyrightLines, getCopyrightNotice, getEngineLegalLines } from '@app/engine/utils/copyright-notice';
import { afterEach, describe, expect, it, vi } from 'vitest';

const dir = 'src/app/ui/splash-screen/locales';
const files = readdirSync(dir).filter((f) => f.endsWith('.src.json'));

describe('getCopyrightNotice', () => {
  const wasMobile = settingsManager.isMobileModeEnabled;

  afterEach(() => {
    settingsManager.isMobileModeEnabled = wasMobile;
    settingsManager.legalLines = null;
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

      const lines = getCopyrightLines(new Date(2031, 5, 1));

      // Pro has 3 statements and the public version up to 5
      expect(lines.length).toBeGreaterThanOrEqual(3);
      expect(lines.join('')).not.toContain('<br');
      expect(lines.at(-1)).toContain('© 2031 Kruczek Labs LLC');
    }
  });

  it('shows only the lines of a product with its own terms, with the current year', () => {
    const now = new Date(2031, 5, 1);
    const own = ['Example App © 2031 Example LLC', 'All rights reserved.'];

    settingsManager.legalLines = ['Example App © 2026 Example LLC', 'All rights reserved.'];
    for (const isMobile of [false, true]) {
      settingsManager.isMobileModeEnabled = isMobile;
      expect(getCopyrightNotice(now)).toBe(own.join('<br>'));
    }
    expect(getCopyrightLines(now)).toEqual(own);
    expect(getEngineLegalLines(now)).toEqual(own);
  });

  it('adds the license of the engine libraries to the built-in lines', () => {
    expect(getEngineLegalLines()).toHaveLength(getCopyrightLines().length + 1);
  });
});
