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

/**
 * Groups secondaries by the time they can be screened from: the start of the window, or their own last burn
 * when it is later. Those whose burn is at or after the end are left out. The group at `startMs` is always first.
 */
export const groupByScreeningStart = <T extends { name?: string }>(secondaries: readonly T[], startMs: number, endMs: number): Map<number, T[]> => {
  const groups = new Map<number, T[]>([[startMs, []]]);

  for (const secondary of secondaries) {
    const fromMs = Math.max(startMs, lastBurnMs(secondary.name ?? '') ?? startMs);

    if (fromMs === startMs || fromMs < endMs) {
      const group = groups.get(fromMs);

      if (group) {
        group.push(secondary);
      } else {
        groups.set(fromMs, [secondary]);
      }
    }
  }

  return groups;
};
