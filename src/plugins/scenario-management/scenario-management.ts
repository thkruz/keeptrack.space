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

import { type ScenarioData, ScenarioWindow } from '@app/app/data/scenario-window';
import { ToastMsgType } from '@app/engine/core/interfaces';
import { PluginRegistry } from '@app/engine/core/plugin-registry';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { EventBus } from '@app/engine/events/event-bus';
import { EventBusEvent } from '@app/engine/events/event-bus-events';
import { t7e } from '@app/engine/locales/keys';
import { KeepTrackPlugin } from '../../engine/plugins/base-plugin';

export type { ScenarioData };

export class ScenarioManagementPlugin extends KeepTrackPlugin {
  readonly id = 'ScenarioManagementPlugin';
  dependencies_ = [];

  defaultScenarioName = t7e('plugins.ScenarioManagementMenu.defaults.scenarioName');
  defaultScenarioDescription = t7e('plugins.ScenarioManagementMenu.defaults.scenarioDescription');

  /**
   * A new plugin instance is a fresh boot: reset the scenario and become the window's editor,
   * but only once registration succeeded. If init() throws (or the plugin is disabled) the
   * window stays unattached, so other plugins keep treating the scenario as absent.
   */
  override init(): void {
    super.init();

    if (PluginRegistry.plugins.includes(this)) {
      ScenarioWindow.getInstance().attach({
        name: this.defaultScenarioName,
        description: this.defaultScenarioDescription,
        startTime: null,
        endTime: null,
      });
    }
  }

  /** The live scenario (owned by ScenarioWindow; kept here for the plugins that still look this one up). */
  get scenario(): ScenarioData {
    return ScenarioWindow.getInstance().scenario as ScenarioData;
  }

  set scenario(value: ScenarioData) {
    ScenarioWindow.getInstance().setScenario(value);
  }

  addJs(): void {
    super.addJs();

    EventBus.getInstance().on(EventBusEvent.calculateSimulationTime, (simulationTimeObj) => {
      let isOutsideBoundaries = false;
      const { startTime, endTime } = ScenarioWindow.getInstance();

      if (startTime && simulationTimeObj.getTime() < startTime.getTime()) {
        simulationTimeObj.setTime(startTime.getTime());
        ServiceLocator.getUiManager().toast(t7e('plugins.ScenarioManagementMenu.core.beforeStartTime'), ToastMsgType.caution, true);
        isOutsideBoundaries = true;
      }

      if (endTime && simulationTimeObj.getTime() > endTime.getTime()) {
        simulationTimeObj.setTime(endTime.getTime());
        ServiceLocator.getUiManager().toast(t7e('plugins.ScenarioManagementMenu.core.afterStopTime'), ToastMsgType.caution, true);
        isOutsideBoundaries = true;
      }

      if (isOutsideBoundaries) {
        const today = new Date();
        const timeManagerInstance = ServiceLocator.getTimeManager();

        timeManagerInstance.dynamicOffsetEpoch = Date.now();
        timeManagerInstance.staticOffset = timeManagerInstance.simulationTimeObj.getTime() - today.getTime();
        timeManagerInstance.changePropRate(0, false); // Pause without toast
        timeManagerInstance.synchronize();
        EventBus.getInstance().emit(EventBusEvent.staticOffsetChange, timeManagerInstance.staticOffset);
      }
    });
  }

  updateScenario(partialScenario: Partial<ScenarioData>): boolean {
    return ScenarioWindow.getInstance().update(partialScenario);
  }
}

declare module '@app/engine/plugins/plugin-api-map' {
  interface PluginApiMap {
    ScenarioManagementPlugin: ScenarioManagementPlugin;
  }
}
