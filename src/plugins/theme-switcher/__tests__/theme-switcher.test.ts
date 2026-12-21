import { PluginRegistry } from '@app/engine/core/plugin-registry';
import { EventBus } from '@app/engine/events/event-bus';
import { EventBusEvent } from '@app/engine/events/event-bus-events';
import { PersistenceManager, StorageKey } from '@app/engine/utils/persistence-manager';
import { StatusBar } from '@app/plugins/status-bar/status-bar';
import { applyTheme, nextTheme, THEME_ATTRIBUTE, THEME_NIGHT_LIGHTS_GAIN } from '@app/plugins/theme-switcher/theme';
import { ThemeSwitcher } from '@app/plugins/theme-switcher/theme-switcher';
import { applyPersistedSetting, PERSISTED_SETTINGS_TABLE } from '@app/settings/persisted-settings-table';
import { SettingsManager } from '@app/settings/settings';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { standardPluginSuite } from '@test/generic-tests';
import { readFileSync } from 'fs';
import { resolve } from 'path';
import { vi } from 'vitest';

describe('ThemeSwitcher', () => {
  beforeEach(() => {
    setupStandardEnvironment();
  });

  standardPluginSuite(ThemeSwitcher, 'ThemeSwitcher');
});

describe('theme helpers', () => {
  it('applies a theme to the root element', () => {
    applyTheme('light');
    expect(document.documentElement.getAttribute(THEME_ATTRIBUTE)).toBe('light');
    applyTheme('night-vision');
    expect(document.documentElement.getAttribute(THEME_ATTRIBUTE)).toBe('night-vision');
  });

  it('cycles through all five themes and wraps', () => {
    expect(nextTheme('graphite')).toBe('light');
    expect(nextTheme('light')).toBe('high-contrast');
    expect(nextTheme('high-contrast')).toBe('night-vision');
    expect(nextTheme('night-vision')).toBe('christmas');
    expect(nextTheme('christmas')).toBe('graphite');
  });

  it('brightens the night-side city lights only for the Christmas theme', () => {
    expect(THEME_NIGHT_LIGHTS_GAIN.christmas).toBeGreaterThan(1);
    expect(THEME_NIGHT_LIGHTS_GAIN.graphite).toBe(1);
    expect(THEME_NIGHT_LIGHTS_GAIN['night-vision']).toBe(1);
  });
});

