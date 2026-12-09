import { SoundNames } from '@app/engine/audio/sounds';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { IBottomIconConfig, ICommandPaletteCommand, IKeyboardShortcut } from '@app/engine/plugins/core/plugin-capabilities';
import { EventBus, EventBusEvent, IconPlacement, KeepTrackPlugin, t7e, UtilityGroup } from '@keeptrack/plugin-api';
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
      ServiceLocator.getSoundManager()?.play(SoundNames.TOGGLE_ON);
      settingsManager.isDrawCloudsMap = true;
      this.setBottomIconToSelected();
    } else {
      ServiceLocator.getSoundManager()?.play(SoundNames.TOGGLE_OFF);
      settingsManager.isDrawCloudsMap = false;
      this.setBottomIconToUnselected();
    }
  }
}
