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

import { ToastMsgType } from '@app/engine/core/interfaces';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { EventBus } from '@app/engine/events/event-bus';
import { EventBusEvent } from '@app/engine/events/event-bus-events';
import { errorManagerInstance } from '@app/engine/utils/errorManager';
import { t7e } from '@app/locales/keys';
import { KeepTrackPlugin } from '../../engine/plugins/base-plugin';

declare module '@app/engine/core/interfaces' {
  interface UserSettings {
    scenarioStartTime: Date | null;
    scenarioEndTime: Date | null;
  }
}

export interface ScenarioData {
  name: string;
  description: string;
  startTime: Date | null;
  endTime: Date | null;
}

export class ScenarioManagementPlugin extends KeepTrackPlugin {
  readonly id = 'ScenarioManagementPlugin';
  dependencies_ = [];

  defaultScenarioName = t7e('plugins.ScenarioManagementMenu.defaults.scenarioName');
  defaultScenarioDescription = t7e('plugins.ScenarioManagementMenu.defaults.scenarioDescription');

  scenario: ScenarioData = {
    name: this.defaultScenarioName,
    description: this.defaultScenarioDescription,
    startTime: null,
    endTime: null,
  };

  addJs(): void {
    super.addJs();

    EventBus.getInstance().on(EventBusEvent.calculateSimulationTime, (simulationTimeObj) => {
      let isOutsideBoundaries = false;

      if (this.scenario.startTime && simulationTimeObj.getTime() < this.scenario.startTime.getTime()) {
        simulationTimeObj.setTime(this.scenario.startTime.getTime());
        ServiceLocator.getUiManager().toast(t7e('plugins.ScenarioManagementMenu.core.beforeStartTime'), ToastMsgType.caution, true);
        isOutsideBoundaries = true;
      }

      if (this.scenario.endTime && simulationTimeObj.getTime() > this.scenario.endTime.getTime()) {
        simulationTimeObj.setTime(this.scenario.endTime.getTime());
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
    /*
     * Distinguish an absent key (keep the current value) from an explicit null
     * (clear the value). `??` collapses both, so an explicit null (e.g. "clear
     * time bounds") would validate against the OLD bounds and then be applied
     * anyway, leaving a half-cleared scenario. Merge on key presence instead,
     * validate the merged result, and commit that same object.
     */
    const merged = this.mergeScenario_(partialScenario);

    if (!this.validateScenario_(merged)) {
      return false;
    }

    const oldStart = this.scenario.startTime?.getTime() ?? null;
    const oldEnd = this.scenario.endTime?.getTime() ?? null;

    this.scenario = merged;

    if (ScenarioManagementPlugin.boundsChanged_(oldStart, oldEnd, this.scenario)) {
      EventBus.getInstance().emit(EventBusEvent.scenarioBoundsChanged, this.scenario);
    }

    EventBus.getInstance().emit(EventBusEvent.scenarioUpdated, this.scenario);

    return true;
  }

  private mergeScenario_(partialScenario: Partial<ScenarioData>): ScenarioData {
    return {
      name: partialScenario.name ?? this.scenario.name,
      description: partialScenario.description ?? this.scenario.description,
      startTime: 'startTime' in partialScenario ? (partialScenario.startTime ?? null) : this.scenario.startTime,
      endTime: 'endTime' in partialScenario ? (partialScenario.endTime ?? null) : this.scenario.endTime,
    };
  }

  private static boundsChanged_(oldStart: number | null, oldEnd: number | null, scenario: ScenarioData): boolean {
    const newStart = scenario.startTime?.getTime() ?? null;
    const newEnd = scenario.endTime?.getTime() ?? null;

    return oldStart !== newStart || oldEnd !== newEnd;
  }

  private static isStartAfterEnd_(scenario: ScenarioData): boolean {
    return !!scenario.startTime && !!scenario.endTime && scenario.startTime >= scenario.endTime;
  }

  private static hasInvalidDate_(scenario: ScenarioData): boolean {
    return !!((scenario.startTime && isNaN(scenario.startTime.getTime())) || (scenario.endTime && isNaN(scenario.endTime.getTime())));
  }

  private static hasSingleBound_(scenario: ScenarioData): boolean {
    return !!((scenario.startTime && !scenario.endTime) || (!scenario.startTime && scenario.endTime));
  }

  private validateScenario_(scenario: ScenarioData): boolean {
    if (ScenarioManagementPlugin.isStartAfterEnd_(scenario)) {
      errorManagerInstance.warn(t7e('plugins.ScenarioManagementMenu.errorMsgs.startAfterEnd'));

      return false;
    }

    // Must be valid dates or null
    if (ScenarioManagementPlugin.hasInvalidDate_(scenario)) {
      errorManagerInstance.warn(t7e('plugins.ScenarioManagementMenu.errorMsgs.invalidDates'));

      return false;
    }

    // if start or end then there must be both
    if (ScenarioManagementPlugin.hasSingleBound_(scenario)) {
      errorManagerInstance.warn(t7e('plugins.ScenarioManagementMenu.errorMsgs.bothBoundsRequired'));

      return false;
    }

    // Name must be 30 characters or fewer
    if (scenario.name.length > 30) {
      errorManagerInstance.warn(t7e('plugins.ScenarioManagementMenu.errorMsgs.nameTooLong'));

      return false;
    }

    return true;
  }
}

declare module '@app/engine/plugins/plugin-api-map' {
  interface PluginApiMap {
    ScenarioManagementPlugin: ScenarioManagementPlugin;
  }
}
