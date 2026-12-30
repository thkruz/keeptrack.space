/* eslint-disable complexity */

import { ColorInformation, Pickable, rgbaArray } from '@app/engine/core/interfaces';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { CONFIDENCE_BAND_KEY } from '@app/engine/data/orbit-confidence';
import { POSITION_ERROR_BANDS_KM } from '@app/engine/data/position-error';
import { getPositionError } from '@app/engine/data/satellite-position-error';
import { t7e } from '@app/engine/locales/keys';
import { toElementSetDate } from '@app/engine/utils/catalog-reference-time';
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

  override readonly followsSimulationTime = true;

  /** The error is for the position shown, so it counts to the simulation time, as the info box and hover card do. */
  override calculateParams() {
    return toElementSetDate(ServiceLocator.getTimeManager().simulationTimeObj);
  }

  update(obj: BaseObject): ColorInformation {
    if (!obj.isSatellite()) {
      return {
        color: this.colorTheme.transparent,
        pickable: Pickable.No,
      };
    }
    const sat = obj as Satellite;

    const error = getPositionError(sat, ServiceLocator.getTimeManager().simulationTimeObj);

    if (!error) {
      return {
        color: this.colorTheme.transparent,
        pickable: Pickable.No,
      };
    }

    const key = CONFIDENCE_BAND_KEY[error.band];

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
      ${legendLabel('confidenceLow', { n: POSITION_ERROR_BANDS_KM.medium })}
    </li>
    <li>
      <div class="Square-Box layers-confidenceMed-box"></div>
      ${legendLabel('confidenceMid', { low: POSITION_ERROR_BANDS_KM.high, high: POSITION_ERROR_BANDS_KM.medium })}
    </li>
    <li>
      <div class="Square-Box layers-confidenceHi-box"></div>
      ${legendLabel('confidenceHigh', { n: POSITION_ERROR_BANDS_KM.high })}
    </li>
  </ul>
  `.trim();
  }
}
