/* eslint-disable complexity */

import { ColorInformation, Pickable, rgbaArray } from '@app/engine/core/interfaces';
import { CONFIDENCE_BAND_KEY, CONFIDENCE_THRESHOLDS, confidenceBand, getConfidence } from '@app/engine/data/orbit-confidence';
import { hasConfidenceOverride } from '@app/engine/data/satellite-confidence';
import { t7e } from '@app/engine/locales/keys';
import { html } from '@app/engine/utils/development/formatter';
import { BaseObject, Satellite } from '@ootk/src/main';
import { ColorScheme, ColorSchemeColorMap } from './color-scheme';
import { legendLabel } from './legend-label';

export interface SourceColorSchemeColorMap extends ColorSchemeColorMap {
  sourceUssf: rgbaArray;
  sourceAldoria: rgbaArray;
  sourceCelestrak: rgbaArray;
  sourcePrismnet: rgbaArray;
  sourceVimpel: rgbaArray;
}

export class ConfidenceColorScheme extends ColorScheme {
  readonly label = t7e('colorSchemes.ConfidenceColorScheme.label' as Parameters<typeof t7e>[0]);
  readonly id = 'ConfidenceColorScheme';
  static readonly id = 'ConfidenceColorScheme';

  static readonly uniqueObjectTypeFlags = {
    confidenceHi: true,
    confidenceMed: true,
    confidenceLow: true,
  };

  static readonly uniqueColorTheme = {
    confidenceHi: [0.0, 1.0, 0.0, 1.0] as rgbaArray,
    confidenceMed: [1.0, 1.0, 0.0, 1.0] as rgbaArray,
    confidenceLow: [1.0, 0.0, 0.0, 1.0] as rgbaArray,
  };

  constructor() {
    super(ConfidenceColorScheme.uniqueColorTheme);
    this.objectTypeFlags = {
      ...this.objectTypeFlags,
      ...ConfidenceColorScheme.uniqueObjectTypeFlags,
    };
  }

  update(obj: BaseObject): ColorInformation {
    if (!obj.isSatellite()) {
      return {
        color: this.colorTheme.transparent,
        pickable: Pickable.No,
      };
    }
    const sat = obj as Satellite;

    // An explicit confidence (override) counts even when the TLE cannot carry the digit.
    const hasTle = !!sat.tle1 && sat.tle1.length >= 65;
    const hasExplicit = hasConfidenceOverride(sat) || (Object.hasOwn(sat, 'confidence') && Number.isFinite(sat.confidence));

    if (!hasTle && !hasExplicit) {
      return {
        color: this.colorTheme.transparent,
        pickable: Pickable.No,
      };
    }

    const key = CONFIDENCE_BAND_KEY[confidenceBand(getConfidence(sat))];

    if (!this.objectTypeFlags[key]) {
      return {
        color: this.colorTheme.transparent,
        pickable: Pickable.No,
      };
    }

    return {
      color: this.colorTheme[key],
      pickable: Pickable.Yes,
    };
  }

  static get layersHtml(): string {
    return html`
  <ul id="layers-list-confidence">
    <li>
      <div class="Square-Box layers-confidenceLow-box"></div>
      ${legendLabel('confidenceLow', { n: CONFIDENCE_THRESHOLDS.medium - 1 })}
    </li>
    <li>
      <div class="Square-Box layers-confidenceMed-box"></div>
      ${legendLabel('confidenceMid', { low: CONFIDENCE_THRESHOLDS.medium, high: CONFIDENCE_THRESHOLDS.high - 1 })}
    </li>
    <li>
      <div class="Square-Box layers-confidenceHi-box"></div>
      ${legendLabel('confidenceHigh', { n: CONFIDENCE_THRESHOLDS.high })}
    </li>
  </ul>
  `.trim();
  }
}
