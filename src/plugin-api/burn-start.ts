/**
 * When the orbit of a maneuvered copy starts to be true. The Maneuver plugin fits the copy's orbit at the burn, so
 * before its last burn the satellite was still on its old orbit and nothing computed there for the copy can happen.
 * Objects without burns, and a missing Maneuver plugin, are unaffected.
 */
import { t7e } from '@app/engine/locales/keys';
import { getCapability } from './capabilities';

/** Time of the last burn that made the object (ms since the Unix epoch), or null when it has none. */
export const lastBurnMs = (sccNum: string): number | null => {
  try {
    const records = getCapability('burnHistory', 'ManeuverPlugin')?.getBurnChain(sccNum)?.records as readonly { epochMs: number }[] | undefined;

    return records && records.length > 0 ? Math.max(...records.map((record) => record.epochMs)) : null;
  } catch {
    return null;
  }
};

/** The sentence that says from when an object's orbit is valid, or '' when its last burn is not after `fromMs`. */
export const burnStartNote = (sccNum: string, fromMs: number): string => {
  const burnMs = lastBurnMs(sccNum);

  return burnMs !== null && burnMs > fromMs ? t7e('Common.validFromBurn').replace('{time}', new Date(burnMs).toISOString().slice(0, 19).replace('T', ' ')) : '';
};