describe('ThemeSwitcher behaviour', () => {
  let plugin: ThemeSwitcher;

  beforeEach(() => {
    setupStandardEnvironment();
    StatusBar.resetForTests();
    localStorage.clear();
    SettingsManager.armPersistence();
    settingsManager.theme = 'graphite';
    plugin = new ThemeSwitcher();
    plugin.init();
    EventBus.getInstance().emit(EventBusEvent.uiManagerInit);
    EventBus.getInstance().emit(EventBusEvent.uiManagerFinal);
  });

  afterEach(() => {
    applyTheme('graphite');
    vi.restoreAllMocks();
  });

  it('applies the theme at startup from the setting', () => {
    settingsManager.theme = 'high-contrast';
    EventBus.getInstance().emit(EventBusEvent.uiManagerFinal);
    expect(document.documentElement.getAttribute(THEME_ATTRIBUTE)).toBe('high-contrast');
  });

  it.each([
    ['?santa=follow', true, 'christmas'],
    ['?santa=follow', false, 'light'],
    ['?santa=1', true, 'light'],
    ['', true, 'light'],
  ] as const)('uses a temporary Christmas theme for %s with Santa loaded=%s', (query, loaded, expected) => {
    const original = window.location.href;
    const preserve = vi.spyOn(SettingsManager, 'preserveSettings').mockImplementation(() => undefined);
    const lookup = PluginRegistry.getPluginById.bind(PluginRegistry);

    vi.spyOn(PluginRegistry, 'getPluginById').mockImplementation((id) => (id === 'SantaTrackerPlugin' ? (loaded ? ({} as never) : null) : lookup(id)));
    try {
      window.history.replaceState({}, '', '/' + query);
      settingsManager.theme = 'light';
      EventBus.getInstance().emit(EventBusEvent.uiManagerFinal);
      expect(plugin.theme).toBe(expected);
      expect(document.documentElement.getAttribute(THEME_ATTRIBUTE)).toBe(expected);
      expect(settingsManager.themeNightLightsGain).toBe(THEME_NIGHT_LIGHTS_GAIN[expected]);
      expect(settingsManager.theme).toBe('light');
      expect(preserve).not.toHaveBeenCalled();
      plugin.setTheme('night-vision');
      expect(plugin.theme).toBe('night-vision');
      expect(document.documentElement.getAttribute(THEME_ATTRIBUTE)).toBe('night-vision');
    } finally {
      window.history.replaceState({}, '', original);
    }
  });

  it('setTheme applies, updates the setting and saves it', () => {
    const preserve = vi.spyOn(SettingsManager, 'preserveSettings').mockImplementation(() => undefined);

    plugin.setTheme('light');
    expect(preserve).toHaveBeenCalledTimes(1);
    expect(settingsManager.theme).toBe('light');
    expect(document.documentElement.getAttribute(THEME_ATTRIBUTE)).toBe('light');
  });

  it('ignores an unknown theme id', () => {
    plugin.setTheme('neon' as never);
    expect(settingsManager.theme).toBe('graphite');
  });

  it('round-trips through the persisted settings table, falling back to graphite on bad data', () => {
    const entry = PERSISTED_SETTINGS_TABLE.find((e) => e.key === StorageKey.SETTINGS_THEME);

    expect(entry).toBeDefined();
    settingsManager.theme = 'night-vision';
    expect(entry?.serialize(settingsManager)).toBe('night-vision');
    applyPersistedSetting(settingsManager, StorageKey.SETTINGS_THEME, 'light');
    expect(settingsManager.theme).toBe('light');
    applyPersistedSetting(settingsManager, StorageKey.SETTINGS_THEME, 'bogus');
    expect(settingsManager.theme).toBe('graphite');
  });

  it('offers one palette command per theme except the active one', () => {
    const available = plugin.getCommandPaletteCommands().filter((c) => c.isAvailable?.() ?? true);

    expect(plugin.getCommandPaletteCommands()).toHaveLength(5);
    expect(available.map((c) => c.id)).toEqual(['ThemeSwitcher.light', 'ThemeSwitcher.high-contrast', 'ThemeSwitcher.night-vision', 'ThemeSwitcher.christmas']);
  });

  it('a palette command switches the theme', () => {
    plugin
      .getCommandPaletteCommands()
      .find((c) => c.id === 'ThemeSwitcher.night-vision')
      ?.callback();
    expect(settingsManager.theme).toBe('night-vision');
    expect(
      plugin
        .getCommandPaletteCommands()
        .find((c) => c.id === 'ThemeSwitcher.night-vision')
        ?.isAvailable?.()
    ).toBe(false);
  });

  it('the status-bar item shows the theme name and cycles on click', () => {
    const item = plugin.getStatusBarItems()[0];

    expect(item.text).toBe(plugin.themeName('graphite'));
    item.onClick?.();
    expect(settingsManager.theme).toBe('light');
    expect(item.text).toBeDefined();
  });
});

describe('night vision canvas filter', () => {
  const css = readFileSync(resolve(__dirname, '../../../../public/css/design-tokens.css'), 'utf8');

  it('styles the WebGL canvas, flags and switch knobs only under the night-vision attribute', () => {
    const rule = css.split('}').find((block) => block.includes('#keeptrack-canvas') && block.includes('night-vision'));

    expect(rule).toBeDefined();
    expect(rule).toContain(`html[${THEME_ATTRIBUTE}="night-vision"] #keeptrack-canvas`);
    expect(rule).toContain('.country-flag');
    expect(rule).toContain('.lever::after');
    expect(rule).toContain('feColorMatrix');
  });

  it('toggling night vision on and off sets then restores the root attribute', () => {
    applyTheme('graphite');
    applyTheme('night-vision');
    expect(document.documentElement.getAttribute(THEME_ATTRIBUTE)).toBe('night-vision');
    applyTheme('graphite');
    expect(document.documentElement.getAttribute(THEME_ATTRIBUTE)).toBe('graphite');
  });
});
