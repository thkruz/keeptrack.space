/**
 * Pure helpers for the Pass Timeline plugin (no DOM, no app state).
 */

export interface Pass {
  start: Date;
  end: Date;
}

/** Classification of a pass by its length, used for the bar colour. */
export type PassQuality = 'bad' | 'average' | 'good';

/**
 * The rows to plot: the watchlist entries (when the watchlist plugin is loaded) plus the selected satellite.
 * A selected satellite that is already on the watchlist is one row; `-1` (nothing selected) is dropped.
 */
export function collectRowIds(watchlistIds: readonly number[] | null, selectedId: number): number[] {
  return [...(watchlistIds ?? []), selectedId].filter((id, index, list) => id !== -1 && list.indexOf(id) === index);
}

export function classifyPass(lengthSeconds: number, badLengthSeconds: number, avgLengthSeconds: number): PassQuality {
  if (lengthSeconds < badLengthSeconds) {
    return 'bad';
  }
  if (lengthSeconds < avgLengthSeconds) {
    return 'average';
  }

  return 'good';
}

/**
 * Walk a time window in fixed steps and turn "in view" samples into passes.
 *
 * @param durationSeconds length of the window
 * @param stepSeconds sampling interval
 * @param periodMinutes orbital period; after a pass ends the walk skips three quarters of an orbit
 * @param timeAt returns the absolute time for an offset (ms) from the window start
 * @param isInView true when the object is in the sensor's field of view at that time
 */
export function findPasses(
  durationSeconds: number,
  stepSeconds: number,
  periodMinutes: number,
  timeAt: (offsetMs: number) => Date,
  isInView: (time: Date) => boolean,
): Pass[] {
  const passes: Pass[] = [];
  let inView = false;
  let entered = false;
  let exited = false;
  let start: Date | null = null;

  for (let i = 0; i < durationSeconds; i += stepSeconds) {
    const now = timeAt(i * 1000);
    const visible = isInView(now);

    if (visible && !inView) {
      start = new Date(now);
      inView = true;
      entered = true;
    }

    if (!visible && inView) {
      exited = true;
      inView = false;
      i += periodMinutes * 60 * 0.75;
    }

    if ((entered && exited) || (entered && i === durationSeconds - stepSeconds)) {
      passes.push({ start: start as Date, end: now });
      entered = false;
      exited = false;
    }
  }

  return passes;
}
