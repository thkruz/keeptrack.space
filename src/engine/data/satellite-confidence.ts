/**
 * Installs the typed `confidence` field on `Satellite` (ootk is a separate repo, so the
 * field is added from the app). Importing this module once, from the catalog loader,
 * makes `sat.confidence` available on every Satellite, whichever path created it
 * (TLE, OMM, catalog load, custom object, editTle).
 *
 * Read: an explicit value set by phases 2/3 while the element set is unchanged, else
 * the provenance baseline decoded from TLE line 1 column 65.
 * Write: stores an override tied to the current tle1 and tle2; editTle clears it and any change to either line drops it.
 */
import { Satellite } from '@ootk/src/main';
import { confidenceFromTle1, normalizeConfidence } from './orbit-confidence';

declare module '@ootk/src/objects/Satellite' {
  interface Satellite {
    /** Orbit confidence score, 0-9. Compare with CONFIDENCE_THRESHOLDS / confidenceBand, never raw numbers. */
    confidence: number;
  }
}

interface ConfidenceOverride {
  score: number;
  tle1: string;
  tle2: string;
}

const overrides = new WeakMap<object, ConfidenceOverride>();

/** The live override of a satellite, or undefined. A override made for other element lines is deleted on sight. */
const liveOverride = (sat: Satellite): ConfidenceOverride | undefined => {
  const o = overrides.get(sat);

  if (!o) {
    return undefined;
  }
  if (o.tle1 !== sat.tle1 || o.tle2 !== sat.tle2) {
    overrides.delete(sat);

    return undefined;
  }

  return o;
};

/** True when a phase 2/3 score was set explicitly and still matches the element set. */
export const hasConfidenceOverride = (sat: Satellite): boolean => !!liveOverride(sat);

if (!Object.hasOwn(Satellite.prototype, 'confidence')) {
  Object.defineProperty(Satellite.prototype, 'confidence', {
    configurable: true,
    enumerable: false,
    get(this: Satellite): number {
      return liveOverride(this)?.score ?? confidenceFromTle1(this.tle1);
    },
    set(this: Satellite, score: number) {
      overrides.set(this, { score: normalizeConfidence(score), tle1: this.tle1, tle2: this.tle2 });
    },
  });

  const originalEditTle = Satellite.prototype.editTle;

  Satellite.prototype.editTle = function editTle(this: Satellite, ...args: Parameters<Satellite['editTle']>): void {
    overrides.delete(this);
    originalEditTle.apply(this, args);
  };
}
