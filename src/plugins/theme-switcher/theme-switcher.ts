import { EventBus } from '@app/engine/events/event-bus';
import { EventBusEvent } from '@app/engine/events/event-bus-events';
import { t7e } from '@app/engine/locales/keys';
import { KeepTrackPlugin } from '@app/engine/plugins/base-plugin';
import { ICommandPaletteCommand, IStatusBarItem, IStatusBarItemHandle } from '@app/engine/plugins/core/plugin-capabilities';
import { SettingsManager } from '@app/settings/settings';
import { UI_THEME_IDS, UiThemeId } from '@app/settings/ui-settings';
import { applyTheme, isThemeId, nextTheme } from './theme';

/** Locale key suffix per theme. */
const THEME_KEYS: Record<UiThemeId, string> = {
  graphite: 'graphite',
  light: 'light',
  'high-contrast': 'highContrast',
  'night-vision': 'nightVision',
};

const l = (key: string): string => t7e(`plugins.ThemeSwitcher.${key}` as Parameters<typeof t7e>[0]);

/**
 * Colour themes for the interface: graphite (default), light, high contrast and red night vision.
 * The choice is `settingsManager.theme`, saved with the other settings. A status-bar item shows
 * the theme and cycles it on click; the command palette has one command per other theme.
 */
export class ThemeSwitcher extends KeepTrackPlugin {
  readonly id = 'ThemeSwitcher';
  dependencies_: string[] = [];

  private itemHandle_: IStatusBarItemHandle | null = null;

  get theme(): UiThemeId {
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
      this.apply_(this.theme);
    });
  }

  /** Apply a theme, save the choice and refresh the status-bar label. */
  setTheme(theme: UiThemeId): void {
    if (!isThemeId(theme)) {
      return;
    }
    settingsManager.theme = theme;
    SettingsManager.preserveSettings();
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
