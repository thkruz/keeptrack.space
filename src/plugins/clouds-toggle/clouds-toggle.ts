import {
  EventBus,
  EventBusEvent,
  type IBottomIconConfig,
  type ICommandPaletteCommand,
  IconPlacement,
  type IKeyboardShortcut,
  KeepTrackPlugin,
  keepTrackApi,
  SoundNames,
  settingsManager,
  t7e,
  UtilityGroup,
  updateDisplaySettings,
} from '@keeptrack/plugin-api';
import cloudPng from '@public/img/icons/cloud.png';

export class CloudsToggle extends KeepTrackPlugin {
  readonly id = 'CloudsToggle';
  dependencies_ = [];

  bottomIconCallback = (): void => {
    this.onBottomIconClick();
  };

  getBottomIconConfig(): IBottomIconConfig {
    return {
      elementName: 'clouds-toggle-bottom-icon',
      label: 'Clouds',
      image: cloudPng,
      placement: IconPlacement.UTILITY_ONLY,
      utilityGroup: UtilityGroup.LAYER_TOGGLE,
    };
  }

  addJs(): void {
    super.addJs();

    // Sync button state with the setting at launch - clouds may already be on
    EventBus.getInstance().on(EventBusEvent.uiManagerFinal, () => {
      if (settingsManager.isDrawCloudsMap) {
        this.setBottomIconToSelected();
      }
    });
    // An Earth preset changes the setting directly; without this the next toggle repeats the state it already has.
    EventBus.getInstance().on(EventBusEvent.earthLookApplied, () => {
      if (settingsManager.isDrawCloudsMap) {
        this.setBottomIconToSelected();
      } else {
        this.setBottomIconToUnselected(false);
      }
    });
  }

  getKeyboardShortcuts(): IKeyboardShortcut[] {
    return [
      {
        key: 'c',
        callback: () => this.bottomMenuClicked(),
      },
    ];
  }

  getCommandPaletteCommands(): ICommandPaletteCommand[] {
    return [
      {
        id: 'CloudsToggle.toggle',
        label: t7e('plugins.CloudsToggle.commandPalette.toggle'),
        category: 'Display',
        shortcutHint: 'c',
        callback: () => this.bottomMenuClicked(),
      },
    ];
  }

  onBottomIconClick(): void {
    if (this.isMenuButtonActive) {
      keepTrackApi.getSoundManager()?.play(SoundNames.TOGGLE_ON);
      updateDisplaySettings({ isDrawCloudsMap: true });
      this.setBottomIconToSelected();
    } else {
      keepTrackApi.getSoundManager()?.play(SoundNames.TOGGLE_OFF);
      updateDisplaySettings({ isDrawCloudsMap: false });
      this.setBottomIconToUnselected();
    }
  }
}
