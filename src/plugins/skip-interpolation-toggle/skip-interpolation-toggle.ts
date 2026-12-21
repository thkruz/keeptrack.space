import {
  type IBottomIconConfig,
  type ICommandPaletteCommand,
  IconPlacement,
  KeepTrackPlugin,
  keepTrackApi,
  MenuMode,
  SoundNames,
  t7e,
  UtilityGroup,
  updateDisplaySettings,
} from '@keeptrack/plugin-api';
import toasterPng from '@public/img/icons/toaster.png';

export class SkipInterpolationToggle extends KeepTrackPlugin {
  readonly id = 'SkipInterpolationToggle';
  dependencies_ = [];

  bottomIconCallback = (): void => {
    this.onBottomIconClick();
  };

  getBottomIconConfig(): IBottomIconConfig {
    return {
      elementName: 'skip-interpolation-toggle-bottom-icon',
      label: 'Skip Interp',
      image: toasterPng,
      menuMode: [MenuMode.DISPLAY, MenuMode.ALL],
      placement: IconPlacement.UTILITY_ONLY,
      utilityGroup: UtilityGroup.SETTINGS_TOGGLE,
    };
  }

  getCommandPaletteCommands(): ICommandPaletteCommand[] {
    return [
      {
        id: 'SkipInterpolationToggle.toggle',
        label: t7e('plugins.SkipInterpolationToggle.commandPalette.toggle'),
        category: 'Display',
        callback: () => this.bottomMenuClicked(),
      },
    ];
  }

  onBottomIconClick(): void {
    if (this.isMenuButtonActive) {
      keepTrackApi.getSoundManager()?.play(SoundNames.TOGGLE_ON);
      updateDisplaySettings({ isSkipTleInterpolation: true });
      this.setBottomIconToSelected();
    } else {
      keepTrackApi.getSoundManager()?.play(SoundNames.TOGGLE_OFF);
      updateDisplaySettings({ isSkipTleInterpolation: false });
      this.setBottomIconToUnselected();
    }
  }
}
