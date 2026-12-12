/**
 * /////////////////////////////////////////////////////////////////////////////
 *
 * https://keeptrack.space
 *
 * @Copyright (C) 2025 Kruczek Labs LLC
 *
 * KeepTrack is free software: you can redistribute it and/or modify it under the
 * terms of the GNU Affero General Public License as published by the Free Software
 * Foundation, either version 3 of the License, or (at your option) any later version.
 *
 * KeepTrack is distributed in the hope that it will be useful, but WITHOUT ANY WARRANTY;
 * without even the implied warranty of MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.
 * See the GNU Affero General Public License for more details.
 *
 * You should have received a copy of the GNU Affero General Public License along with
 * KeepTrack. If not, see <http://www.gnu.org/licenses/>.
 *
 * /////////////////////////////////////////////////////////////////////////////
 */

import { settingsManager } from '@app/engine/core/engine-settings';
import { KeyboardShortcutRegistry } from '@app/engine/core/keyboard-shortcut-registry';
import { t7e } from '@app/engine/locales/keys';
import { IHelpConfig, IHelpImage, IHelpSection, IHelpShortcut } from '../../core/plugin-capabilities';

/**
 * Resolve a help-image path against the install directory unless it is
 * already absolute.
 */
const resolveImageSrc_ = (src: string): string => {
  if (/^(?:https?:)?\//u.test(src)) {
    return src;
  }

  // settingsManager is a global that may not exist in test environments
  const installDirectory = typeof settingsManager !== 'undefined' ? (settingsManager?.installDirectory ?? '') : '';

  return `${installDirectory}${src}`;
};

const buildImageHtml_ = (image: IHelpImage): string => {
  const caption = image.caption ? `<figcaption>${image.caption}</figcaption>` : '';

  return `<figure class="help-figure"><button type="button" class="help-figure-zoom" aria-haspopup="dialog" aria-label="${image.alt}"><img src="${resolveImageSrc_(image.src)}" alt="${image.alt}" loading="lazy" /></button>${caption}</figure>`;
};

const buildSectionHtml_ = (section: IHelpSection): string => {
  const heading = section.heading ? `<h3 class="help-section-heading">${section.heading}</h3>` : '';
  const image = section.image ? buildImageHtml_(section.image) : '';

  return `<section class="help-section">${heading}<div class="help-section-content">${section.content}</div>${image}</section>`;
};

const buildTipsHtml_ = (tips: string[]): string => {
  const items = tips.map((tip) => `<li>${tip}</li>`).join('');

  return `<section class="help-section help-tips"><h3 class="help-section-heading">${t7e('help.tips')}</h3><ul class="help-tips-list">${items}</ul></section>`;
};

const buildShortcutsHtml_ = (shortcuts: IHelpShortcut[]): string => {
  const rows = shortcuts
    .map((shortcut) => {
      const keys = shortcut.keys.map((key) => `<kbd>${key}</kbd>`).join('<span class="help-kbd-plus">+</span>');

      return `<div class="help-shortcut-row"><span class="help-shortcut-keys">${keys}</span><span class="help-shortcut-desc">${shortcut.description}</span></div>`;
    })
    .join('');

  return `<section class="help-section help-shortcuts"><h3 class="help-section-heading">${t7e('help.keyboardShortcuts')}</h3>${rows}</section>`;
};

/**
 * The shortcuts to show for a plugin: every binding it actually registered
 * (so the help can never name a key the plugin does not own), followed by any
 * hand-written entries for keys the registry does not know about, such as
 * Esc or Enter inside a modal. A hand-written entry whose chord matches a
 * registered one is dropped as a duplicate.
 */
export const resolveHelpShortcuts = (config: IHelpConfig, pluginId?: string): IHelpShortcut[] => {
  const registered = pluginId ? KeyboardShortcutRegistry.getForPlugin(pluginId) : [];
  const resolved: IHelpShortcut[] = registered
    .filter((entry) => entry.shortcut.description)
    .map((entry) => ({ keys: KeyboardShortcutRegistry.formatShortcutKeys(entry.shortcut), description: entry.shortcut.description! }));
  const seen = new Set(resolved.map((shortcut) => shortcut.keys.join('+').toLowerCase()));

  for (const shortcut of config.shortcuts ?? []) {
    const chord = shortcut.keys.join('+').toLowerCase();
    /*
     * A hand-written bare uppercase letter (['N']) is the registry's Shift+N, which now
     * renders with its implied Shift; treat both spellings as the same chord.
     */
    const lastKey = shortcut.keys[shortcut.keys.length - 1] ?? '';
    const impliedShiftChord = /^[A-Z]$/u.test(lastKey) && !shortcut.keys.includes('Shift') ? [...shortcut.keys.slice(0, -1), 'Shift', lastKey].join('+').toLowerCase() : chord;

    if (!seen.has(chord) && !seen.has(impliedShiftChord)) {
      seen.add(chord);
      resolved.push(shortcut);
    }
  }

  return resolved;
};

/** True when the config only defines a legacy `body` (no structured content at all). */
const isLegacyHelpConfig_ = (config: IHelpConfig, shortcutList: unknown[]): boolean => !config.sections && !config.tips && !config.shortcuts && shortcutList.length === 0;

/** Tips HTML, or an empty string when there are no tips. */
const buildOptionalTipsHtml_ = (tips: IHelpConfig['tips']): string => (tips && tips.length > 0 ? buildTipsHtml_(tips) : '');

/**
 * Build the HTML for a help dialog from a structured help config.
 *
 * Legacy configs that only define `body` are passed through unchanged so
 * existing plugins keep rendering exactly as before. When `pluginId` is given,
 * the shortcuts section is derived from the registry (see
 * {@link resolveHelpShortcuts}).
 */
export const buildHelpHtml = (config: IHelpConfig, pluginId?: string): string => {
  const shortcutList = resolveHelpShortcuts(config, pluginId);

  if (isLegacyHelpConfig_(config, shortcutList)) {
    return config.body ?? '';
  }

  const sections = (config.sections ?? []).map(buildSectionHtml_).join('');
  const tips = buildOptionalTipsHtml_(config.tips);
  const shortcuts = shortcutList.length > 0 ? buildShortcutsHtml_(shortcutList) : '';

  return `<div class="help-rich">${sections}${tips}${shortcuts}</div>`;
};
