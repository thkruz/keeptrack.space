import { SatSelection } from '@app/app/ui/sat-selection';
import { SoundNames } from '@app/engine/audio/sounds';
import { CameraType } from '@app/engine/camera/camera-type';
import { FocusTarget } from '@app/engine/core/focus-target';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { IBottomIconConfig, ICommandPaletteCommand, IKeyboardShortcut } from '@app/engine/plugins/core/plugin-capabilities';
import { EventBus, EventBusEvent, IconPlacement, KeepTrackPlugin, MenuMode, ToastMsgType, t7e, UtilityGroup } from '@keeptrack/plugin-api';
import satelliteAltPng from '@public/img/icons/satellite-alt.png';

export class SatelliteEciView extends KeepTrackPlugin {
  readonly id = 'SatelliteEciView';
  dependencies_ = [];

  menuMode: MenuMode[] = [MenuMode.ALL];

  isRequireSatelliteSelected = true;
  isIconDisabledOnLoad = true;

  getBottomIconConfig(): IBottomIconConfig {
    return {
      elementName: 'satellite-eci-bottom-icon',
      label: 'Satellite ECI View',
      image: satelliteAltPng,
      placement: IconPlacement.UTILITY_ONLY,
      utilityGroup: UtilityGroup.CAMERA_MODE,
    };
  }

  getKeyboardShortcuts(): IKeyboardShortcut[] {
    return [
      {
        key: '3',
        callback: () => this.bottomIconCallback(),
      },
    ];
  }

  getCommandPaletteCommands(): ICommandPaletteCommand[] {
    return [
      {
        id: 'SatelliteEciView.activate',
        label: t7e('plugins.SatelliteEciView.commandPalette.activate'),
        category: 'View',
        callback: () => this.bottomMenuClicked(),
      },
    ];
  }

  addJs(): void {
    super.addJs();

    EventBus.getInstance().on(EventBusEvent.updateLoop, () => {
      const isFixedToSatEci = ServiceLocator.getMainCamera().cameraType === CameraType.FIXED_TO_SAT_ECI;

      if (isFixedToSatEci && !this.isIconDisabled) {
        this.setBottomIconToSelected();
      } else if (!isFixedToSatEci && this.isMenuButtonActive) {
        // Icon sync only: the camera changed elsewhere, so leave the user's open menu alone.
        this.setBottomIconToUnselected(false);
      }
    });
  }

  bottomIconCallback = (): void => {
    if (FocusTarget.getInstance().primaryId === -1) {
      ServiceLocator.getUiManager().toast(t7e('errorMsgs.SelectSatelliteFirst'), ToastMsgType.serious, true);
      this.shakeBottomIcon();

      return;
    }

    if (ServiceLocator.getMainCamera().cameraType === CameraType.FIXED_TO_SAT_ECI) {
      // Ignore if already in ECI view
      return;
    }

    ServiceLocator.getSoundManager()?.play(SoundNames.TOGGLE_ON);
    ServiceLocator.getMainCamera().cameraType = CameraType.FIXED_TO_SAT_ECI;
    SatSelection.getInstance().select(FocusTarget.getInstance().primaryId); // Force update of selected satellite to update camera delegate
    this.setBottomIconToSelected();
  };
}
