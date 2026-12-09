import { SatSelection } from '@app/app/ui/sat-selection';
import { SoundNames } from '@app/engine/audio/sounds';
import { CameraType } from '@app/engine/camera/camera-type';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { IBottomIconConfig, ICommandPaletteCommand, IKeyboardShortcut } from '@app/engine/plugins/core/plugin-capabilities';
import { EventBus, EventBusEvent, IconPlacement, KeepTrackPlugin, t7e, UtilityGroup } from '@keeptrack/plugin-api';
import globePng from '@public/img/icons/globe.png';

export class EarthCenteredView extends KeepTrackPlugin {
  readonly id = 'EarthCenteredView';
  dependencies_: string[] = [];
  optionalDependencies_ = [];

  getBottomIconConfig(): IBottomIconConfig {
    return {
      elementName: 'earth-centered-bottom-icon',
      label: 'Earth View',
      image: globePng,
      placement: IconPlacement.UTILITY_ONLY,
      utilityGroup: UtilityGroup.CAMERA_MODE,
    };
  }

  getKeyboardShortcuts(): IKeyboardShortcut[] {
    return [
      {
        key: '1',
        callback: () => this.bottomIconCallback(),
      },
    ];
  }

  getCommandPaletteCommands(): ICommandPaletteCommand[] {
    return [
      {
        id: 'EarthCenteredView.activate',
        label: t7e('plugins.EarthCenteredView.commandPalette.switch'),
        category: 'View',
        callback: () => this.bottomMenuClicked(),
      },
    ];
  }

  addJs(): void {
    super.addJs();

    // Keep icon state in sync with camera type
    EventBus.getInstance().on(EventBusEvent.updateLoop, () => {
      const isFixedToEarth = ServiceLocator.getMainCamera().cameraType === CameraType.FIXED_TO_EARTH;

      if (isFixedToEarth && !this.isMenuButtonActive) {
        this.setBottomIconToSelected();
      } else if (!isFixedToEarth && this.isMenuButtonActive) {
        // Icon sync only: the camera changed elsewhere, so leave the user's open menu alone.
        this.setBottomIconToUnselected(false);
      }
    });
  }

  bottomIconCallback = (): void => {
    SatSelection.getInstance().select(-1);
    ServiceLocator.getSoundManager()?.play(SoundNames.TOGGLE_ON);
    ServiceLocator.getMainCamera().cameraType = CameraType.FIXED_TO_EARTH;
    this.setBottomIconToSelected();
  };
}
