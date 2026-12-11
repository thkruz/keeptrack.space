import { UI_THEME_IDS, type UiThemeId } from '@keeptrack/plugin-api';

/** Attribute on the root element that selects a token set in public/css/design-tokens.css. */
export const THEME_ATTRIBUTE = 'data-kt-theme';

/** Value of the `theme-color` meta tag (browser chrome) per theme. */
const THEME_COLORS: Record<UiThemeId, string> = {
  graphite: '#16191d',
  light: '#f3f4f6',
  'high-contrast': '#000000',
  'night-vision': '#000000',
  christmas: '#0b1a12',
};

/**
 * Extra gain on the Earth's night-side city lights per theme (1 = none). The Christmas theme
 * brightens them so the dark hemisphere glows like a lit-up town.
 */
export const THEME_NIGHT_LIGHTS_GAIN: Record<UiThemeId, number> = {
  graphite: 1,
  light: 1,
  'high-contrast': 1,
  'night-vision': 1,
  christmas: 1.8,
};

export const isThemeId = (value: unknown): value is UiThemeId => UI_THEME_IDS.includes(value as UiThemeId);

/** Next theme in the cycle order; an unknown id restarts at the first. */
export const nextTheme = (current: UiThemeId): UiThemeId => UI_THEME_IDS[(UI_THEME_IDS.indexOf(current) + 1) % UI_THEME_IDS.length];

/** Put a theme on the document. Idempotent; touches the DOM only when the value changes. */
export const applyTheme = (theme: UiThemeId): void => {
  const root = document.documentElement;

  if (root.getAttribute(THEME_ATTRIBUTE) !== theme) {
    root.setAttribute(THEME_ATTRIBUTE, theme);
  }
  const meta = document.querySelector('meta[name="theme-color"]');

  if (meta && meta.getAttribute('content') !== THEME_COLORS[theme]) {
    meta.setAttribute('content', THEME_COLORS[theme]);
  }
};
