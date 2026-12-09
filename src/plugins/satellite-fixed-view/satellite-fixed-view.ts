import { SatSelection } from '@app/app/ui/sat-selection';
import { SoundNames } from '@app/engine/audio/sounds';
import { CameraType } from '@app/engine/camera/camera-type';
import { FocusTarget } from '@app/engine/core/focus-target';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { IBottomIconConfig, ICommandPaletteCommand, IKeyboardShortcut } from '@app/engine/plugins/core/plugin-capabilities';
import { EventBus, EventBusEvent, IconPlacement, KeepTrackPlugin, MenuMode, ToastMsgType, t7e, UtilityGroup } from '@keeptrack/plugin-api';
import satelliteAltPng from '@public/img/icons/satellite-alt.png';

export class SatelliteFixedView extends KeepTrackPlugin {
  readonly id = 'SatelliteFixedView';
  dependencies_ = [];

  menuMode: MenuMode[] = [MenuMode.ALL];

  isRequireSatelliteSelected = true;
  isIconDisabledOnLoad = true;

  getBottomIconConfig(): IBottomIconConfig {
    return {
      elementName: 'satellite-fixed-bottom-icon',
      label: 'Satellite Fixed View',
      image: satelliteAltPng,
      placement: IconPlacement.UTILITY_ONLY,
      utilityGroup: UtilityGroup.CAMERA_MODE,
    };
  }

  getKeyboardShortcuts(): IKeyboardShortcut[] {
    return [
      {
        key: '4',
        // Key 4 only enters the mode (a second press stays), so the guide must not say "Toggle".
        description: t7e('plugins.SatelliteFixedView.shortcuts.enter'),
        callback: () => this.bottomIconCallback(),
      },
    ];
  }

  getCommandPaletteCommands(): ICommandPaletteCommand[] {
    return [
      {
        id: 'SatelliteFixedView.activate',
        label: t7e('plugins.SatelliteFixedView.commandPalette.activate'),
        category: 'View',
        callback: () => this.bottomMenuClicked(),
      },
    ];
  }

  addJs(): void {
    super.addJs();

    // Keep icon state in sync with camera type
    EventBus.getInstance().on(EventBusEvent.updateLoop, () => {
      const isFixedToSat = ServiceLocator.getMainCamera().cameraType === CameraType.FIXED_TO_SAT_LVLH;

      if (isFixedToSat && !this.isIconDisabled) {
        this.setBottomIconToSelected();
      } else if (!isFixedToSat && this.isMenuButtonActive) {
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

    if (ServiceLocator.getMainCamera().cameraType === CameraType.FIXED_TO_SAT_LVLH) {
      // Ignore if already in satellite-fixed view
      return;
    }

    ServiceLocator.getSoundManager()?.play(SoundNames.TOGGLE_ON);
    ServiceLocator.getMainCamera().cameraType = CameraType.FIXED_TO_SAT_LVLH;
    SatSelection.getInstance().select(FocusTarget.getInstance().primaryId); // Force update of selected satellite to update camera delegate
    this.setBottomIconToSelected();
  };
}
