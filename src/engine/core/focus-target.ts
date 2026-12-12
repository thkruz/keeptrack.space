import type { BaseObject } from '@ootk/src/main';
import { CameraType } from '../camera/camera-type';
import { EventBus } from '../events/event-bus';
import { EventBusEvent } from '../events/event-bus-events';
import { GetSatType } from './interfaces';
import { ServiceLocator } from './service-locator';

/** Handler the app registers to carry out selection requests made by engine code. */
export interface SelectionHandler {
  select(id: number): void;
  selectSecondary(id: number, isPreventToast?: boolean): void;
}

/** Id meaning "nothing focused". */
export const NO_FOCUS_ID = -1;

/**
 * The engine's view of what the user is focused on: a primary and a secondary catalog id.
 * The app (SatSelection) writes it; camera, dots, scene and Earth read it and derive
 * positions from the engine catalog. It holds no selection logic.
 */
export class FocusTarget {
  private static instance_: FocusTarget | null = null;

  private primaryId_ = NO_FOCUS_ID;
  private secondaryId_ = NO_FOCUS_ID;
  /** Camera mode to restore the next time a satellite is selected (camera state, kept here so the app can read it). */
  lastSatCameraType: CameraType = CameraType.FIXED_TO_SAT_ECI;
  private selectionHandler_: SelectionHandler | null = null;
  private batchDepth_ = 0;
  private batchStart_: [number, number] = [NO_FOCUS_ID, NO_FOCUS_ID];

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

  /** The app (SatSelection) registers who carries out selection requests; null unregisters. */
  setSelectionHandler(handler: SelectionHandler | null): void {
    this.selectionHandler_ = handler;
  }

  /** Ask the app to select id as primary (-1 clears). Runs synchronously, errors propagate to the caller, no-op without a handler. */
  requestSelect(id: number): void {
    this.selectionHandler_?.select(id);
  }

  /** Ask the app to set the secondary object. Runs synchronously, errors propagate to the caller, no-op without a handler. */
  requestSecondary(id: number, isPreventToast?: boolean): void {
    this.selectionHandler_?.selectSecondary(id, isPreventToast);
  }

  /**
   * Primary object from the engine catalog, or null when nothing is focused or the id is unknown.
   * type defaults to EXTRA_ONLY (no position update); pass GetSatType.DEFAULT to also refresh position and velocity.
   */
  getPrimaryObject<T extends BaseObject = BaseObject>(type: GetSatType = GetSatType.EXTRA_ONLY): T | null {
    if (this.primaryId_ === NO_FOCUS_ID) {
      return null;
    }

    return (ServiceLocator.getCatalogManager().getObject(this.primaryId_, type) as T | null) ?? null;
  }

  /** Secondary object from the engine catalog, or null when nothing is focused or the id is unknown. */
  getSecondaryObject<T extends BaseObject = BaseObject>(type: GetSatType = GetSatType.EXTRA_ONLY): T | null {
    if (this.secondaryId_ === NO_FOCUS_ID) {
      return null;
    }

    return (ServiceLocator.getCatalogManager().getObject(this.secondaryId_, type) as T | null) ?? null;
  }

  /**
   * Runs fn and emits focusChanged at most once, after it returns, with the final ids and only when
   * they differ from the ids before. Intermediate states (for example primary == secondary) are never emitted.
   */
  batch(fn: () => void): void {
    if (this.batchDepth_ === 0) {
      this.batchStart_ = [this.primaryId_, this.secondaryId_];
    }
    this.batchDepth_++;
    try {
      fn();
    } finally {
      this.batchDepth_--;
      if (this.batchDepth_ === 0 && (this.primaryId_ !== this.batchStart_[0] || this.secondaryId_ !== this.batchStart_[1])) {
        this.emitChanged_();
      }
    }
  }

  /** Test helper: back to "nothing focused" without emitting. */
  reset(): void {
    this.primaryId_ = NO_FOCUS_ID;
    this.secondaryId_ = NO_FOCUS_ID;
    this.batchDepth_ = 0;
    this.lastSatCameraType = CameraType.FIXED_TO_SAT_ECI;
    this.selectionHandler_ = null;
  }

  private emitChanged_(): void {
    if (this.batchDepth_ > 0) {
      return;
    }
    EventBus.getInstance().emit(EventBusEvent.focusChanged, this.primaryId_, this.secondaryId_);
  }
}
