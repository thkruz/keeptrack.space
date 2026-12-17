/**
 * /////////////////////////////////////////////////////////////////////////////
 *
 * https://keeptrack.space
 *
 * @Copyright (C) 2025 Kruczek Labs LLC
 *
 * KeepTrack is free software: you can redistribute it and/or modify it under the
 * terms of the GNU Affero General Public License as published by the Free Software
 * Foundation, either version 3 of the License, or (at your option) any later version.
 *
 * KeepTrack is distributed in the hope that it will be useful, but WITHOUT ANY WARRANTY;
 * without even the implied warranty of MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.
 * See the GNU Affero General Public License for more details.
 *
 * You should have received a copy of the GNU Affero General Public License along with
 * KeepTrack. If not, see <http://www.gnu.org/licenses/>.
 *
 * /////////////////////////////////////////////////////////////////////////////
 */

import {
  EventBus,
  EventBusEvent,
  FeatureProviders,
  type IBottomIconConfig,
  IconPlacement,
  KeepTrackPlugin,
  MenuMode,
  provideCapability,
  t7e,
  UtilityGroup,
} from '@keeptrack/plugin-api';
import fovPng from '@public/img/icons/fov.png';

export class SensorFov extends KeepTrackPlugin {
  readonly id = 'SensorFov';

  /** Offers the `sensorFov` capability to other plugins; absent while this plugin is not loaded. */
  protected readonly sensorFovCapability_ = provideCapability(this.id, 'sensorFov', { enableFovView: () => this.enableFovView() });
  dependencies_: string[] = ['SensorListPlugin'];
  optionalDependencies_ = ['SensorSurvFence'];

  isIconDisabledOnLoad = true;
  isIconDisabled = true;
  isRequireSensorSelected = true;

  bottomIconCallback = (): void => {
    this.onBottomIconClick();
  };

  getBottomIconConfig(): IBottomIconConfig {
    return {
      elementName: 'sensor-fov-bottom-icon',
      label: t7e('plugins.SensorFov.bottomIconLabel' as Parameters<typeof t7e>[0]),
      image: fovPng,
      menuMode: [MenuMode.SENSORS, MenuMode.ALL],
      isDisabledOnLoad: true,
      placement: IconPlacement.UTILITY_ONLY,
      utilityGroup: UtilityGroup.LAYER_TOGGLE,
    };
  }

  addJs(): void {
    super.addJs();

    FeatureProviders.setFieldOfView({
      isActive: () => this.isMenuButtonActive,
      disable: () => this.disableFovView(),
    });

    EventBus.getInstance().on(EventBusEvent.sensorDotSelected, (sensor): void => {
      if (sensor) {
        this.setBottomIconToEnabled();
      } else {
        this.setBottomIconToDisabled();
        this.setBottomIconToUnselected();
      }
    });

    EventBus.getInstance().on(EventBusEvent.resetSensor, (): void => {
      this.disableFovView();
      this.setBottomIconToDisabled();
    });
  }

  onBottomIconClick(): void {
    if (!this.isMenuButtonActive) {
      this.disableFovView();
    } else {
      this.enableFovView();
    }
  }

  disableFovView() {
    EventBus.getInstance().emit(EventBusEvent.changeSensorMarkers, this.id);
    this.setBottomIconToUnselected(false);
  }

  enableFovView() {
    this.optionalPlugin_('SensorSurvFence')?.setBottomIconToUnselected();
    this.setBottomIconToSelected();
  }
}

// biome-ignore lint/plugin: reviewed exception, see biome-plugins/first-party-plugin-api-exceptions.json
declare module '@keeptrack/plugin-api/internal' {
  interface PluginApiMap {
    SensorFov: SensorFov;
  }
}
