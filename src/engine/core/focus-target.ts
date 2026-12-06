import { EventBus } from '../events/event-bus';
import { EventBusEvent } from '../events/event-bus-events';
import { ServiceLocator } from './service-locator';

/** Id meaning "nothing focused". */
export const NO_FOCUS_ID = -1;

/**
 * The engine's view of what the user is focused on: a primary and a secondary catalog id.
 * The app (SelectSatManager) writes it; camera, dots, scene and Earth read it and derive
 * positions from the engine catalog. It holds no selection logic.
 */
export class FocusTarget {
  private static instance_: FocusTarget | null = null;

  private primaryId_ = NO_FOCUS_ID;
  private secondaryId_ = NO_FOCUS_ID;

  static getInstance(): FocusTarget {
    if (!FocusTarget.instance_) {
      FocusTarget.instance_ = new FocusTarget();
    }

    return FocusTarget.instance_;
  }

  private constructor() {
    //
  }

  get primaryId(): number {
    return this.primaryId_;
  }

  get secondaryId(): number {
    return this.secondaryId_;
  }

  /** Sets the primary id and emits focusChanged when it changed. */
  setPrimaryId(id: number): void {
    if (id === this.primaryId_) {
      return;
    }
    this.primaryId_ = id;
    this.emitChanged_();
  }

  /** Sets the secondary id and emits focusChanged when it changed. */
  setSecondaryId(id: number): void {
    if (id === this.secondaryId_) {
      return;
    }
    this.secondaryId_ = id;
    this.emitChanged_();
  }

  /** Primary object from the engine catalog, or null when nothing is focused or the id is unknown. */
  getPrimaryObject() {
    if (this.primaryId_ === NO_FOCUS_ID) {
      return null;
    }

    return ServiceLocator.getCatalogManager().getObject(this.primaryId_) ?? null;
  }

  /** Test helper: back to "nothing focused" without emitting. */
  reset(): void {
    this.primaryId_ = NO_FOCUS_ID;
    this.secondaryId_ = NO_FOCUS_ID;
  }

  private emitChanged_(): void {
    EventBus.getInstance().emit(EventBusEvent.focusChanged, this.primaryId_, this.secondaryId_);
  }
}
