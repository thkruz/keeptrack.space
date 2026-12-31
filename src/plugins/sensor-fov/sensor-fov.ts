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
  type DetailedSensor,
  EventBus,
  EventBusEvent,
  FeatureProviders,
  getSensors,
  type IBottomIconConfig,
  IconPlacement,
  KeepTrackPlugin,
  keepTrackApi,
  MenuMode,
  t7e,
  UtilityGroup,
} from '@keeptrack/plugin-api';
import { isCustomSensor, windowCenter } from '@keeptrack/plugin-api/catalog';
import { type Line, LineColors } from '@keeptrack/plugin-api/rendering';
import fovPng from '@public/img/icons/fov.png';

export class SensorFov extends KeepTrackPlugin {
  readonly id = 'SensorFov';

  /** Offers the `sensorFov` capability to other plugins; absent while this plugin is not loaded. */
  protected readonly sensorFovCapability_ = this.scope_.provideCapability('sensorFov', { enableFovView: () => this.enableFovView() });
  dependencies_: string[] = ['SensorListPlugin'];
  optionalDependencies_ = ['SensorSurvFence'];

  isIconDisabledOnLoad = true;
  isIconDisabled = true;
  isRequireSensorSelected = true;

  /** A line through the middle of the window of each limited custom sensor, while the layer is on. */
  private readonly centerLines_ = new Map<DetailedSensor, Line | null>();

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

    EventBus.getInstance().on(EventBusEvent.update, () => this.updateCenterLines_());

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

  /**
   * Keeps one center line for each selected custom sensor with a limited window. Checked on each frame, because the layer
   * and the sensors change from many places. A line that the user removes stays away until the layer goes off and on.
   */
  private updateCenterLines_(): void {
    if (!this.isMenuButtonActive && this.centerLines_.size === 0) {
      return;
    }

    const sensors = this.isMenuButtonActive ? getSensors().getAllActiveSensors() : [];

    for (const [sensor, line] of this.centerLines_) {
      if (!sensors.includes(sensor)) {
        this.centerLines_.delete(sensor);
        if (line) {
          keepTrackApi.getLineManager().removeLine(line);
        }
      }
    }

    for (const sensor of sensors) {
      if (this.centerLines_.has(sensor)) {
        continue;
      }
      const center = isCustomSensor(sensor) ? windowCenter(sensor) : null;

      this.centerLines_.set(sensor, center ? keepTrackApi.getLineManager().createSensorToRae(sensor, { rng: sensor.maxRng, ...center } as never, LineColors.YELLOW) : null);
    }
  }

  disableFovView() {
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
