/**
 * Where a screening window may start for an object made by the Maneuver plugin. A burned copy is an orbit
 * fitted at the burn time, so before its last burn the satellite was still on its old orbit and nothing
 * found there for the copy can happen. Objects without burns, and a missing Maneuver plugin, are unaffected.
 */
import { getCapability } from '@keeptrack/plugin-api';

const MANEUVER_PLUGIN_ID = 'ManeuverPlugin';

/** Time of the last burn that made the object (ms since the Unix epoch), or null when it has none. */
export const lastBurnMs = (sccNum: string): number | null => {
  try {
    const records = getCapability('burnHistory', MANEUVER_PLUGIN_ID)?.getBurnChain(sccNum)?.records as readonly { epochMs: number }[] | undefined;

    return records && records.length > 0 ? Math.max(...records.map((record) => record.epochMs)) : null;
  } catch {
    return null;
  }
};

/**
 * The window a screen of `sccNum` starts at: the later of the clock and the object's last burn.
 * `requestedStartTimeMs` (the clock) is set only when the start was moved.
 */
export const screeningStart = (sccNum: string, clockMs: number): { startTimeMs: number; requestedStartTimeMs?: number } => {
  const burnMs = lastBurnMs(sccNum);

  return burnMs !== null && burnMs > clockMs ? { startTimeMs: burnMs, requestedStartTimeMs: clockMs } : { startTimeMs: clockMs };
};

/** True when `timeMs` is before the object's last burn, so an approach there belongs to its old orbit. */
export const isBeforeLastBurn = (sccNum: string, timeMs: number): boolean => {
  const burnMs = lastBurnMs(sccNum);

  return burnMs !== null && timeMs < burnMs;
};
