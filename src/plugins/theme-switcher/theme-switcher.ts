import {
  EventBus,
  EventBusEvent,
  type ICommandPaletteCommand,
  type IStatusBarItem,
  type IStatusBarItemHandle,
  isPluginLoaded,
  KeepTrackPlugin,
  saveSettings,
  settingsManager,
  t7e,
  UI_THEME_IDS,
  type UiThemeId,
  updateDisplaySettings,
} from '@keeptrack/plugin-api';
import { registerAccountKeyApplier, StorageKey } from '@keeptrack/plugin-api/storage';
import { applyTheme, isThemeId, nextTheme, THEME_NIGHT_LIGHTS_GAIN } from './theme';

/** Locale key suffix per theme. */
const THEME_KEYS: Record<UiThemeId, string> = {
  graphite: 'graphite',
  light: 'light',
  'high-contrast': 'highContrast',
  'night-vision': 'nightVision',
  christmas: 'christmas',
};

const l = (key: string): string => t7e(`plugins.ThemeSwitcher.${key}` as Parameters<typeof t7e>[0]);

/**
 * Colour themes for the interface: graphite (default), light, high contrast, red night vision and Christmas.
 * The choice is `settingsManager.theme`, saved with the other settings. A status-bar item shows
 * the theme and cycles it on click; the command palette has one command per other theme.
 */
declare module '@keeptrack/plugin-api/internal' {
  interface PluginApiMap {
    ThemeSwitcher: ThemeSwitcher;
  }
}

export class ThemeSwitcher extends KeepTrackPlugin {
  readonly id = 'ThemeSwitcher';
  /** Offers the `theme` capability to other plugins; absent while this plugin is not loaded. */
  protected readonly themeCapability_ = this.scope_.provideCapability(
    'theme',
    ((p) => ({
      get theme(): string {
        return p.theme;
      },
      setTheme: (theme: string) => p.setTheme(theme as UiThemeId),
    }))(this)
  );

  dependencies_: string[] = [];

  // Keep the announcement's theme out of account sync and unrelated settings saves.
  private isSantaVisit_ = false;
  private itemHandle_: IStatusBarItemHandle | null = null;

  get theme(): UiThemeId {
    if (this.isSantaVisit_) {
      return 'christmas';
    }

    return isThemeId(settingsManager.theme) ? settingsManager.theme : 'graphite';
  }

  /** Display name of a theme in the current language. */
  themeName(theme: UiThemeId): string {
    return l(`themes.${THEME_KEYS[theme]}`);
  }

  addJs(): void {
    super.addJs();

    // Settings are loaded before plugins init; re-apply once the UI exists in case an account sync changed it.
    EventBus.getInstance().on(EventBusEvent.uiManagerFinal, () => {
      this.isSantaVisit_ = new URLSearchParams(window.location.search).get('santa') === 'follow' && isPluginLoaded('SantaTrackerPlugin');
      this.apply_(this.theme);
    });
    // A profile switch or account sync changed the stored theme: the settings menu sets the value, this restyles the page (and label)
    registerAccountKeyApplier(StorageKey.SETTINGS_THEME, () => this.apply_(this.theme), 'theme-style');
  }

  /** Apply a theme, save the choice and refresh the status-bar label. */
  setTheme(theme: UiThemeId): void {
    if (!isThemeId(theme)) {
      return;
    }
    this.isSantaVisit_ = false;
    updateDisplaySettings({ theme: theme });
    saveSettings();
    this.apply_(theme);
  }

  /** Switch to the next theme in the list. */
  cycleTheme(): void {
    this.setTheme(nextTheme(this.theme));
  }

  getCommandPaletteCommands(): ICommandPaletteCommand[] {
    return UI_THEME_IDS.map((theme) => ({
      id: `ThemeSwitcher.${theme}`,
      label: `${l('commandPalette.prefix')}: ${this.themeName(theme)}`,
      category: 'View',
      keywords: ['theme', 'colour', 'color', 'dark', 'appearance', 'night vision', 'contrast'],
      callback: () => this.setTheme(theme),
      isAvailable: () => this.theme !== theme,
    }));
  }

  getStatusBarItems(): IStatusBarItem[] {
    return [
      {
        id: 'ThemeSwitcher.theme',
        name: l('statusBar.name'),
        alignment: 'right',
        priority: -50,
        text: this.themeName(this.theme),
        tooltip: l('statusBar.tooltip'),
        onClick: () => this.cycleTheme(),
        update: (item) => this.syncItem_(item),
      },
    ];
  }

  private apply_(theme: UiThemeId): void {
    applyTheme(theme);
    // Runtime only (never saved): the renderer multiplies earthNightBrightness by it.
    updateDisplaySettings({ themeNightLightsGain: THEME_NIGHT_LIGHTS_GAIN[theme] });
    if (this.itemHandle_) {
      this.syncItem_(this.itemHandle_);
    }
  }

  /** The status bar calls this once a second and at mount, which also hands over the item handle. */
  private syncItem_(item: IStatusBarItemHandle): void {
    this.itemHandle_ = item;
    item.setText(this.themeName(this.theme));
  }
}
