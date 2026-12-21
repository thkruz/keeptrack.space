import {
  EventBus,
  EventBusEvent,
  FeatureProviders,
  type IBottomIconConfig,
  type ICommandPaletteCommand,
  IconPlacement,
  type IKeyboardShortcut,
  KeepTrackPlugin,
  keepTrackApi,
  MenuMode,
  SoundNames,
  saveSettings,
  settingsManager,
  t7e,
  UtilityGroup,
  updateDisplaySettings,
} from '@keeptrack/plugin-api';
import dayNightPng from '@public/img/icons/day-night.png';

export class NightToggle extends KeepTrackPlugin {
  readonly id = 'NightToggle';
  dependencies_ = [];

  // Bridge to onBottomIconClick until base class wires up component callbacks
  bottomIconCallback = (): void => {
    this.onBottomIconClick();
  };

  getBottomIconConfig(): IBottomIconConfig {
    return {
      elementName: 'night-toggle-bottom-icon',
      label: 'Night Toggle',
      image: dayNightPng,
      menuMode: [MenuMode.DISPLAY, MenuMode.ALL],
      placement: IconPlacement.UTILITY_ONLY,
      utilityGroup: UtilityGroup.LAYER_TOGGLE,
    };
  }

  addJs(): void {
    super.addJs();

    // Earth URL presets (?earth=engineer and others) light the icon once the app is ready.
    FeatureProviders.setNightToggle({
      showSelected: () => this.setBottomIconToSelected(),
    });

    // The setting is persisted, so night mode may already be on at launch: light the icon to match.
    EventBus.getInstance().on(EventBusEvent.uiManagerFinal, () => {
      this.syncIconToSetting();
    });

    // Earth presets write the setting directly: follow it, play the matching sound and persist like on()/off().
    EventBus.getInstance().on(EventBusEvent.earthLookApplied, () => {
      keepTrackApi.getSoundManager()?.play(settingsManager.isDrawNightAsDay ? SoundNames.TOGGLE_ON : SoundNames.TOGGLE_OFF);
      this.syncIconToSetting();
      saveSettings();
    });
  }

  /** Light or dim the icon to match `settingsManager.isDrawNightAsDay` (no sound, no persist). */
  syncIconToSetting(): void {
    if (settingsManager.isDrawNightAsDay) {
      this.setBottomIconToSelected();
    } else {
      // A layer icon going dark must not close whatever side menu is open.
      this.setBottomIconToUnselected(false);
    }
  }

  getKeyboardShortcuts(): IKeyboardShortcut[] {
    return [
      {
        key: 'N',
        description: t7e('plugins.NightToggle.commandPalette.toggle'),
        callback: () => this.bottomMenuClicked(),
      },
    ];
  }

  getCommandPaletteCommands(): ICommandPaletteCommand[] {
    return [
      {
        id: 'NightToggle.toggle',
        label: t7e('plugins.NightToggle.commandPalette.toggle'),
        category: 'Display',
        shortcutHint: 'N',
        callback: () => this.bottomMenuClicked(),
      },
    ];
  }

  onBottomIconClick(): void {
    this.toggleNightMode();
  }

  toggleNightMode(): void {
    if (this.isMenuButtonActive) {
      this.on();
    } else {
      this.off();
    }
  }

  on(): void {
    keepTrackApi.getSoundManager()?.play(SoundNames.TOGGLE_ON);
    updateDisplaySettings({ isDrawNightAsDay: true });
    this.syncIconToSetting();
    // Persist and announce the change (the Graphics Menu mirrors it on saveSettings).
    saveSettings();
  }

  off(): void {
    keepTrackApi.getSoundManager()?.play(SoundNames.TOGGLE_OFF);
    updateDisplaySettings({ isDrawNightAsDay: false });
    this.syncIconToSetting();
    saveSettings();
  }
}

declare module '@keeptrack/plugin-api/internal' {
  interface PluginApiMap {
    NightToggle: NightToggle;
  }
}
