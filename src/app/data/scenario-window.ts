import { EventBus } from '@app/engine/events/event-bus';
import { EventBusEvent } from '@app/engine/events/event-bus-events';
import { t7e } from '@app/engine/locales/keys';
import { errorManagerInstance } from '@app/engine/utils/errorManager';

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

/**
 * The scenario name, description and start/end bounds, plus the validation and the
 * scenarioBoundsChanged / scenarioUpdated events. ScenarioManagementPlugin keeps the form and attaches
 * itself as the editor; while it is not attached (plugin disabled by config) update() does nothing and
 * emits nothing, as the old `getPlugin(ScenarioManagementPlugin)?.updateScenario()` did.
 */
export class ScenarioWindow {
  private static instance_: ScenarioWindow | null = null;

  private scenario_: ScenarioData | null = null;
  private attached_ = false;

  static getInstance(): ScenarioWindow {
    ScenarioWindow.instance_ ??= new ScenarioWindow();

    return ScenarioWindow.instance_;
  }

  /** Test helper: drop the singleton. */
  static reset(): void {
    ScenarioWindow.instance_ = null;
  }

  /** The plugin calls this with its defaults once its init() registered it (a fresh boot). Null detaches (used by tests). */
  attach(defaults: ScenarioData | null): void {
    this.attached_ = defaults !== null;
    this.scenario_ = defaults;
  }

  get isAttached(): boolean {
    return this.attached_;
  }

  /** The live scenario, or null when no ScenarioManagementPlugin is attached. The object is replaced on every update. */
  get scenario(): ScenarioData | null {
    return this.scenario_;
  }

  /** Silent replacement (no validation, no events). */
  setScenario(scenario: ScenarioData): void {
    this.scenario_ = scenario;
  }

  get startTime(): Date | null {
    return this.scenario_?.startTime ?? null;
  }

  get endTime(): Date | null {
    return this.scenario_?.endTime ?? null;
  }

  update(partialScenario: Partial<ScenarioData>): boolean {
    if (!this.scenario_) {
      return false;
    }

    /*
     * Distinguish an absent key (keep the current value) from an explicit null
     * (clear the value). `??` collapses both, so an explicit null (e.g. "clear
     * time bounds") would validate against the OLD bounds and then be applied
     * anyway, leaving a half-cleared scenario. Merge on key presence instead,
     * validate the merged result, and commit that same object.
     */
    const merged = this.merge_(partialScenario, this.scenario_);

    if (!ScenarioWindow.validate_(merged)) {
      return false;
    }

    const oldStart = this.scenario_.startTime?.getTime() ?? null;
    const oldEnd = this.scenario_.endTime?.getTime() ?? null;

    this.scenario_ = merged;

    if (ScenarioWindow.boundsChanged_(oldStart, oldEnd, merged)) {
      EventBus.getInstance().emit(EventBusEvent.scenarioBoundsChanged, merged);
    }

    EventBus.getInstance().emit(EventBusEvent.scenarioUpdated, merged);

    return true;
  }

  private merge_(partialScenario: Partial<ScenarioData>, current: ScenarioData): ScenarioData {
    return {
      name: partialScenario.name ?? current.name,
      description: partialScenario.description ?? current.description,
      startTime: 'startTime' in partialScenario ? (partialScenario.startTime ?? null) : current.startTime,
      endTime: 'endTime' in partialScenario ? (partialScenario.endTime ?? null) : current.endTime,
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

  private static validate_(scenario: ScenarioData): boolean {
    if (ScenarioWindow.isStartAfterEnd_(scenario)) {
      errorManagerInstance.warn(t7e('plugins.ScenarioManagementMenu.errorMsgs.startAfterEnd'));

      return false;
    }

    // Must be valid dates or null
    if (ScenarioWindow.hasInvalidDate_(scenario)) {
      errorManagerInstance.warn(t7e('plugins.ScenarioManagementMenu.errorMsgs.invalidDates'));

      return false;
    }

    // if start or end then there must be both
    if (ScenarioWindow.hasSingleBound_(scenario)) {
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
