/**
 * Clock command for the remaining direct clock calls (Plugin API 2.0, v14 decision 2).
 */

import { ServiceLocator } from '@app/engine/core/service-locator';

/**
 * Bring the simulation clock (and the sidereal time derived from it) up to this instant and return a copy of it.
 * The clock is otherwise advanced once per drawn frame, so code that runs between frames (a menu handler, an export,
 * a capture step) and needs the time on screen right now calls this instead of `getSimTime()`. Changes no state other
 * than the clock's own advance; emits nothing.
 *
 * @param options.propagate - Also post the clock to the propagation worker (the app's `synchronize`), for a caller
 * that is about to show or act on positions at this instant, such as opening the date picker. Default false.
 */
export function syncSimulationClock(options: { propagate?: boolean } = {}): Date {
  const tm = ServiceLocator.getTimeManager();

  if (!tm) {
    throw new Error('The clock is not available yet: call time functions from init() hooks or later.');
  }
  tm.calculateSimulationTime();
  tm.update();
  if (options.propagate) {
    tm.synchronize();
  }

  return new Date(tm.simulationTimeObj.getTime());
}
