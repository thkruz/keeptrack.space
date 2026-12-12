/* eslint-disable complexity */

import { settingsManager } from '@app/engine/core/engine-settings';
import { ColorInformation, Pickable, rgbaArray } from '@app/engine/core/interfaces';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { t7e } from '@app/engine/locales/keys';
import { html } from '@app/engine/utils/development/formatter';
import { BaseObject, Satellite, Star } from '@ootk/src/main';
import { ColorScheme, ColorSchemeColorMap } from './color-scheme';
import { legendLabel } from './legend-label';
export interface SourceColorSchemeColorMap extends ColorSchemeColorMap {
  sourceUssf: rgbaArray;
  sourceAldoria: rgbaArray;
  sourceCelestrak: rgbaArray;
  sourcePrismnet: rgbaArray;
  sourceVimpel: rgbaArray;
}

export class OrbitalPlaneDensityColorScheme extends ColorScheme {
  readonly label = t7e('colorSchemes.OrbitalPlaneDensityColorScheme.label' as Parameters<typeof t7e>[0]);
  readonly id = 'OrbitalPlaneDensityColorScheme';
  static readonly id = 'OrbitalPlaneDensityColorScheme';

  static readonly uniqueObjectTypeFlags = {
    orbitalPlaneDensityHi: true,
    orbitalPlaneDensityMed: true,
    orbitalPlaneDensityLow: true,
    orbitalPlaneDensityOther: true,
  };

  static readonly uniqueColorTheme = {
    orbitalPlaneDensityHi: [1.0, 0.0, 0.0, 1.0] as rgbaArray,
    orbitalPlaneDensityMed: [1.0, 0.5, 0.0, 1.0] as rgbaArray,
    orbitalPlaneDensityLow: [1.0, 1.0, 0.0, 1.0] as rgbaArray,
    orbitalPlaneDensityOther: [1.0, 1.0, 1.0, 0.3] as rgbaArray,
  };

  constructor() {
    super(OrbitalPlaneDensityColorScheme.uniqueColorTheme);
    this.objectTypeFlags = {
      ...this.objectTypeFlags,
      ...OrbitalPlaneDensityColorScheme.uniqueObjectTypeFlags,
    };
  }

  calculateParams() {
    const catalogManagerInstance = ServiceLocator.getCatalogManager();

    return {
      orbitalPlaneDensity: catalogManagerInstance.orbitalPlaneDensity,
      orbitalPlaneDensityMax: catalogManagerInstance.orbitalPlaneDensityMax,
    };
  }

  update(
    obj: BaseObject,
    params?: {
      orbitalPlaneDensity: number[][];
      orbitalPlaneDensityMax: number;
    }
  ): ColorInformation {
    /*
     * NOSONAR
     * Hover and Select code might not pass params, so we will handle that here
     * TODO: Hover and select code should be refactored to pass params
     */
    if (!params) {
      const catalogManagerInstance = ServiceLocator.getCatalogManager();

      params = {
        orbitalPlaneDensity: catalogManagerInstance.orbitalPlaneDensity,
        orbitalPlaneDensityMax: catalogManagerInstance.orbitalPlaneDensityMax,
      };
    }

    if (obj.isStar()) {
      return this.starColor_(obj as Star);
    }

    const checkFacility = this.checkFacility_(obj);

    if (checkFacility) {
      return checkFacility;
    }

    if (obj.isSensor()) {
      return {
        color: this.colorTheme.sensor,
        pickable: Pickable.Yes,
      };
    }
    if (obj.isMissile()) {
      return {
        color: this.colorTheme.transparent,
        pickable: Pickable.No,
      };
    }

    const sat = obj as Satellite;
    const inc = Math.floor(sat.inclination / 2) * 2;
    const alt = Math.floor((sat.apogee + sat.perigee) / 2 / 25) * 25;
    const orbitDensity = params.orbitalPlaneDensity[inc][alt];
    const density = orbitDensity / params.orbitalPlaneDensityMax;

    if (this.objectTypeFlags.orbitalPlaneDensityHi && density > 0.75) {
      return {
        color: settingsManager.colors.orbitalPlaneDensityHi ?? this.colorTheme.orbitalPlaneDensityHi,
        pickable: Pickable.Yes,
      };
    } else if (this.objectTypeFlags.orbitalPlaneDensityMed && density > 0.25) {
      return {
        color: settingsManager.colors.orbitalPlaneDensityMed ?? this.colorTheme.orbitalPlaneDensityMed,
        pickable: Pickable.Yes,
      };
    } else if (this.objectTypeFlags.orbitalPlaneDensityLow && density > 0.1) {
      return {
        color: settingsManager.colors.orbitalPlaneDensityLow ?? this.colorTheme.orbitalPlaneDensityLow,
        pickable: Pickable.Yes,
      };
    } else if (this.objectTypeFlags.orbitalPlaneDensityOther) {
      return {
        color: settingsManager.colors.orbitalPlaneDensityOther ?? this.colorTheme.orbitalPlaneDensityOther,
        pickable: Pickable.Yes,
      };
    }

    // Deselected
    return {
      color: this.colorTheme.deselected,
      pickable: Pickable.No,
    };
  }

  static get layersHtml(): string {
    return html`
  <ul id="layers-list-orbitalPlaneDensity">
    <li>
      <div class="Square-Box layers-orbitalPlaneDensityHi-box"></div>
      ${legendLabel('highOrbitDensity')}
    </li>
    <li>
      <div class="Square-Box layers-orbitalPlaneDensityMed-box"></div>
      ${legendLabel('medOrbitDensity')}
    </li>
    <li>
      <div class="Square-Box layers-orbitalPlaneDensityLow-box"></div>
      ${legendLabel('lowOrbitDensity')}
    </li>
    <li>
      <div class="Square-Box layers-orbitalPlaneDensityOther-box"></div>
      ${legendLabel('otherDebris')}
    </li>
  </ul>
  `.trim();
  }
}
