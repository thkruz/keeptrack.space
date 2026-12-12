/**
 * Installs the typed `confidence` field on `Satellite` (ootk is a separate repo, so the
 * field is added from the app). Importing this module once, from the catalog loader,
 * makes `sat.confidence` available on every Satellite, whichever path created it
 * (TLE, OMM, catalog load, custom object, editTle).
 *
 * Read: an explicit value set by phases 2/3 while the element set is unchanged, else
 * the provenance baseline decoded from TLE line 1 column 65.
 * Write: stores an override tied to the current tle1; editTle invalidates it.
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
}

const overrides = new WeakMap<object, ConfidenceOverride>();

if (!Object.hasOwn(Satellite.prototype, 'confidence')) {
  Object.defineProperty(Satellite.prototype, 'confidence', {
    configurable: true,
    enumerable: false,
    get(this: Satellite): number {
      const o = overrides.get(this);

      if (o && o.tle1 === this.tle1) {
        return o.score;
      }

      return confidenceFromTle1(this.tle1);
    },
    set(this: Satellite, score: number) {
      overrides.set(this, { score: normalizeConfidence(score), tle1: this.tle1 });
    },
  });
}
