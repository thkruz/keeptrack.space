import { settingsManager } from '@app/engine/core/engine-settings';
import { t7e } from '@app/engine/locales/keys';

/** Copyright notice in the current language, always with the current year (the locale files hold a fixed one). */
export const getCopyrightNotice = (now = new Date()): string => {
  const notice = settingsManager.isMobileModeEnabled ? t7e('copyright.noticeMobile') : t7e('copyright.notice');

  return notice.replace(/© ?\d{4}/u, `© ${now.getFullYear()}`);
};
