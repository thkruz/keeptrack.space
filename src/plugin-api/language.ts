/**
 * Current UI language: a read view, a change listener and the switch command (Plugin API 2.0, v14). Stable.
 *
 * Use these instead of the raw `i18next` instance: read `getLanguage()` for `Intl` formatting (`toLocaleString`,
 * `Intl.DisplayNames`, `Intl.RelativeTimeFormat`), re-render on `onLanguageChange`, and translate with `t7e` or
 * `pluginT7e`. The language list is `SUPPORTED_LOCALES`.
 *
 * Availability: the language service is part of the host and is always present. Before the detected language's
 * bundle has loaded, `getLanguage()` returns the detected code and strings fall back to English.
 */

import type { Disposable } from '@app/engine/core/disposable';
import { toDisposable } from '@app/engine/core/disposable';
import { EventBus } from '@app/engine/events/event-bus';
import { EventBusEvent } from '@app/engine/events/event-bus-events';
import { loadLocale, SUPPORTED_LOCALES } from '@app/locales/locales';
import i18next from 'i18next';

/** The active UI language as a BCP-47 tag (`'en'`, `'de'`, `'pt-BR'`). Never empty: `'en'` when none is set. */
export function getLanguage(): string {
  return i18next.language || 'en';
}

/**
 * Call `listener` with the new language tag each time the UI language changes, whoever changed it. Returns a handle
 * that stops the calls; track it with the plugin's `scope_.track` so it is released on teardown.
 */
export function onLanguageChange(listener: (language: string) => void): Disposable {
  const handler = (language: string) => listener(language);

  i18next.on('languageChanged', handler);

  return toDisposable(() => i18next.off('languageChanged', handler));
}

/**
 * Switch the UI language: loads its bundle, applies it, emits `EventBusEvent.languageChanged` and calls the
 * `onLanguageChange` listeners. Text already on screen re-renders only where a plugin listens; the built-in debug
 * menu reloads the page after switching. Rejects with `RangeError` for a code outside `SUPPORTED_LOCALES` (a regional
 * tag such as `'de-DE'` is accepted by its base code) and leaves the language unchanged.
 */
export async function setLanguage(code: string): Promise<void> {
  const base = code.split('-')[0];

  if (!SUPPORTED_LOCALES.some((locale) => locale.code === base)) {
    throw new RangeError(`Unsupported language "${code}"; use a code from SUPPORTED_LOCALES.`);
  }
  await loadLocale(code);
  await i18next.changeLanguage(code);
  EventBus.getInstance().emit(EventBusEvent.languageChanged, code);
}
