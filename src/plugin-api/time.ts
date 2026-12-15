/**
 * Simulation time: a read-only view and the commands that change the clock (Plugin API 2.0, v14 decision 2).
 *
 * The view keeps the TimeManager member names plugins already read (`simulationTimeObj`, `gmst`, `propRate`, ...), so
 * migrating a read is a receiver swap: `keepTrackApi.getTimeManager().gmst` becomes `getTime().gmst`. Every value it
 * returns is a primitive or a fresh copy; writing through it fails to type-check and throws at runtime.
 *
 * Commands delegate to the TimeManager methods the app itself uses, so the events (`staticOffsetChange`,
 * `propRateChanged`, `updateDateTime`, `calculateSimulationTime`), the worker time sync and the toast stay identical.
 */
import { ServiceLocator } from '@app/engine/core/service-locator';
import { type TimeManager, TimeManager as TimeManagerClass } from '@app/engine/core/time-manager';
import type { GreenwichMeanSiderealTime, Milliseconds } from '@ootk/src/main';

/** Read-only view of the simulation clock. Live: each read reflects the clock at that moment. */
export interface TimeView {
  /** Simulation time as a new Date (a copy; changing it does not move the clock). */
  readonly simulationTimeObj: Date;
  /** Simulation time in epoch milliseconds (no allocation; prefer this in per-frame code). */
  readonly simulationTimeMs: number;
  /** Greenwich mean sidereal time at the simulation time, radians. */
  readonly gmst: GreenwichMeanSiderealTime;
  /** Playback rate: 0 paused, 1 real time, 60 one minute per second; negative runs backwards. */
  readonly propRate: number;
  /** The rate `resumeTime()` returns to. */
  readonly lastPropRate: number;
  /** Simulation time minus wall-clock time when the clock last jumped, ms. */
  readonly staticOffset: number;
  /** Wall-clock time of the last frame, epoch ms. */
  readonly realTime: Milliseconds;
  /** Date picked in the date-time selector, as a new Date. */
  readonly selectedDate: Date;
  /** False while the catalog is still loading; time commands are ignored by the app's own controls then. */
  readonly isTimeChangingEnabled: boolean;
  /** Simulation time plus `offsetMs`, as a new Date. */
  readonly getOffsetTimeObj: (offsetMs: number) => Date;
  /** UTC day of the year (1-366) of `date`. */
  readonly getUTCDayOfYear: (date: Date) => number;
  /** The UTC date of day `dayOfYear` (1-based) in `year`, as a new Date. */
  readonly getUTCDateFromDayOfYear: (year: number, dayOfYear: number) => Date;
}

const manager_ = (): TimeManager => {
  const tm = ServiceLocator.getTimeManager();

  if (!tm) {
    throw new Error('Simulation time is not available yet: call time functions from init() hooks or later.');
  }

  return tm;
};

const timeView_: TimeView = Object.freeze({
  get simulationTimeObj() {
    return new Date(manager_().simulationTimeObj.getTime());
  },
  get simulationTimeMs() {
    return manager_().simulationTimeObj.getTime();
  },
  get gmst() {
    return manager_().gmst;
  },
  get propRate() {
    return manager_().propRate;
  },
  get lastPropRate() {
    return manager_().lastPropRate;
  },
  get staticOffset() {
    return manager_().staticOffset;
  },
  get realTime() {
    return manager_().realTime;
  },
  get selectedDate() {
    return new Date(manager_().selectedDate.getTime());
  },
  get isTimeChangingEnabled() {
    return manager_().isTimeChangingEnabled;
  },
  getOffsetTimeObj: (offsetMs: number) => manager_().getOffsetTimeObj(offsetMs),
  getUTCDayOfYear: (date: Date) => manager_().getUTCDayOfYear(date),
  getUTCDateFromDayOfYear: (year: number, dayOfYear: number) => manager_().getUTCDateFromDayOfYear(year, dayOfYear),
});

/**
 * The two-line-element epoch fields for `date`: `[yy, ddd.dddddddd]` (two-digit year, day of year with fraction).
 */
export function getTleEpochFields(date: Date): [string, string] {
  return TimeManagerClass.currentEpoch(date);
}

/**
 * The simulation clock, read-only. Available once the app has created its TimeManager (before any plugin `init()`);
 * reading a property earlier throws.
 */
export function getTime(): TimeView {
  return timeView_;
}

/**
 * Change the playback rate. Same path as the app's time controls: emits `propRateChanged`, re-syncs the propagation
 * worker and shows the rate toast unless `showToast` is false or the user hid rate toasts.
 *
 * @param rate - 0 pauses, 1 is real time; negative runs backwards. Must be finite.
 */
export function setTimeRate(rate: number, options: { showToast?: boolean } = {}): void {
  if (!Number.isFinite(rate)) {
    throw new RangeError(`setTimeRate: rate must be a finite number, got ${String(rate)}`);
  }
  manager_().changePropRate(rate, options.showToast ?? true);
}

/** Pause the clock, remembering the current rate for {@link resumeTime}. No-op when already paused. */
export function pauseTime(options: { showToast?: boolean } = {}): void {
  const tm = manager_();

  if (tm.propRate === 0) {
    return;
  }
  tm.lastPropRate = tm.propRate;
  tm.changePropRate(0, options.showToast ?? true);
}

/**
 * Resume at the rate the clock had before {@link pauseTime} (or `rate` when given; 1 when no earlier rate is known).
 * No-op when already running and no rate is given.
 */
export function resumeTime(options: { rate?: number; showToast?: boolean } = {}): void {
  const tm = manager_();

  if (options.rate === undefined && tm.propRate !== 0) {
    return;
  }
  const rate = options.rate ?? (tm.lastPropRate === 0 ? 1 : tm.lastPropRate);

  setTimeRate(rate, { showToast: options.showToast });
}

/**
 * Set the rate {@link resumeTime} returns to, without changing the current rate (a saved start point that is paused
 * but should resume at its own rate).
 */
export function setResumeRate(rate: number): void {
  if (!Number.isFinite(rate) || rate === 0) {
    throw new RangeError(`setResumeRate: rate must be finite and non-zero, got ${String(rate)}`);
  }
  manager_().lastPropRate = rate;
}

/**
 * Jump the clock by a relative amount (positive is forward). Keeps the playback state, like `jumpToTime`.
 *
 * @param deltaMs - Milliseconds to move the simulation time. Must be finite.
 */
export function stepTime(deltaMs: number): void {
  if (!Number.isFinite(deltaMs)) {
    throw new RangeError(`stepTime: deltaMs must be a finite number, got ${String(deltaMs)}`);
  }
  const tm = manager_();

  // Bring the clock to now first so the step starts from the time on screen, as the keyboard step does
  tm.calculateSimulationTime();
  tm.changeSimulationTime(tm.simulationTimeObj.getTime() + deltaMs);
}

/** Jump the clock to the current wall-clock time (offset 0). Keeps the playback state. */
export function jumpToNow(): void {
  manager_().changeStaticOffset(0);
}
