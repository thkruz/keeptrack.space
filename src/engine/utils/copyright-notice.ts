import { settingsManager } from '@app/engine/core/engine-settings';
import { t7e } from '@app/engine/locales/keys';

const withYear = (notice: string, now: Date): string => notice.replace(/© ?\d{4}/u, `© ${now.getFullYear()}`);

/** Copyright notice in the current language, always with the current year (the locale files hold a fixed one). */
export const getCopyrightNotice = (now = new Date()): string => {
  if (settingsManager.legalLines) {
    return getCopyrightLines(now).join('<br>');
  }
  const notice = settingsManager.isMobileModeEnabled ? t7e('copyright.noticeMobile') : t7e('copyright.notice');

  return withYear(notice, now);
};

/** The same notice as one entry per statement, without the line breaks that are placed by hand for the phone text. */
export const getCopyrightLines = (now = new Date()): string[] =>
  settingsManager.legalLines?.map((line) => withYear(line, now)) ?? withYear(t7e('copyright.notice'), now).split('<br>');

/** The copyright lines and the license of the engine libraries. A product with its own lines shows only those. */
export const getEngineLegalLines = (now = new Date()): string[] =>
  settingsManager.legalLines ? getCopyrightLines(now) : [...getCopyrightLines(now), t7e('loadingScreen.engineLicense')];
